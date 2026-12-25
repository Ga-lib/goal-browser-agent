import { Hono } from "hono";
import { z } from "zod";
import { Run, RUNS_PER_DAY } from "./run.ts";
import { SITES, type SiteName } from "./sites.ts";

export { Run };

const app = new Hono<{ Bindings: Env }>();
const order = z.object({
  goal: z.string().trim().min(8, "Describe the goal in a few words.").max(240, "Keep the goal under 240 characters."),
  site: z.enum(Object.keys(SITES) as [SiteName, ...SiteName[]]),
});
const runId = z.uuid("There is no such run.");

app.use("/api/*", async (c, next) => {
  if (Number(c.req.header("content-length") ?? 0) > 5000) return c.json({ error: "This request is too large." }, 413);
  await next();
  if (!c.res.headers.has("cache-control")) c.header("cache-control", "no-store");
});

app.get("/api/health", (c) => c.json({ ok: true }));

app.post("/api/runs", async (c) => {
  const { goal, site } = order.parse(await c.req.json());
  if (!(await c.env.LIMITER.limit({ key: c.req.header("cf-connecting-ip") ?? "local" })).success) {
    return c.json({ error: "You can start two runs per minute. Wait a moment and try again." }, 429);
  }
  if (!(await c.env.RUNS.get(c.env.RUNS.idFromName("counter")).spend())) {
    return c.json({ error: `Today's ${RUNS_PER_DAY} free runs are used up. They return at 00:00 UTC (6 am in Dhaka). The saved runs still play.` }, 429);
  }
  const id = crypto.randomUUID();
  const stream = await c.env.RUNS.get(c.env.RUNS.idFromName(id)).start(goal, site);
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "x-run-id": id, "cache-control": "no-store", "content-encoding": "identity" } });
});

app.get("/api/runs/:id", async (c) => {
  const saved = await c.env.RUNS.get(c.env.RUNS.idFromName(runId.parse(c.req.param("id")))).saved();
  return saved ? c.json(saved) : c.json({ error: "This run does not exist. Runs are deleted after a week." }, 404);
});

app.get("/api/runs/:id/shots/:n", async (c) => {
  const n = z.coerce.number().int().min(1).max(100).parse(c.req.param("n"));
  const image = await c.env.RUNS.get(c.env.RUNS.idFromName(runId.parse(c.req.param("id")))).shot(n);
  if (!image) return c.json({ error: "There is no such picture." }, 404);
  return new Response(image, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=604800, immutable", "x-content-type-options": "nosniff" } });
});

app.all("/api/*", (c) => c.json({ error: "There is no such address." }, 404));

app.onError((error, c) => {
  if (error instanceof z.ZodError) return c.json({ error: error.issues[0]?.message ?? "Check the request." }, 400);
  if (error instanceof SyntaxError) return c.json({ error: "Send the request as JSON." }, 400);
  console.error(error);
  return c.json({ error: "Something went wrong. Please try again." }, 500);
});

export default app;
