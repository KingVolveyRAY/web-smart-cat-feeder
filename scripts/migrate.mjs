import { readFile } from "node:fs/promises";
import { Client } from "pg";

if (!process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL before running the migration.");
}

const client = new Client({
  connectionString: process.env.DATABASE_URL, enableChannelBinding: true, connectionTimeoutMillis: 8000,
});
try {
  await client.connect();
  await client.query(await readFile(new URL("../db/schema.sql", import.meta.url), "utf8"));
  console.log("PawSense schema is ready.");
} catch (error) {
  console.error("Migration failed:", error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await client.end();
}
