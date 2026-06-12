// scripts/migrate.js
// Run once: npm run db:migrate
// Re-running is safe — uses CREATE TABLE IF NOT EXISTS throughout.

import pg from "pg";
import dotenv from "dotenv";
dotenv.config();

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const SCHEMA = `
-- ─────────────────────────────────────────────────────────────────────────────
-- STUDENTS
-- Imported from your CSV. Passwords stored as bcrypt hashes (cost 12).
-- grade: 8-12   branch: A/B/C   country: free text
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS students (
  id            SERIAL PRIMARY KEY,
  name          TEXT        NOT NULL,
  grade         SMALLINT    NOT NULL CHECK (grade BETWEEN 8 AND 12),
  branch        CHAR(1)     NOT NULL CHECK (branch IN ('A','B','C','D','E')),
  country       TEXT        NOT NULL DEFAULT 'India',
  password_hash TEXT        NOT NULL,
  is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Fast search-as-you-type on name
CREATE INDEX IF NOT EXISTS idx_students_name ON students USING gin (to_tsvector('simple', name));
-- Fast grade/branch lookups for leaderboard
CREATE INDEX IF NOT EXISTS idx_students_grade_branch ON students (grade, branch);


-- ─────────────────────────────────────────────────────────────────────────────
-- PDF LIBRARY
-- One row per uploaded file. Tracks extraction status so you can re-run.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS pdf_library (
  id              SERIAL PRIMARY KEY,
  filename        TEXT        NOT NULL,
  original_name   TEXT        NOT NULL,
  subject         TEXT        NOT NULL CHECK (subject IN ('physics','chemistry','biology','mathematics')),
  grade           SMALLINT,                    -- NULL = applies to all grades
  uploaded_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  extracted_at    TIMESTAMPTZ,                 -- NULL = not yet extracted
  questions_found INTEGER     NOT NULL DEFAULT 0,
  status          TEXT        NOT NULL DEFAULT 'pending'
                              CHECK (status IN ('pending','processing','done','error')),
  error_message   TEXT
);


-- ─────────────────────────────────────────────────────────────────────────────
-- QUESTION BANK
-- MCQs extracted from PDFs (or manually inserted).
-- options stored as a JSON array of 4 strings.
-- correct_index: 0-3
-- is_active: set false to retire a bad question without deleting it
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS questions (
  id              SERIAL PRIMARY KEY,
  subject         TEXT        NOT NULL CHECK (subject IN ('physics','chemistry','biology','mathematics')),
  grade           SMALLINT,                    -- NULL = shared across all grades
  question_text   TEXT        NOT NULL,
  options         JSONB       NOT NULL,        -- ["opt A","opt B","opt C","opt D"]
  correct_index   SMALLINT    NOT NULL CHECK (correct_index BETWEEN 0 AND 3),
  difficulty      TEXT        NOT NULL DEFAULT 'medium'
                              CHECK (difficulty IN ('easy','medium','hard')),
  source_pdf_id   INTEGER     REFERENCES pdf_library(id) ON DELETE SET NULL,
  is_active       BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Efficient daily picker: filter by subject + grade + active
CREATE INDEX IF NOT EXISTS idx_questions_subject_grade ON questions (subject, grade, is_active);


-- ─────────────────────────────────────────────────────────────────────────────
-- DAILY SCHEDULE
-- Each row = one subject's 5-question lineup for one calendar date.
-- question_ids: JSON array of exactly 5 question IDs.
-- Populated nightly by the cron job; can also be set manually.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS daily_schedule (
  id           SERIAL PRIMARY KEY,
  schedule_date DATE        NOT NULL,
  subject      TEXT        NOT NULL CHECK (subject IN ('physics','chemistry','biology','mathematics')),
  question_ids JSONB       NOT NULL,   -- [id1, id2, id3, id4, id5]
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (schedule_date, subject)      -- one lineup per subject per day
);
CREATE INDEX IF NOT EXISTS idx_schedule_date ON daily_schedule (schedule_date);


-- ─────────────────────────────────────────────────────────────────────────────
-- QUIZ ATTEMPTS
-- One row per student per subject per day.
-- answers: JSON array matching question_ids order — each value is 0-3 or null.
-- score: 0-5
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS quiz_attempts (
  id            SERIAL PRIMARY KEY,
  student_id    INTEGER     NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject       TEXT        NOT NULL CHECK (subject IN ('physics','chemistry','biology','mathematics')),
  attempt_date  DATE        NOT NULL DEFAULT CURRENT_DATE,
  answers       JSONB       NOT NULL,   -- [2, 0, null, 3, 1]
  score         SMALLINT    NOT NULL CHECK (score BETWEEN 0 AND 5),
  completed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- One attempt per student per subject per day — enforces the 24h lock at the DB level
  UNIQUE (student_id, subject, attempt_date)
);
CREATE INDEX IF NOT EXISTS idx_attempts_student ON quiz_attempts (student_id, attempt_date);
CREATE INDEX IF NOT EXISTS idx_attempts_date_subject ON quiz_attempts (attempt_date, subject, score);


-- ─────────────────────────────────────────────────────────────────────────────
-- STREAKS
-- Maintained by the backend whenever a quiz_attempt is inserted.
-- current_streak: days in a row (resets if student misses a day)
-- longest_streak: all-time best
-- history: {"2025-06-01": 3, "2025-06-02": 4} — subjects completed per day
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS streaks (
  student_id      INTEGER PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  current_streak  INTEGER     NOT NULL DEFAULT 0,
  longest_streak  INTEGER     NOT NULL DEFAULT 0,
  last_active_date DATE,
  history         JSONB       NOT NULL DEFAULT '{}'
);
`;

async function migrate() {
  const client = await pool.connect();
  try {
    console.log("🔄 Running migrations…");
    await client.query(SCHEMA);
    console.log("✅ Schema applied successfully.");
    console.log("\nTables created:");
    const { rows } = await client.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
    );
    rows.forEach(r => console.log("  •", r.tablename));
  } catch (err) {
    console.error("❌ Migration failed:", err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
