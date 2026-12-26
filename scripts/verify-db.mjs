#!/usr/bin/env node
/**
 * Verifies Postgres connectivity (same URL as Vercel / Neon).
 * Usage: POSTGRES_URL=... node scripts/verify-db.mjs
 */
import pg from "pg";

const raw = process.env.POSTGRES_URL || process.env.DATABASE_URL;
if (!raw) {
  console.error("Missing POSTGRES_URL or DATABASE_URL in environment.");
  process.exit(1);
}
const url = String(raw)
  .replace(/[?&]sslmode=[^&]*/gi, "")
  .replace(/[?&]ssl=[^&]*/gi, "")
  .replace(/\?&/, "?")
  .replace(/[?&]$/, "");

const pool = new pg.Pool({
  connectionString: url,
  ssl: url.includes("localhost") ? false : { rejectUnauthorized: false },
  max: 1,
});

try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS arrowzs_data (
      client_id TEXT PRIMARY KEY,
      sessions JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM arrowzs_data");
  console.log("OK: Postgres reachable. Table arrowzs_data ready. Rows:", rows[0]?.n ?? "?");
} catch (e) {
  console.error("FAIL:", e instanceof Error ? e.message : e);
  process.exit(1);
} finally {
  await pool.end();
}
