// src/db/pool.js
// Single shared connection pool used by all route handlers.

import pg from "pg";
import dotenv from "dotenv";
dotenv.config();

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Supabase / hosted Postgres requires SSL in production
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false,
  max: 10,                // max connections in pool
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on("error", (err) => {
  console.error("Unexpected DB pool error:", err.message);
});

// Convenience wrapper — runs a query and returns rows directly
export async function query(text, params) {
  const start = Date.now();
  const res = await pool.query(text, params);
  if (process.env.NODE_ENV === "development") {
    console.log(`[DB] ${Date.now() - start}ms — ${text.slice(0, 80).replace(/\s+/g, " ")}`);
  }
  return res;
}

// Use for multi-statement transactions
export async function getClient() {
  return pool.connect();
}

export default pool;
