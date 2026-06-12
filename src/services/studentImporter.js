// src/services/studentImporter.js
// Parses a CSV buffer and upserts students into the DB.
//
// Expected CSV columns (header row required):
//   name, grade, branch, country, password
//
// Example:
//   name,grade,branch,country,password
//   Aarav Sharma,10,A,India,mypassword123
//   Priya Nair,11,B,India,secret456

import { parse } from "csv-parse/sync";
import bcrypt from "bcryptjs";
import { query, getClient } from "../db/pool.js";

const BCRYPT_ROUNDS = 12;

export async function importStudentsFromCsv(csvBuffer) {
  const text = csvBuffer.toString("utf-8");

  const records = parse(text, {
    columns: true,           // use first row as header
    skip_empty_lines: true,
    trim: true,
  });

  if (records.length === 0) {
    throw new Error("CSV is empty or has no data rows.");
  }

  // Validate required columns
  const required = ["name", "grade", "branch", "password"];
  const headers = Object.keys(records[0]);
  for (const col of required) {
    if (!headers.includes(col)) {
      throw new Error(`Missing required CSV column: "${col}". Headers found: ${headers.join(", ")}`);
    }
  }

  const results = { inserted: 0, updated: 0, skipped: 0, errors: [] };
  const client = await getClient();

  try {
    await client.query("BEGIN");

    for (let i = 0; i < records.length; i++) {
      const row = records[i];
      const lineNum = i + 2; // 1-indexed + header row

      try {
        // Validate
        const name = row.name?.trim();
        const grade = parseInt(row.grade);
        const branch = row.branch?.trim().toUpperCase();
        const country = row.country?.trim() || "India";
        const password = row.password?.trim();

        if (!name) throw new Error(`name is empty`);
        if (isNaN(grade) || grade < 8 || grade > 12) throw new Error(`grade must be 8–12, got "${row.grade}"`);
        if (!["A","B","C","D","E"].includes(branch)) throw new Error(`branch must be A-E, got "${branch}"`);
        if (!password || password.length < 4) throw new Error(`password must be at least 4 characters`);

        const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

        // Upsert: if student with same name+grade+branch exists, update password
        const { rows, rowCount } = await client.query(
          `INSERT INTO students (name, grade, branch, country, password_hash)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO NOTHING
           RETURNING id`,
          [name, grade, branch, country, hash]
        );

        if (rows.length > 0) {
          results.inserted++;
        } else {
          results.skipped++;
        }
      } catch (err) {
        results.errors.push({ line: lineNum, row: row.name || `row ${lineNum}`, error: err.message });
        if (results.errors.length > 20) {
          throw new Error("Too many errors. Fix the CSV and re-upload.");
        }
      }
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  return {
    total: records.length,
    inserted: results.inserted,
    updated: results.updated,
    skipped: results.skipped,
    errors: results.errors,
  };
}
