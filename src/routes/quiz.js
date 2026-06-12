// src/routes/quiz.js
// GET  /api/quiz/today/:subject   — fetch today's 5 questions (no answers)
// POST /api/quiz/submit           — submit answers, get score + lock
// GET  /api/quiz/status           — which subjects are locked/done today

import { Router } from "express";
import { query } from "../db/pool.js";
import { requireStudent } from "../middleware/auth.js";
import { getTodayQuestions } from "../services/scheduler.js";
import { updateStreak } from "../services/streak.js";

const router = Router();
const SUBJECTS = ["physics", "chemistry", "biology", "mathematics"];

// ── Today's lock status for all subjects ──────────────────────────────────────
router.get("/status", requireStudent, async (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const { rows } = await query(
    `SELECT subject, completed_at, score
     FROM quiz_attempts
     WHERE student_id = $1 AND attempt_date = $2`,
    [req.student.id, today]
  );

  // Map to { physics: { locked: true, score: 4, unlocksAt: "..." }, ... }
  const status = {};
  for (const subj of SUBJECTS) {
    const attempt = rows.find((r) => r.subject === subj);
    if (attempt) {
      // Lock expires at midnight tonight (start of next calendar day)
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);
      status[subj] = {
        locked: true,
        score: attempt.score,
        completedAt: attempt.completed_at,
        unlocksAt: tomorrow.toISOString(),
      };
    } else {
      status[subj] = { locked: false };
    }
  }

  res.json({ date: today, status });
});

// ── Fetch today's questions for one subject ───────────────────────────────────
// Answers are NEVER sent to the client here — they're validated server-side on submit
router.get("/today/:subject", requireStudent, async (req, res) => {
  const { subject } = req.params;
  if (!SUBJECTS.includes(subject)) {
    return res.status(400).json({ error: "Invalid subject." });
  }

  const today = new Date().toISOString().slice(0, 10);

  // Block if already attempted today
  const { rows: prev } = await query(
    `SELECT id FROM quiz_attempts
     WHERE student_id = $1 AND subject = $2 AND attempt_date = $3`,
    [req.student.id, subject, today]
  );
  if (prev.length > 0) {
    return res.status(409).json({
      error: "Already attempted today.",
      locked: true,
    });
  }

  const questions = await getTodayQuestions(subject);
  if (!questions) {
    return res.status(503).json({
      error: "Questions not ready for today. Please try again later.",
    });
  }

  // Strip correct_index before sending — client never sees answers
  const sanitised = questions.map(({ id, question_text, options, difficulty }) => ({
    id,
    question: question_text,
    options,
    difficulty,
  }));

  res.json({ subject, questions: sanitised });
});

// ── Submit answers ────────────────────────────────────────────────────────────
// Body: { subject: "physics", answers: [2, 0, 3, 1, 2] }
// answers[i] is the index (0-3) the student chose for question i
router.post("/submit", requireStudent, async (req, res) => {
  const { subject, answers } = req.body;

  if (!SUBJECTS.includes(subject)) {
    return res.status(400).json({ error: "Invalid subject." });
  }
  if (!Array.isArray(answers) || answers.length !== 5) {
    return res.status(400).json({ error: "answers must be an array of exactly 5 values." });
  }

  const today = new Date().toISOString().slice(0, 10);

  // Double-check lock (prevent race conditions / replay attacks)
  const { rows: existing } = await query(
    `SELECT id, score FROM quiz_attempts
     WHERE student_id = $1 AND subject = $2 AND attempt_date = $3`,
    [req.student.id, subject, today]
  );
  if (existing.length > 0) {
    return res.status(409).json({
      error: "Already submitted for today.",
      score: existing[0].score,
    });
  }

  // Fetch the correct answers from the server (never trust the client)
  const questions = await getTodayQuestions(subject);
  if (!questions) {
    return res.status(503).json({ error: "Could not retrieve today's questions." });
  }

  // Score it
  let score = 0;
  const gradedAnswers = questions.map((q, i) => {
    const studentAns = answers[i];
    const correct = q.correct_index;
    if (studentAns === correct) score++;
    return {
      questionId: q.id,
      studentAnswer: studentAns,
      correctAnswer: correct,
      isCorrect: studentAns === correct,
    };
  });

  // Persist attempt — UNIQUE constraint prevents double-insert
  try {
    await query(
      `INSERT INTO quiz_attempts (student_id, subject, attempt_date, answers, score)
       VALUES ($1, $2, $3, $4, $5)`,
      [req.student.id, subject, today, JSON.stringify(answers), score]
    );
  } catch (err) {
    if (err.code === "23505") {
      // unique_violation — race condition, someone submitted simultaneously
      return res.status(409).json({ error: "Already submitted for today." });
    }
    throw err;
  }

  // Update streak
  const streakData = await updateStreak(req.student.id, today);

  // Lock until start of next day (midnight local server time — swap for UTC if needed)
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  res.json({
    score,
    total: 5,
    graded: gradedAnswers,
    unlocksAt: tomorrow.toISOString(),
    streak: streakData,
  });
});

export default router;
