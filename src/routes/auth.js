// src/routes/auth.js
// POST /api/auth/login   — student login
// GET  /api/auth/search  — real-time name search (public, rate-limited at server level)
// GET  /api/auth/me      — verify token + return student profile

import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { query } from "../db/pool.js";
import { requireStudent } from "../middleware/auth.js";

const router = Router();

// ── Name search ───────────────────────────────────────────────────────────────
// Used by the searchable dropdown. Returns up to 8 matches as you type.
// Uses PostgreSQL full-text search (GIN index) for speed on 1000+ rows.
router.get("/search", async (req, res) => {
  const q = (req.query.q || "").trim();
  if (!q) {
    // Return first 8 students when no query (initial dropdown open)
    const { rows } = await query(
      `SELECT id, name, grade, branch, country
       FROM students
       WHERE is_active = TRUE
       ORDER BY name
       LIMIT 8`
    );
    return res.json({ students: rows });
  }

  // Pattern match — handles partial names from anywhere in the string
  const { rows } = await query(
    `SELECT id, name, grade, branch, country
     FROM students
     WHERE is_active = TRUE
       AND name ILIKE $1
     ORDER BY name
     LIMIT 8`,
    [`%${q}%`]
  );
  res.json({ students: rows });
});

// ── Login ─────────────────────────────────────────────────────────────────────
router.post("/login", async (req, res) => {
  const { studentId, password } = req.body;

  if (!studentId || !password) {
    return res.status(400).json({ error: "studentId and password are required." });
  }

  const { rows } = await query(
    `SELECT id, name, grade, branch, country, password_hash
     FROM students WHERE id = $1 AND is_active = TRUE`,
    [studentId]
  );

  if (rows.length === 0) {
    return res.status(401).json({ error: "Student not found." });
  }

  const student = rows[0];
  const valid = await bcrypt.compare(password, student.password_hash);
  if (!valid) {
    return res.status(401).json({ error: "Incorrect password." });
  }

  const token = jwt.sign(
    {
      role: "student",
      id: student.id,
      name: student.name,
      grade: student.grade,
      branch: student.branch,
      country: student.country,
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );

  res.json({
    token,
    student: {
      id: student.id,
      name: student.name,
      grade: student.grade,
      branch: student.branch,
      country: student.country,
    },
  });
});

// ── Verify token + return profile ─────────────────────────────────────────────
router.get("/me", requireStudent, async (req, res) => {
  // req.student comes from the JWT payload — no DB hit needed
  res.json({ student: req.student });
});

export default router;
