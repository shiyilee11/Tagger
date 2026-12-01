import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createServer } from "./app.js";

const database =
  process.env.TAGGER_DATABASE === ":memory:"
    ? ":memory:"
    : resolve(process.env.TAGGER_DATABASE ?? "data/tagger.sqlite");
if (database !== ":memory:") mkdirSync(dirname(database), { recursive: true });
const { app } = await createServer({
  database,
  staticRoot: resolve("dist"),
  publicUrl: process.env.TAGGER_PUBLIC_URL,
  origins: process.env.TAGGER_ALLOWED_ORIGINS?.split(",")
    .map((value) => value.trim())
    .filter(Boolean),
  logger: true,
});
await app.listen({
  port: Number(process.env.TAGGER_PORT ?? 4317),
  host: process.env.TAGGER_HOST ?? "127.0.0.1",
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
