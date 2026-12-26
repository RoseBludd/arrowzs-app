import pg from "pg";

function sanitize(raw) {
  return String(raw)
    .replace(/[?&]sslmode=[^&]*/gi, "")
    .replace(/[?&]ssl=[^&]*/gi, "")
    .replace(/\?&/, "?")
    .replace(/[?&]$/, "");
}

/** Workers cannot share sockets across requests, so every call gets its own short-lived client. */
export async function withDb(env, fn) {
  const raw = env.POSTGRES_DIRECT_KEY || env.POSTGRES_URL || env.DATABASE_URL;
  if (!raw) return { error: "database_not_configured" };
  const client = new pg.Client({
    connectionString: sanitize(raw),
    ssl: env.POSTGRES_SSL_DISABLE === "1" ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 8000,
  });
  await client.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS arrowzs_data (
        client_id TEXT PRIMARY KEY,
        sessions JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    return { value: await fn(client) };
  } finally {
    await client.end().catch(() => {});
  }
}
