// Gives the live agent real goals and checks the answers.
// Usage: node scripts/live-check.mjs https://wayfinder.xahangalib19.workers.dev poem,dhaka
const [base, chosen = "poem"] = process.argv.slice(2);
const tasks = {
  poem: ["books", "Find the price of the book A Light in the Attic and how many copies are in stock", /51\.77[^]*22|22[^]*51\.77/],
  dhaka: ["wikipedia", "Find the year in which the University of Dhaka was founded", /1921/],
  einstein: ["quotes", "Find out where and when Albert Einstein was born", /Ulm/],
  zip: ["python", "Find what happens in zip() when strict=True and the inputs have different lengths", /ValueError/],
};
let failed = 0;

for (const [i, key] of chosen.split(",").entries()) {
  if (i) await new Promise((r) => setTimeout(r, 31_000)); // The site allows two runs per minute.
  const [site, goal, expected] = tasks[key];
  const response = await fetch(`${base}/api/runs`, { method: "POST", body: JSON.stringify({ goal, site }) });
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  const id = response.headers.get("x-run-id");
  const events = (await response.text()).trim().split("\n").map((l) => JSON.parse(l));
  console.log(`\n== ${key}: ${goal}\n${id}`);
  for (const [at, e] of events) {
    if (e.type === "page") console.log(`${(at / 1000).toFixed(1)} s  ${e.step}. ${e.url} (${e.elements} elements, picture ${e.shot})`);
    if (e.type === "decision") console.log(`          ${e.model}: ${e.action.type} ${e.label ?? ""} ${e.action.text ?? ""} | ${e.thought}`);
    if (e.type === "problem") console.log(`          problem: ${e.message}`);
    if (e.type === "check") console.log(`          check: ${e.passed} | ${e.reason}`);
  }
  const [, end] = events.at(-1);
  console.log(JSON.stringify(end));
  if (end.outcome !== "met" || !expected.test(end.answer)) failed++;
}
console.log(`\n${failed} failed.`);
if (failed) process.exitCode = 1;
