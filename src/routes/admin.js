// src/routes/admin.js
// All routes require the ADMIN_SECRET header.
//
// POST /api/admin/upload-pdf        — upload a PDF, trigger extraction
// GET  /api/admin/pdfs              — list uploaded PDFs + status
// POST /api/admin/reextract/:id     — re-run extraction on an existing PDF
// POST /api/admin/import-students   — import students from CSV
// GET  /api/admin/questions         — list questions (filterable)
// PATCH /api/admin/questions/:id    — toggle active, fix correct_index
// GET  /api/admin/schedule-today    — manually trigger today's schedule build
// GET  /api/admin/stats             — dashboard numbers

import { Router } from "express";
import multer from "multer";
import { query } from "../db/pool.js";
import { requireAdmin } from "../middleware/auth.js";
import { extractQuestionsFromPdf } from "../services/pdfExtractor.js";
import { buildScheduleForDate } from "../services/scheduler.js";
import { importStudentsFromCsv } from "../services/studentImporter.js";

const router = Router();
router.use(requireAdmin);

// Multer: store files in memory (max 20 MB per file)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === "application/pdf") cb(null, true);
    else cb(new Error("Only PDF files are accepted."));
  },
});

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === "text/csv" || file.originalname.endsWith(".csv")) cb(null, true);
    else cb(new Error("Only CSV files are accepted."));
  },
});

// ── Upload PDF + extract questions ────────────────────────────────────────────
router.post("/upload-pdf", upload.single("pdf"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No PDF uploaded." });

  const subject = req.body.subject?.toLowerCase();
  const validSubjects = ["physics", "chemistry", "biology", "mathematics"];
  if (!validSubjects.includes(subject)) {
    return res.status(400).json({ error: "subject must be one of: " + validSubjects.join(", ") });
  }

  const grade = req.body.grade ? parseInt(req.body.grade) : null;

  // Create library record
  const { rows } = await query(
    `INSERT INTO pdf_library (filename, original_name, subject, grade)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [
      `${Date.now()}_${req.file.originalname}`,
      req.file.originalname,
      subject,
      grade,
    ]
  );
  const pdfId = rows[0].id;

  // Run extraction asynchronously — respond immediately, client polls status
  extractQuestionsFromPdf(req.file.buffer, pdfId).catch((err) =>
    console.error(`[Admin] PDF extraction failed for ${pdfId}:`, err.message)
  );

  res.status(202).json({
    message: "PDF uploaded. Extraction started in background.",
    pdfId,
    pollUrl: `/api/admin/pdfs/${pdfId}`,
  });
});

// ── PDF status ────────────────────────────────────────────────────────────────
router.get("/pdfs", async (req, res) => {
  const { rows } = await query(
    `SELECT id, original_name, subject, grade, status,
            questions_found, uploaded_at, extracted_at, error_message
     FROM pdf_library
     ORDER BY uploaded_at DESC`
  );
  res.json({ pdfs: rows });
});

router.get("/pdfs/:id", async (req, res) => {
  const { rows } = await query(
    `SELECT * FROM pdf_library WHERE id = $1`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: "PDF not found." });
  res.json({ pdf: rows[0] });
});

// ── Re-run extraction on an existing PDF ──────────────────────────────────────
// Note: requires the original file — store files on disk/S3 in production
router.post("/reextract/:id", upload.single("pdf"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Upload the PDF again to re-extract." });
  const pdfId = parseInt(req.params.id);
  const { rows } = await query(`SELECT id FROM pdf_library WHERE id = $1`, [pdfId]);
  if (!rows.length) return res.status(404).json({ error: "PDF record not found." });

  // Delete old questions from this source
  await query(`UPDATE questions SET is_active = FALSE WHERE source_pdf_id = $1`, [pdfId]);

  extractQuestionsFromPdf(req.file.buffer, pdfId).catch((err) =>
    console.error(`[Admin] Re-extraction failed for ${pdfId}:`, err.message)
  );

  res.status(202).json({ message: "Re-extraction started." });
});

// ── Import students from CSV ───────────────────────────────────────────────────
// CSV format: name,grade,branch,country,password
router.post("/import-students", csvUpload.single("csv"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No CSV uploaded." });

  try {
    const result = await importStudentsFromCsv(req.file.buffer);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ── Question bank ─────────────────────────────────────────────────────────────
router.get("/questions", async (req, res) => {
  const { subject, grade, is_active } = req.query;
  const conditions = [];
  const params = [];

  if (subject) { conditions.push(`subject = $${params.length + 1}`); params.push(subject); }
  if (grade)   { conditions.push(`grade = $${params.length + 1}`);   params.push(grade); }
  if (is_active !== undefined) {
    conditions.push(`is_active = $${params.length + 1}`);
    params.push(is_active === "true");
  }

  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const { rows } = await query(
    `SELECT id, subject, grade, question_text, options, correct_index,
            difficulty, is_active, created_at
     FROM questions ${where}
     ORDER BY subject, grade, id
     LIMIT 200`,
    params
  );
  res.json({ questions: rows, total: rows.length });
});

router.patch("/questions/:id", async (req, res) => {
  const { is_active, correct_index, question_text } = req.body;
  const updates = [];
  const params = [];

  if (is_active !== undefined)   { updates.push(`is_active = $${params.length+1}`);     params.push(is_active); }
  if (correct_index !== undefined){ updates.push(`correct_index = $${params.length+1}`); params.push(correct_index); }
  if (question_text)              { updates.push(`question_text = $${params.length+1}`); params.push(question_text); }

  if (!updates.length) return res.status(400).json({ error: "Nothing to update." });

  params.push(req.params.id);
  const { rows } = await query(
    `UPDATE questions SET ${updates.join(", ")} WHERE id = $${params.length} RETURNING *`,
    params
  );
  if (!rows.length) return res.status(404).json({ error: "Question not found." });
  res.json({ question: rows[0] });
});

// ── Manually trigger schedule ─────────────────────────────────────────────────
router.post("/schedule-today", async (req, res) => {
  const date = req.body.date || new Date().toISOString().slice(0, 10);
  const results = await buildScheduleForDate(date);
  res.json({ date, results });
});

// ── Stats dashboard ───────────────────────────────────────────────────────────
router.get("/stats", async (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const [students, questions, attempts, pdfs] = await Promise.all([
    query(`SELECT COUNT(*) FROM students WHERE is_active = TRUE`),
    query(`SELECT subject, COUNT(*) AS total FROM questions WHERE is_active = TRUE GROUP BY subject`),
    query(`SELECT COUNT(*) FROM quiz_attempts WHERE attempt_date = $1`, [today]),
    query(`SELECT status, COUNT(*) AS count FROM pdf_library GROUP BY status`),
  ]);

  res.json({
    totalStudents: parseInt(students.rows[0].count),
    questionsBySubject: questions.rows,
    attemptsToday: parseInt(attempts.rows[0].count),
    pdfsByStatus: pdfs.rows,
  });
});

export default router;
