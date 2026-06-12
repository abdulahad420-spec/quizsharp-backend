// src/routes/student.js
// GET /api/student/streak   — streak data for logged-in student
// GET /api/student/history  — past attempts summary

import { Router } from "express";
import { query } from "../db/pool.js";
import { requireStudent } from "../middleware/auth.js";
import { getStreak } from "../services/streak.js";

const router = Router();

router.get("/streak", requireStudent, async (req, res) => {
  const data = await getStreak(req.student.id);
  res.json(data);
});

router.get("/history", requireStudent, async (req, res) => {
  const { rows } = await query(
    `SELECT subject, attempt_date, score, completed_at
     FROM quiz_attempts
     WHERE student_id = $1
     ORDER BY attempt_date DESC, subject
     LIMIT 60`,
    [req.student.id]
  );
  res.json({ attempts: rows });
});

export default router;
