/** One Durable Object holds one run: it owns the browser and saves the events and pictures. */
import puppeteer, { type Browser } from "@cloudflare/puppeteer";
import { DurableObject } from "cloudflare:workers";
import { reach, type AgentEvent } from "./agent.ts";
import { VIEW } from "./browser.ts";
import { OutOfAllowance } from "./models.ts";
import { SITES, type SiteName } from "./sites.ts";

export interface SavedRun {
  goal: string;
  site: SiteName;
  at: string;
  /** Milliseconds from the start, then the event. */
  events: [number, AgentEvent][];
}

export const RUNS_PER_DAY = 10;
const WEEK = 7 * 24 * 60 * 60 * 1000;

/** Says in plain words why no browser could be started. */
function reasonFor(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof OutOfAllowance) return message;
  if (/time limit exceeded/i.test(message)) return "Today's ten free browser minutes are used up. They return at 00:00 UTC. The saved runs still play.";
  if (/429|rate limit/i.test(message)) return "All free browsers are busy. Please try again in half a minute.";
  return "The browser stopped unexpectedly. Please try again.";
}

export class Run extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS events (n INTEGER PRIMARY KEY, at INTEGER, event TEXT);
      CREATE TABLE IF NOT EXISTS shots (n INTEGER PRIMARY KEY, image BLOB);
      CREATE TABLE IF NOT EXISTS facts (key TEXT PRIMARY KEY, value TEXT);
    `);
  }

  /** Starts the agent and streams its events, one JSON value per line. */
  start(goal: string, site: SiteName): ReadableStream<Uint8Array> {
    if (this.fact("goal")) throw new Error("This run already exists.");
    this.set("goal", goal);
    this.set("site", site);
    this.set("at", new Date().toISOString());
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    const encoder = new TextEncoder();
    const started = Date.now();
    let watching = true;
    const publish = async (event: AgentEvent) => {
      const at = Date.now() - started;
      this.ctx.storage.sql.exec("INSERT INTO events (at, event) VALUES (?, ?)", at, JSON.stringify(event));
      if (watching) await writer.write(encoder.encode(`${JSON.stringify([at, event])}\n`)).catch(() => (watching = false));
    };
    const work = async () => {
      let browser: Browser | null = null;
      try {
        await this.ctx.storage.setAlarm(started + WEEK);
        browser = await puppeteer.launch(this.env.BROWSER);
        const page = await browser.newPage();
        await page.setViewport(VIEW);
        page.on("dialog", (dialog) => void dialog.dismiss().catch(() => undefined));
        const capture = async () => {
          try {
            const image = await page.screenshot({ type: "jpeg", quality: 50 });
            return this.ctx.storage.sql.exec<{ n: number }>("INSERT INTO shots (image) VALUES (?) RETURNING n", new Uint8Array(image).buffer).one().n;
          } catch {
            return null; // The run is still useful without a picture.
          }
        };
        for await (const event of reach(goal, SITES[site], { ai: this.env.AI, page: page as never, capture })) {
          await publish(event);
          if (!watching) break; // Browser minutes are scarce, so a run ends when nobody watches it.
        }
      } catch (error) {
        console.error(error);
        await publish({ type: "fatal", error: reasonFor(error) });
      } finally {
        await browser?.close().catch(() => undefined);
        await writer.close().catch(() => undefined);
      }
    };
    this.ctx.waitUntil(work());
    return readable;
  }

  saved(): SavedRun | null {
    const goal = this.fact("goal");
    if (!goal) return null;
    const rows = this.ctx.storage.sql.exec<{ at: number; event: string }>("SELECT at, event FROM events ORDER BY n").toArray();
    return { goal, site: this.fact("site") as SiteName, at: this.fact("at")!, events: rows.map((r) => [r.at, JSON.parse(r.event) as AgentEvent]) };
  }

  shot(n: number): ArrayBuffer | null {
    return this.ctx.storage.sql.exec<{ image: ArrayBuffer }>("SELECT image FROM shots WHERE n = ?", n).toArray()[0]?.image ?? null;
  }

  /** Used by one shared object only. Counts runs, because the free plan has ten browser minutes per day. */
  spend(): boolean {
    const today = new Date().toISOString().slice(0, 10);
    const [day, used] = (this.fact("spent") ?? "").split(" ");
    const count = day === today ? Number(used) : 0;
    if (count >= RUNS_PER_DAY) return false;
    this.set("spent", `${today} ${count + 1}`);
    return true;
  }

  /** Runs are deleted after a week. */
  override alarm() {
    this.ctx.storage.sql.exec("DELETE FROM events; DELETE FROM shots; DELETE FROM facts;");
  }

  private fact = (key: string) => this.ctx.storage.sql.exec<{ value: string }>("SELECT value FROM facts WHERE key = ?", key).toArray()[0]?.value;
  private set = (key: string, value: string) => void this.ctx.storage.sql.exec("INSERT OR REPLACE INTO facts VALUES (?, ?)", key, value);
}
