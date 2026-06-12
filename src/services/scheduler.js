// src/services/scheduler.js
// Builds the daily_schedule table.
// Called by the cron job at midnight, and by GET /api/quiz/today (lazy fallback).

import { query, getClient } from "../db/pool.js";

const SUBJECTS = ["physics", "chemistry", "biology", "mathematics"];
const QUESTIONS_PER_QUIZ = 5;

// ── Deterministic seeded shuffle ──────────────────────────────────────────────
// Given the same seed, always returns the same order.
// This ensures every student sees identical questions on a given day.
function seededShuffle(arr, seed) {
  // Simple mulberry32 PRNG
  let s = seed >>> 0;
  const rand = () => {
    s += 0x6d2b79f5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const result = [...arr];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Convert "2025-06-12" + subject string → a stable integer seed
function dateSeed(dateStr, subject) {
  const str = dateStr + subject;
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
    hash = hash >>> 0; // keep unsigned 32-bit
  }
  return hash;
}

// ── Build schedule for one date ───────────────────────────────────────────────
export async function buildScheduleForDate(dateStr) {
  const client = await getClient();
  try {
    await client.query("BEGIN");

    const results = {};

    for (const subject of SUBJECTS) {
      // Check if already scheduled (idempotent)
      const existing = await client.query(
        `SELECT id FROM daily_schedule WHERE schedule_date = $1 AND subject = $2`,
        [dateStr, subject]
      );
      if (existing.rows.length > 0) {
        console.log(`[Scheduler] ${dateStr} ${subject} — already scheduled, skipping`);
        results[subject] = "already_scheduled";
        continue;
      }

      // Fetch all active questions for this subject
      // grade IS NULL means the question is universal (shared across grades)
      const { rows: pool } = await client.query(
        `SELECT id FROM questions
         WHERE subject = $1
           AND is_active = TRUE
         ORDER BY id`,
        [subject]
      );

      if (pool.length < QUESTIONS_PER_QUIZ) {
        console.warn(
          `[Scheduler] Not enough questions for ${subject} on ${dateStr}: ` +
          `found ${pool.length}, need ${QUESTIONS_PER_QUIZ}`
        );
        results[subject] = `insufficient_questions:${pool.length}`;
        continue;
      }

      const seed = dateSeed(dateStr, subject);
      const ids = pool.map((r) => r.id);
      const shuffled = seededShuffle(ids, seed);
      const chosen = shuffled.slice(0, QUESTIONS_PER_QUIZ);

      await client.query(
        `INSERT INTO daily_schedule (schedule_date, subject, question_ids)
         VALUES ($1, $2, $3)`,
        [dateStr, subject, JSON.stringify(chosen)]
      );

      console.log(`[Scheduler] ${dateStr} ${subject} → questions [${chosen.join(", ")}]`);
      results[subject] = "scheduled";
    }

    await client.query("COMMIT");
    return results;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// ── Get today's questions for a subject (with full question data) ─────────────
export async function getTodayQuestions(subject) {
  const today = new Date().toISOString().slice(0, 10); // "YYYY-MM-DD"

  // Check schedule exists
  let { rows: schedule } = await query(
    `SELECT question_ids FROM daily_schedule
     WHERE schedule_date = $1 AND subject = $2`,
    [today, subject]
  );

  // Lazy build: if today isn't scheduled yet, build it now
  if (schedule.length === 0) {
    console.log(`[Scheduler] Lazy-building schedule for ${today} ${subject}`);
    await buildScheduleForDate(today);
    ({ rows: schedule } = await query(
      `SELECT question_ids FROM daily_schedule
       WHERE schedule_date = $1 AND subject = $2`,
      [today, subject]
    ));
  }

  if (schedule.length === 0) {
    return null; // still nothing — not enough questions in bank
  }

  const questionIds = schedule[0].question_ids;

  // Fetch full question rows, preserving the scheduled order
  const { rows: questions } = await query(
    `SELECT id, question_text, options, correct_index, difficulty
     FROM questions
     WHERE id = ANY($1)`,
    [questionIds]
  );

  // Sort back to scheduled order (ANY() doesn't preserve it)
  const ordered = questionIds.map((id) => questions.find((q) => q.id === id)).filter(Boolean);

  return ordered;
}
