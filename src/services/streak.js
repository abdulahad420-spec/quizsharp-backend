// src/services/streak.js
// Called after every successful quiz submission.
// Uses a DB upsert so it's safe to call multiple times.

import { query } from "../db/pool.js";

export async function updateStreak(studentId, dateStr) {
  // Get or create streak row
  await query(
    `INSERT INTO streaks (student_id) VALUES ($1)
     ON CONFLICT (student_id) DO NOTHING`,
    [studentId]
  );

  const { rows } = await query(
    `SELECT current_streak, longest_streak, last_active_date, history
     FROM streaks WHERE student_id = $1`,
    [studentId]
  );

  const data = rows[0];
  const today = dateStr;

  // Already updated today (multiple subjects count as one day)
  if (data.last_active_date === today) {
    // Increment today's subject count in history
    const history = data.history || {};
    history[today] = (history[today] || 0) + 1;
    await query(
      `UPDATE streaks SET history = $1 WHERE student_id = $2`,
      [JSON.stringify(history), studentId]
    );
    return {
      currentStreak: data.current_streak,
      longestStreak: data.longest_streak,
      lastActiveDate: today,
      history,
    };
  }

  // Check if yesterday was active
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = yesterday.toISOString().slice(0, 10);
  const consecutive = data.last_active_date === yesterdayStr;

  const newStreak = consecutive ? data.current_streak + 1 : 1;
  const newLongest = Math.max(data.longest_streak, newStreak);
  const history = data.history || {};
  history[today] = 1;

  await query(
    `UPDATE streaks
     SET current_streak  = $1,
         longest_streak  = $2,
         last_active_date = $3,
         history         = $4
     WHERE student_id = $5`,
    [newStreak, newLongest, today, JSON.stringify(history), studentId]
  );

  return {
    currentStreak: newStreak,
    longestStreak: newLongest,
    lastActiveDate: today,
    history,
  };
}

export async function getStreak(studentId) {
  const { rows } = await query(
    `SELECT current_streak, longest_streak, last_active_date, history
     FROM streaks WHERE student_id = $1`,
    [studentId]
  );
  if (rows.length === 0) {
    return { currentStreak: 0, longestStreak: 0, lastActiveDate: null, history: {} };
  }
  const r = rows[0];
  return {
    currentStreak: r.current_streak,
    longestStreak: r.longest_streak,
    lastActiveDate: r.last_active_date,
    history: r.history,
  };
}
