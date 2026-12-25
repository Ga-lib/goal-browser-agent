import { existsSync } from "node:fs";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { reach, LIMITS, type AgentEvent } from "../src/agent";
import { act, describe as shorten, isOnPage, look, open } from "../src/browser";
import { MODELS } from "../src/models";
import { belongsTo, SITES } from "../src/sites";
import { openShop } from "./shop";

const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome"].find((p) => p && existsSync(p))!;
let browser: Browser;
let page: Page;
let shop: Awaited<ReturnType<typeof openShop>>;

beforeAll(async () => {
  shop = await openShop();
  browser = await puppeteer.launch({ executablePath: chrome, args: ["--no-sandbox"] });
});
beforeEach(async () => {
  await page?.close();
  page = await browser.newPage();
  await page.setViewport({ width: 1100, height: 760 });
});
afterAll(async () => {
  await browser.close();
  shop.close();
});

type Move = { action: string; on?: string; text?: string; quote?: string };

/** Plays a fixed list of moves in place of the model. Moves name an element by its label, which is looked up in the prompt. */
function script(moves: Move[], verdicts: boolean[] = [true]) {
  const prompts: string[] = [];
  const ai = {
    async run(model: string, input: unknown) {
      const [system, user] = (input as { messages: { content: string }[] }).messages.map((m) => m.content) as [string, string];
      let reply: unknown;
      if (system.startsWith("You check")) reply = { met: verdicts.shift() ?? true, reason: "Look at every price first." };
      else {
        prompts.push(user);
        const move = moves.shift()!;
        if (move.action === "break") { moves.unshift({ action: "scroll_down" }); throw new Error(`${model} is down`); }
        const target = move.on ? Number(new RegExp(`\\[(\\d+)\\] \\w+ "${move.on}"`).exec(user)?.[1] ?? 999) : 0;
        reply = { thought: "Because.", action: move.action, target, text: move.text ?? "", quote: move.quote ?? "" };
      }
      return { choices: [{ message: { content: JSON.stringify(reply) } }] };
    },
  };
  return { ai, prompts };
}

async function run(moves: Move[], verdicts?: boolean[]) {
  const { ai, prompts } = script(moves, verdicts);
  const events: AgentEvent[] = [];
  let shots = 0;
  for await (const event of reach("Find the price of Night Trains", shop.site, { ai, page: page as never, capture: async () => ++shots })) events.push(event);
  const all = <T extends AgentEvent["type"]>(type: T) => events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type);
  return { events, all, prompts, done: all("done")[0]!, titles: all("page").map((p) => p.title) };
}

describe("the agent in a real browser", () => {
  it("moves through pages until the goal is met", async () => {
    const { done, titles, all, prompts } = await run([{ action: "click", on: "Travel" }, { action: "click", on: "Night Trains" }, { action: "finish", text: "It costs £9.50.", quote: "£9.50" }]);
    expect(titles).toEqual(["Corner Books", "travel", "Night Trains"]);
    expect(done).toMatchObject({ outcome: "met", answer: "It costs £9.50.", steps: 3 });
    expect(done.url).toContain("/book/Night%20Trains");
    expect(all("decision")[0]).toMatchObject({ label: "Travel", model: "main" });
    expect(all("decision")[0]!.box!.w).toBeGreaterThan(10);
    expect(prompts[2]).toContain('click "Night Trains" on /travel -> /book/Night%20Trains');
  });

  it("uses a search box", async () => {
    const { titles, done } = await run([{ action: "type", on: "Search books", text: "night" }, { action: "click", on: "Night Trains" }, { action: "finish", text: "£9.50", quote: "£9.50" }]);
    expect(titles).toEqual(["Corner Books", "Results", "Night Trains"]);
    expect(done.outcome).toBe("met");
  });

  it("does not accept a quote that is not on the page", async () => {
    const { all, done } = await run([{ action: "finish", text: "£3", quote: "Price: £3.00" }, { action: "click", on: "Travel" }, { action: "click", on: "Night Trains" }, { action: "finish", text: "£9.50", quote: "£9.50" }]);
    expect(all("check").map((c) => c.passed)).toEqual([false, true]);
    expect(done.outcome).toBe("met");
  });

  it("continues when the checker says that something is missing, and stops after three rejections", async () => {
    const finish = { action: "finish", text: "1987", quote: "opened in 1987" };
    const { all, done, prompts } = await run([finish, finish, finish], [false, false, false]);
    expect(all("check")).toHaveLength(LIMITS.rejections);
    expect(prompts[1]).toContain("was rejected: Look at every price first.");
    expect(done).toMatchObject({ outcome: "not-met", reason: "The checker rejected 3 answers." });
  });

  it("stays on the site when a link or a script tries to leave it", async () => {
    const { all, titles } = await run([{ action: "click", on: "Partner shop" }, { action: "click", on: "Win a prize" }, { action: "give_up", text: "No." }]);
    expect(all("problem").map((p) => p.message)).toEqual(["That link leaves Corner Books. Stay on this site.", "That led away from Corner Books, so the browser went back."]);
    expect(titles).toEqual(Array(3).fill("Corner Books"));
    expect(all("done")[0]!.outcome).toBe("impossible");
  });

  it("stops repeating an action that changes nothing", async () => {
    const { all } = await run([...Array(3).fill({ action: "click", on: "Show hours" }), { action: "give_up" }]);
    expect(all("problem").map((p) => p.message)).toEqual(["You already did this here. Choose something else."]);
  });

  it("asks the backup model when the main one fails", async () => {
    const { all } = await run([{ action: "break" }, { action: "give_up" }]);
    expect(all("decision")[0]!.model).toBe("backup");
    expect(MODELS.main).not.toBe(MODELS.backup);
  });

  it("ends when the steps are used up", async () => {
    const { done } = await run(Array.from({ length: 20 }, (_, i) => ({ action: "click", on: i % 2 ? "Food" : "Travel" })));
    expect(done).toMatchObject({ outcome: "not-met", steps: LIMITS.steps });
  });
});

describe("reading and acting on a page", () => {
  it("numbers what a person can use and leaves out hidden and private fields", async () => {
    await open(page as never, shop.site.start);
    const view = await look(page as never);
    expect(view.items.map((i) => `${i.kind} ${i.label}`)).toEqual(expect.arrayContaining(["link Travel", "field Search books", "menu sort", "button Show hours"]));
    expect(view.items.some((i) => i.label === "Secret")).toBe(false);
    expect(view.items.some((i) => i.label === "Odd link")).toBe(false); // A link inside a drawing.
    expect(view.items.find((i) => i.label === "Broken address")!.detail).toBe("/sale%E0%A4%A");
    await open(page as never, `${shop.site.start}login`);
    expect((await look(page as never)).items.filter((i) => i.kind === "field")).toEqual([]);
  });

  it("chooses from a menu and refuses the wrong kind of element", async () => {
    await open(page as never, shop.site.start);
    const view = await look(page as never);
    const n = (label: string) => view.items.find((i) => i.label === label)!.n;
    await act(page as never, { type: "choose", target: n("sort"), text: "price" }, view, shop.site);
    expect((await look(page as never)).text).toContain("Sorted by price");
    await expect(act(page as never, { type: "type", target: n("Travel"), text: "x" }, view, shop.site)).rejects.toThrow("only type into a field");
    await expect(act(page as never, { type: "click", target: 500 }, view, shop.site)).rejects.toThrow("no element number 500");
  });
});

describe("helpers", () => {
  it("accepts only normal pages on the site's own hosts", () => {
    const site = SITES.wikipedia;
    expect(belongsTo(site, "https://en.wikipedia.org/wiki/Dhaka")).toBe(true);
    for (const bad of ["https://en.wikipedia.org.evil.example/", "https://user:pw@en.wikipedia.org/", "file:///etc/passwd", "javascript:alert(1)", "http://169.254.169.254/", "nonsense"]) expect(belongsTo(site, bad)).toBe(false);
  });

  it("compares quotes without caring about case, spacing or quotation marks", () => {
    expect(isOnPage("“Night  trains”, £9.50", "Our Night Trains £9.50 today")).toBe(true);
    expect(isOnPage("£9.60", "Our Night Trains £9.50 today")).toBe(false);
    expect(isOnPage("£9.50", "It costs £19.50")).toBe(false);
    expect(isOnPage("...", "Anything")).toBe(false);
  });

  it("keeps what fits the goal when a page is very long", () => {
    const filler = Array.from({ length: 400 }, (_, i) => `Line ${i} about nothing in particular`);
    const items = Array.from({ length: 300 }, (_, i) => ({ n: i + 1, kind: "link" as const, label: i === 280 ? "Population history" : `Page ${i}`, detail: "", box: { x: 0, y: 0, w: 1, h: 1 } }));
    const view = { url: "", title: "", items, scroll: { at: 1, pages: 9 }, text: [...filler, "Population", "23 million", ...filler].join("\n") };
    const short = shorten(view, "What is the population?");
    expect(short.text).toContain("Population\n23 million");
    expect(short.text.length).toBeLessThan(3200);
    expect(short.items).toHaveLength(60);
    expect(short.items.map((i) => i.label)).toContain("Population history");
  });
});
