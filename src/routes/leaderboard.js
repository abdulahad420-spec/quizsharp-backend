// src/routes/leaderboard.js
// GET /api/leaderboard/rank  — student's own rank (grade, branch, country)
// GET /api/leaderboard/top   — top 10 for a subject on a given date

import { Router } from "express";
import { query } from "../db/pool.js";
import { requireStudent } from "../middleware/auth.js";

const router = Router();

// ── Personal rank ─────────────────────────────────────────────────────────────
// Returns rank across three scopes: grade, branch, country
// for a specific subject on today's date (or ?date=YYYY-MM-DD)
router.get("/rank", requireStudent, async (req, res) => {
  const { subject } = req.query;
  if (!subject) return res.status(400).json({ error: "subject query param required." });

  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const { id: studentId, grade, branch, country } = req.student;

  // CTE: all scores for this subject/date, then rank within each scope
  const { rows } = await query(
    `WITH scores AS (
       SELECT
         qa.student_id,
         qa.score,
         s.grade,
         s.branch,
         s.country
       FROM quiz_attempts qa
       JOIN students s ON s.id = qa.student_id
       WHERE qa.subject = $1
         AND qa.attempt_date = $2
         AND s.is_active = TRUE
     ),
     grade_ranks AS (
       SELECT student_id,
              RANK() OVER (ORDER BY score DESC) AS rank,
              COUNT(*) OVER () AS total
       FROM scores WHERE grade = $3
     ),
     branch_ranks AS (
       SELECT student_id,
              RANK() OVER (ORDER BY score DESC) AS rank,
              COUNT(*) OVER () AS total
       FROM scores WHERE grade = $3 AND branch = $4
     ),
     country_ranks AS (
       SELECT student_id,
              RANK() OVER (ORDER BY score DESC) AS rank,
              COUNT(*) OVER () AS total
       FROM scores WHERE country = $5
     )
     SELECT
       gr.rank  AS grade_rank,   gr.total  AS grade_total,
       br.rank  AS branch_rank,  br.total  AS branch_total,
       cr.rank  AS country_rank, cr.total  AS country_total
     FROM grade_ranks   gr
     JOIN branch_ranks  br ON br.student_id  = gr.student_id
     JOIN country_ranks cr ON cr.student_id  = gr.student_id
     WHERE gr.student_id = $6`,
    [subject, date, grade, branch, country, studentId]
  );

  if (rows.length === 0) {
    return res.status(404).json({ error: "No attempt found for this student/subject/date." });
  }

  res.json({ date, subject, ranks: rows[0] });
});

// ── Top 10 leaderboard ────────────────────────────────────────────────────────
router.get("/top", requireStudent, async (req, res) => {
  const { subject, scope } = req.query; // scope: grade | branch | country
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  if (!subject) return res.status(400).json({ error: "subject required." });

  const { grade, branch, country } = req.student;

  let whereClause = "WHERE qa.subject = $1 AND qa.attempt_date = $2 AND s.is_active = TRUE";
  const params = [subject, date];

  if (scope === "grade") {
    whereClause += ` AND s.grade = $3`;
    params.push(grade);
  } else if (scope === "branch") {
    whereClause += ` AND s.grade = $3 AND s.branch = $4`;
    params.push(grade, branch);
  } else if (scope === "country") {
    whereClause += ` AND s.country = $3`;
    params.push(country);
  }

  const { rows } = await query(
    `SELECT
       s.id, s.name, s.grade, s.branch,
       qa.score,
       RANK() OVER (ORDER BY qa.score DESC) AS rank
     FROM quiz_attempts qa
     JOIN students s ON s.id = qa.student_id
     ${whereClause}
     ORDER BY qa.score DESC, qa.completed_at ASC
     LIMIT 10`,
    params
  );

  res.json({ date, subject, scope: scope || "global", entries: rows });
});

export default router;
