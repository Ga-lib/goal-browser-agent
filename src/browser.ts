/** Turns a web page into something a language model can read, and the model's choice into a real action. */
import type { Page } from "@cloudflare/puppeteer";
import { belongsTo, type Site } from "./sites.ts";

export const VIEW = { width: 1280, height: 800 };

export interface Item {
  n: number;
  kind: "link" | "button" | "field" | "menu";
  label: string;
  /** For links: the address without the host. For fields: the current value. For menus: the options. */
  detail: string;
  box: { x: number; y: number; w: number; h: number };
}

export interface View {
  url: string;
  title: string;
  /** All text on the page, for checking quotes. */
  text: string;
  items: Item[];
  scroll: { at: number; pages: number };
}

export type Action =
  | { type: "click"; target: number }
  | { type: "type"; target: number; text: string }
  | { type: "choose"; target: number; text: string }
  | { type: "scroll"; direction: "down" | "up" }
  | { type: "back" }
  | { type: "finish"; answer: string; quote: string };

/** A problem that the agent should hear about and work around. It does not end the run. */
export class ActionError extends Error {
  override name = "ActionError";
}

/**
 * Runs inside the page. It is a string because bundlers add helpers to functions, and those helpers do not exist there.
 * Each usable element gets a number that is written on the element, so a later click finds exactly the same one.
 */
const LOOK = `(() => {
  document.querySelectorAll("[data-way]").forEach((e) => e.removeAttribute("data-way"));
  document.querySelectorAll("a[target]").forEach((a) => a.removeAttribute("target"));
  const clean = (t) => (t || "").replace(/\\s+/g, " ").trim();
  const items = [];
  const seen = new Set();
  const readable = (address) => { try { return decodeURI(address); } catch { return address; } };
  const add = (e) => {
    if (!(e instanceof HTMLElement)) return; // Links inside drawings have no normal address or click.
    const box = e.getBoundingClientRect();
    const style = getComputedStyle(e);
    if (box.width < 4 || box.height < 4 || style.visibility === "hidden" || style.display === "none" || e.disabled) return;
    if (e.closest("[aria-hidden=true]")) return;
    const tag = e.tagName.toLowerCase();
    const type = (e.type || "").toLowerCase();
    if (tag === "input" && ["hidden", "password", "file", "email", "tel"].includes(type)) return;
    const isField = tag === "textarea" || (tag === "input" && !["submit", "button", "checkbox", "radio", "image", "reset"].includes(type));
    const kind = tag === "select" ? "menu" : isField ? "field" : tag === "a" ? "link" : "button";
    const label = clean(e.getAttribute("aria-label") || (isField || tag === "select" ? (e.labels && e.labels[0] && e.labels[0].innerText) || e.placeholder || e.name : e.innerText || e.value || e.title || (e.querySelector("img") && e.querySelector("img").alt))).slice(0, 90);
    if (!label) return;
    let detail = "";
    if (kind === "link") {
      if (/^(javascript|mailto|tel):/i.test(e.getAttribute("href"))) return;
      const u = new URL(e.href);
      if (u.origin + u.pathname + u.search === location.origin + location.pathname + location.search && u.hash === "") return;
      detail = u.host === location.host ? readable(u.pathname + u.search + u.hash).slice(0, 90) : u.href.slice(0, 90);
      const key = label + detail;
      if (seen.has(key)) return;
      seen.add(key);
    }
    if (kind === "field") detail = clean(e.value).slice(0, 60);
    if (kind === "menu") detail = [...e.options].map((o) => clean(o.text)).slice(0, 20).join(" | ");
    items.push({ e, kind, label, detail, box: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) } });
  };
  // One odd element must not hide the rest of the page.
  for (const e of document.querySelectorAll("a[href], button, input, textarea, select, [role=button], [role=link], summary")) try { add(e); } catch { /* Skip it. */ }
  items.forEach((item, i) => { item.n = i + 1; item.e.setAttribute("data-way", String(i + 1)); delete item.e; });
  const height = Math.max(document.documentElement.scrollHeight, 1);
  return { url: location.href, title: document.title, text: (document.body ? document.body.innerText : "").slice(0, 200000), items, scroll: { at: Math.round((scrollY / innerHeight) * 10) / 10 + 1, pages: Math.max(1, Math.round((height / innerHeight) * 10) / 10) } };
})()`;

export const look = async (page: Page): Promise<View> => (await page.evaluate(LOOK)) as View;

const words = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).map((w) => w.replace(/(ing|ed|es|s)$/, "")));

/** Counts how many of the wanted words each text has. Rare words count for more. */
function fit(wanted: Set<string>, texts: string[]): number[] {
  const bags = texts.map(words);
  const weight = new Map([...wanted].map((w) => [w, Math.log((texts.length + 1) / (bags.filter((b) => b.has(w)).length + 0.5))]));
  return bags.map((b) => [...weight].reduce((sum, [w, value]) => sum + (b.has(w) ? value : 0), 0));
}

/**
 * Shortens a page for the model: the top of the page, the lines that fit the goal, and at most `most` elements.
 * A long article has more than a thousand links, and sending all of them would cost more than the rest of the run.
 */
export function describe(view: View, goal: string, most = 60, letters = 2600): { text: string; items: Item[] } {
  const wanted = words(goal);
  const lines = view.text.split("\n").map((l) => l.trim()).filter(Boolean);
  const lineFit = fit(wanted, lines);
  const keep = new Set<number>();
  let size = 0;
  const add = (i: number, limit: number) => {
    if (keep.has(i) || size >= limit) return;
    keep.add(i);
    size += Math.min(lines[i]!.length, 500) + 1;
  };
  lines.forEach((_, i) => add(i, letters * 0.4));
  // A line is often a label with its value on the next line, so neighbours come along.
  for (const i of lines.map((_, i) => i).filter((i) => lineFit[i]! > 0).sort((a, b) => lineFit[b]! - lineFit[a]!)) for (const j of [i, i + 1]) if (j < lines.length) add(j, letters);
  const text = [...keep].sort((a, b) => a - b).map((i) => lines[i]!.slice(0, 500)).join("\n");

  const itemFit = fit(wanted, view.items.map((i) => `${i.label} ${i.detail}`));
  const items = view.items
    .map((item, i) => ({ item, score: itemFit[i]! * 3 + (item.kind === "link" ? 0 : 4) + (item.box.y >= 0 && item.box.y < VIEW.height ? 1 : 0) - i / view.items.length }))
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
    .map(({ item }) => item)
    .sort((a, b) => a.n - b.n);
  return { text, items };
}

/** Keeps words, figures and currency signs. A point stays only inside a number, as in 9.50. */
const plain = (text: string) =>
  text.toLowerCase().normalize("NFKC").replace(/(?<!\d)\.|\.(?!\d)/g, " ").replace(/[^\p{L}\p{N}\p{M}\p{Sc}%.]+/gu, " ").trim();

/** Is this quote really on the page, as whole words? Case, spacing and punctuation do not count. */
export function isOnPage(quote: string, text: string): boolean {
  const wanted = plain(quote);
  return wanted !== "" && ` ${plain(text)} `.includes(` ${wanted} `);
}

/** Waits for the page to settle after an action, but never for long. */
async function settle(page: Page) {
  await page.waitForNetworkIdle({ idleTime: 350, timeout: 3500 }).catch(() => undefined);
}

export async function open(page: Page, address: string) {
  await page.goto(address, { waitUntil: "domcontentloaded", timeout: 20_000 });
  await settle(page);
}

/** Does one action. Throws ActionError when the agent should try something else. */
export async function act(page: Page, action: Exclude<Action, { type: "finish" }>, view: View, site: Site): Promise<void> {
  const before = page.url();
  if (action.type === "scroll") {
    if (view.scroll.pages <= 1.1) throw new ActionError("The whole page is already in view, so scrolling does nothing.");
    await page.evaluate(`scrollBy(0, ${action.direction === "down" ? "" : "-"}innerHeight * 0.85)`);
    return;
  }
  if (action.type === "back") {
    if (!(await page.goBack({ waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => null))) throw new ActionError("There is no earlier page.");
    return settle(page);
  }

  const item = view.items.find((i) => i.n === action.target);
  const element = item && (await page.$(`[data-way="${item.n}"]`));
  if (!item || !element) throw new ActionError(`There is no element number ${action.target} on this page.`);

  if (action.type === "type") {
    if (item.kind !== "field") throw new ActionError(`Element ${item.n} is a ${item.kind}. You can only type into a field.`);
    await page.focus(`[data-way="${item.n}"]`);
    // Some sites swap the field for a richer one when it gets focus, so the text goes to whatever has focus now.
    const ready = await page.evaluate(`(() => { const f = document.activeElement; if (!f || !("value" in f)) return false; f.value = ""; return true; })()`);
    if (!ready) throw new ActionError("The field did not accept the cursor. Try again.");
    await page.keyboard.type(action.text.slice(0, 120));
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 4000 }).catch(() => undefined), page.keyboard.press("Enter")]);
  } else if (action.type === "choose") {
    if (item.kind !== "menu") throw new ActionError(`Element ${item.n} is a ${item.kind}, not a menu.`);
    const value = await page.evaluate(`(() => { const s = document.querySelector('[data-way="${item.n}"]'); const o = [...s.options].find((o) => o.text.trim().toLowerCase() === ${JSON.stringify(action.text.trim().toLowerCase())}); return o ? o.value : null; })()`);
    if (typeof value !== "string") throw new ActionError(`The menu has no option "${action.text}".`);
    await page.select(`[data-way="${item.n}"]`, value);
  } else {
    if (item.kind === "link") {
      const address = (await page.evaluate(`document.querySelector('[data-way="${item.n}"]').href`)) as string;
      if (!belongsTo(site, address)) throw new ActionError(`That link leaves ${site.name}. Stay on this site.`);
    }
    // A click from inside the page also works when a sticky header covers the element.
    await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: item.kind === "link" ? 12_000 : 2500 }).catch(() => undefined),
      page.evaluate(`document.querySelector('[data-way="${item.n}"]').click()`),
    ]);
  }
  await settle(page);
  if (!belongsTo(site, page.url())) {
    await open(page, before);
    throw new ActionError(`That led away from ${site.name}, so the browser went back.`);
  }
}
