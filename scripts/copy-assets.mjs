// Copies the fonts from npm into public/vendor, so the site loads nothing from other hosts.
import { cpSync, mkdirSync } from "node:fs";

mkdirSync("public/vendor", { recursive: true });
cpSync("node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2", "public/vendor/bricolage.woff2");
cpSync("node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2", "public/vendor/instrument-sans.woff2");
