// Prints finished runs and their pictures as text, so that good ones can be kept in public/data as examples.
// On the site: node scripts/save-runs.mjs https://wayfinder.xahangalib19.workers.dev poem=<run id>,dhaka=<run id>
// On your computer: node scripts/save-runs.mjs --unpack saved.log
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [first, second] = process.argv.slice(2);
if (first === "--unpack") {
  const files = new Map();
  for (const [, name, part] of readFileSync(second, "utf8").matchAll(/FILE (\S+) (\S+)/g)) files.set(name, (files.get(name) ?? "") + part);
  mkdirSync("public/data/shots", { recursive: true });
  const runs = {};
  for (const [name, data] of files) {
    const bytes = Buffer.from(data, "base64");
    if (name.endsWith(".json")) runs[name.slice(0, -5)] = JSON.parse(bytes.toString());
    else writeFileSync(`public/data/shots/${name}`, bytes);
  }
  writeFileSync("public/data/runs.json", JSON.stringify(runs));
  console.log(`Saved ${Object.keys(runs).join(", ")}`);
} else {
  const print = (name, bytes) => { for (let text = Buffer.from(bytes).toString("base64"); text; text = text.slice(3000)) console.log(`FILE ${name} ${text.slice(0, 3000)}`); };
  for (const [key, id] of second.split(",").map((x) => x.split("="))) {
    const run = await (await fetch(`${first}/api/runs/${id}`)).json();
    if (run.error) throw new Error(run.error);
    print(`${key}.json`, JSON.stringify(run));
    for (const [, e] of run.events) if (e.type === "page" && e.shot) print(`${key}-${e.shot}.jpg`, await (await fetch(`${first}/api/runs/${id}/shots/${e.shot}`)).arrayBuffer());
  }
}
