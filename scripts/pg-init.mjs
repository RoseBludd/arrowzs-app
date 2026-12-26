#!/usr/bin/env node
/**
 * Ensures arrowzs_data table exists (same schema as api/data.js).
 * Usage: set POSTGRES_URL or DATABASE_URL, then: node scripts/pg-init.mjs
 */
import pg from "pg";

const raw = process.env.POSTGRES_URL || process.env.DATABASE_URL;
if (!raw) {
  console.error("Missing POSTGRES_URL or DATABASE_URL");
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

const sql = `
CREATE TABLE IF NOT EXISTS arrowzs_data (
  client_id TEXT PRIMARY KEY,
  sessions JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

try {
  await pool.query(sql);
  console.log("OK: table arrowzs_data is ready.");
} catch (e) {
  console.error("FAIL:", e instanceof Error ? e.message : e);
  process.exit(1);
} finally {
  await pool.end();
}
