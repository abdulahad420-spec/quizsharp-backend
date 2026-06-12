// src/index.js
// Main entry point for the QuizSharp backend.

import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import cron from "node-cron";
import dotenv from "dotenv";
dotenv.config();

import authRoutes        from "./routes/auth.js";
import quizRoutes        from "./routes/quiz.js";
import leaderboardRoutes from "./routes/leaderboard.js";
import adminRoutes       from "./routes/admin.js";
import studentRoutes     from "./routes/student.js";
import { buildScheduleForDate } from "./services/scheduler.js";

const app = express();
const PORT = process.env.PORT || 3001;

// ── Security & CORS ───────────────────────────────────────────────────────────
app.use(helmet());
app.use(cors({
  origin: process.env.FRONTEND_URL || "http://localhost:5173",
  credentials: true,
}));
app.use(express.json({ limit: "1mb" }));

// ── Rate limiting ─────────────────────────────────────────────────────────────
// Auth endpoints — stricter limit to prevent password brute-force
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  max: 20,
  message: { error: "Too many login attempts. Please try again in 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// General API — generous limit for 1,000 active students
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,        // 1 minute
  max: 120,
  message: { error: "Rate limit exceeded. Slow down." },
});

// Search endpoint — higher limit for real-time typing
const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
});

app.use("/api/auth/login",  authLimiter);
app.use("/api/auth/search", searchLimiter);
app.use("/api",             apiLimiter);

// ── Routes ────────────────────────────────────────────────────────────────────
app.use("/api/auth",        authRoutes);
app.use("/api/quiz",        quizRoutes);
app.use("/api/leaderboard", leaderboardRoutes);
app.use("/api/admin",       adminRoutes);
app.use("/api/student",     studentRoutes);

// ── Health check ──────────────────────────────────────────────────────────────
app.get("/health", (req, res) => {
  res.json({ status: "ok", env: process.env.NODE_ENV, time: new Date().toISOString() });
});

// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: `Route ${req.method} ${req.path} not found.` });
});

// ── Global error handler ──────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error("[Error]", err.message);
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "File too large. Maximum size is 20 MB." });
  }
  res.status(500).json({
    error: process.env.NODE_ENV === "production"
      ? "Internal server error."
      : err.message,
  });
});

// ── Cron: build daily schedule at midnight ────────────────────────────────────
// "0 0 * * *" = every day at 00:00
cron.schedule("0 0 * * *", async () => {
  const today = new Date().toISOString().slice(0, 10);
  console.log(`[Cron] Building daily schedule for ${today}…`);
  try {
    const results = await buildScheduleForDate(today);
    console.log("[Cron] Schedule built:", results);
  } catch (err) {
    console.error("[Cron] Schedule build failed:", err.message);
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀 QuizSharp backend running on port ${PORT}`);
  console.log(`   ENV: ${process.env.NODE_ENV}`);
  console.log(`   Health: http://localhost:${PORT}/health`);
  console.log(`   Frontend CORS: ${process.env.FRONTEND_URL}\n`);
});
