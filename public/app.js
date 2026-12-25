const $ = (id) => document.getElementById(id);

/** Builds an element. Text always goes in as text, so page content and model output can never run as code. */
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined));
  return node;
}

const SITES = { books: "Books to Scrape", wikipedia: "Wikipedia", quotes: "Quotes to Scrape", python: "Python docs", mdn: "MDN Web Docs", hackernews: "Hacker News" };
const EXAMPLES = {
  dhaka: ["wikipedia", "Find the year in which the University of Dhaka was founded", "When was the University of Dhaka founded?"],
  einstein: ["quotes", "Find out where and when Albert Einstein was born", "Where was Einstein born?"],
  zip: ["python", "Find what happens in zip() when strict=True and the inputs have different lengths", "What does zip(strict=True) do?"],
  poem: ["books", "Find the price of the book A Light in the Attic and how many copies are in stock", "Price and stock of a book"],
};
const VIEW = { width: 1280, height: 800 };

let run = null; // What is on screen.
let ticket = 0; // A new run or replay cancels the one before it.
let saved = {};

const fresh = (goal, site, shots) => ({ goal, site, shots, steps: [], done: null, fatal: null, shown: 0, follow: true, events: [], id: null });

function inWords(d) {
  const a = d.action;
  const name = d.label ? `“${d.label}”` : `element ${a.target}`;
  return { click: `Click ${name}`, type: `Type “${a.text}” into ${name}`, choose: `Choose “${a.text}” in ${name}`, scroll: `Scroll ${a.direction}`, back: "Go back", finish: "Finish" }[a.type];
}

function apply([at, e]) {
  run.events.push([at, e]);
  const step = run.steps.at(-1);
  if (e.type === "page") run.steps.push({ page: e, decision: null, problem: null, check: null });
  if (e.type === "decision") step.decision = e;
  if (e.type === "problem") step.problem = e.message;
  if (e.type === "check") step.check = e;
  if (e.type === "done") run.done = { ...e, at };
  if (e.type === "fatal") run.fatal = e.error;
  if (run.follow) run.shown = Math.max(0, run.steps.length - 1);
}

const seconds = (ms) => `${Math.round(ms / 1000)} seconds`;

function status() {
  if (run.fatal) return "The run stopped";
  if (run.done) return { met: `Goal met in ${run.done.steps} ${run.done.steps === 1 ? "step" : "steps"} and ${seconds(run.done.at)}`, "not-met": "Goal not met", impossible: "The agent gave up" }[run.done.outcome];
  const step = run.steps.at(-1);
  if (!step) return "Opening a browser";
  if (step.decision?.action.type === "finish" && !step.check) return "Checking the answer";
  return step.decision ? inWords(step.decision) : `Reading “${step.page.title || "the page"}”`;
}

function result() {
  if (run.fatal) return [h("div", { className: "answer" }, h("p", {}, run.fatal))];
  const d = run.done;
  if (!d) return [];
  const link = h("a", { href: d.url, target: "_blank", rel: "noopener" }, "Open the page");
  if (d.outcome === "met") return [h("div", { className: "answer met" }, h("p", { className: "big" }, d.answer), h("p", {}, "The page says:"), h("q", {}, d.quote), h("p", {}, link))];
  return [h("div", { className: "answer" }, h("p", { className: "big" }, d.reason), d.answer ? h("p", {}, `Its last answer, which was not accepted: ${d.answer}`) : null, h("p", {}, link))];
}

function draw() {
  const text = status();
  if ($("status").textContent !== text) $("status").textContent = text;
  $("result").replaceChildren(...result());
  $("view").hidden = !run.steps.length;
  const step = run.steps[run.shown];
  if (!step) return;
  const { page, decision } = step;
  $("address").textContent = page.url;
  const source = page.shot ? run.shots(page.shot) : null;
  if (source && $("shot").getAttribute("src") !== source) $("shot").src = source;
  $("shot").hidden = !source;
  $("no-shot").hidden = Boolean(source);
  $("shot").alt = `Screenshot of ${page.title || page.url}`;
  const box = decision?.box;
  const visible = source && box && box.y + box.h > 0 && box.y < VIEW.height && box.x + box.w > 0 && box.x < VIEW.width;
  $("box").hidden = !visible;
  if (visible) for (const [side, value] of [["left", (box.x - 4) / VIEW.width], ["top", (box.y - 4) / VIEW.height], ["width", (box.w + 8) / VIEW.width], ["height", (box.h + 8) / VIEW.height]]) $("box").style[side] = `${value * 100}%`;
  $("caption").replaceChildren(h("strong", {}, decision ? inWords(decision) : "Reading the page"), decision?.thought ?? `${page.elements} things to click or fill in.`);
  $("steps").replaceChildren(...run.steps.map((s, i) => {
    const failed = s.problem ?? (s.check && !s.check.passed ? s.check.reason : null);
    return h("li", { className: failed ? "bad" : "" }, h("button", { type: "button", ariaCurrent: String(i === run.shown), onclick: () => { run.shown = i; run.follow = i === run.steps.length - 1; draw(); } },
      h("b", {}, String(i + 1)), h("span", {}, s.decision ? inWords(s.decision) : "Reading", h("small", {}, failed ?? (s.check?.passed ? "Checked: the goal is met" : s.page.title || s.page.url)))));
  }));
  if (run.follow) $("steps").scrollTop = $("steps").scrollHeight;
}

function buttons() {
  $("replay").hidden = !run.events.length;
  $("share").hidden = !run.id;
  $("share").textContent = "Copy link";
}

const savedShots = (key) => (n) => `/data/shots/${key}-${n}.jpg`;
const liveShots = (id) => (n) => `/api/runs/${id}/shots/${n}`;

function show(data, shots, about, id = null) {
  ticket++;
  run = Object.assign(fresh(data.goal, data.site, shots), { id });
  data.events.forEach(apply);
  $("about").textContent = about;
  buttons();
  draw();
}

/** Plays the events again, a little faster than they happened. */
async function replay() {
  const mine = ++ticket;
  const old = run;
  run = Object.assign(fresh(old.goal, old.site, old.shots), { id: old.id });
  let before = 0;
  for (const entry of old.events) {
    await new Promise((r) => setTimeout(r, Math.min(1600, (entry[0] - before) / 1.5)));
    if (mine !== ticket) return;
    before = entry[0];
    apply(entry);
    draw();
  }
  buttons();
}

async function live(goal, site) {
  const mine = ++ticket;
  run = fresh(goal, site, () => null);
  $("about").textContent = "Running live in a real browser. This takes about a minute.";
  $("start").disabled = true;
  buttons();
  draw();
  $("run").scrollIntoView();
  try {
    const response = await fetch("/api/runs", { method: "POST", body: JSON.stringify({ goal, site }) });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? "Something went wrong. Please try again.");
    const id = response.headers.get("x-run-id");
    run.shots = liveShots(id);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (mine !== ticket) return void reader.cancel();
      const lines = (rest + value).split("\n");
      rest = lines.pop();
      for (const line of lines) apply(JSON.parse(line));
      draw();
    }
    if (!run.done && !run.fatal) throw new Error("The connection closed before the agent finished.");
    if (run.done) run.id = id;
    $("about").textContent = run.done ? "This run was live. Its link works for a week." : "";
  } catch (error) {
    if (mine !== ticket) return;
    run.fatal = error.message;
    $("about").textContent = "";
    draw();
  } finally {
    $("start").disabled = false;
    if (mine === ticket) buttons();
  }
}

function pick(key) {
  const [site, goal] = EXAMPLES[key];
  $("site").value = site;
  $("goal").value = goal;
  mark(key);
  if (saved[key]) show(saved[key], savedShots(key), "A saved run. Press Go to do it live.");
  else {
    ticket++;
    run = null;
    $("status").textContent = "Ready";
    $("about").textContent = "Press Go to open a real browser and watch it work.";
    $("result").replaceChildren();
    for (const id of ["view", "replay", "share"]) $(id).hidden = true;
  }
}
const mark = (key) => document.querySelectorAll("#try button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === key)));

$("site").append(...Object.entries(SITES).map(([value, name]) => h("option", { value }, name)));
$("try").append(...Object.entries(EXAMPLES).map(([key, [, , name]]) => { const b = h("button", { type: "button", onclick: () => pick(key) }, name); b.dataset.key = key; return b; }));
$("form").addEventListener("submit", (e) => { e.preventDefault(); live($("goal").value.trim(), $("site").value); });
$("goal").addEventListener("input", () => mark(null));
$("replay").addEventListener("click", replay);
$("share").addEventListener("click", async () => {
  const link = `${location.origin}/?run=${run.id}`;
  try { await navigator.clipboard.writeText(link); $("share").textContent = "Copied"; } catch { prompt("Copy this link", link); }
});

const shared = new URLSearchParams(location.search).get("run");
saved = await fetch("/data/runs.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
pick(Object.keys(EXAMPLES)[0]);
if (shared) {
  try {
    const response = await fetch(`/api/runs/${encodeURIComponent(shared)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    $("goal").value = data.goal;
    $("site").value = data.site;
    mark(null);
    show(data, liveShots(shared), `A shared run from ${new Date(data.at).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}.`, shared);
  } catch (error) { $("about").textContent = error.message; }
}
