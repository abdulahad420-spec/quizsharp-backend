// src/services/pdfExtractor.js
// Extracts MCQs from a PDF using Google Gemini.
// Gemini 1.5 Flash is free up to 15 requests/minute and reads PDFs natively.

import { GoogleGenerativeAI } from "@google/generative-ai";
import { query } from "../db/pool.js";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// gemini-1.5-flash: free tier, fast, excellent at structured extraction
// gemini-1.5-pro:  higher accuracy for complex papers (still has free quota)
const MODEL = "gemini-1.5-flash";

const EXTRACTION_PROMPT = `You are an expert CBSE question paper analyst.

Extract ALL multiple-choice questions (MCQs) from this PDF.

Rules:
- Each MCQ must have exactly 4 options labeled A/B/C/D or 1/2/3/4.
- Identify the correct answer from answer keys, bold text, asterisks, or context clues.
- If the correct answer cannot be determined, set correct_index to null.
- Skip fill-in-the-blank, short answer, long answer, and diagram-based questions.
- Preserve mathematical notation as plain text (e.g. x^2, sqrt(x), H2O, CO2).
- subject must be exactly one of: physics, chemistry, biology, mathematics
- difficulty: easy (direct recall), medium (application), hard (multi-step reasoning)
- grade: the CBSE class number (8 to 12), or null if not specified in the PDF.

Return ONLY a valid JSON object — no explanation, no markdown fences, nothing else:
{
  "questions": [
    {
      "subject": "physics",
      "grade": 10,
      "question_text": "Which law states that force equals mass times acceleration?",
      "options": ["Newton's 1st Law", "Newton's 2nd Law", "Newton's 3rd Law", "Hooke's Law"],
      "correct_index": 1,
      "difficulty": "easy"
    }
  ],
  "extraction_notes": "Brief note about the PDF — e.g. grade level found, any pages skipped, answer key location"
}`;

// ── Main extraction function ──────────────────────────────────────────────────
export async function extractQuestionsFromPdf(pdfBuffer, pdfLibraryId) {
  await query(
    `UPDATE pdf_library SET status = 'processing' WHERE id = $1`,
    [pdfLibraryId]
  );

  let extractedCount = 0;

  try {
    const model = genAI.getGenerativeModel({ model: MODEL });

    // Gemini accepts PDF as inline base64 data
    const pdfPart = {
      inlineData: {
        data: pdfBuffer.toString("base64"),
        mimeType: "application/pdf",
      },
    };

    const result = await model.generateContent([EXTRACTION_PROMPT, pdfPart]);
    const raw = result.response.text().trim();

    // Strip markdown fences if Gemini wraps the JSON anyway
    const jsonStr = raw
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();

    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      throw new Error(
        `Gemini returned non-JSON output. First 300 chars: ${raw.slice(0, 300)}`
      );
    }

    if (!Array.isArray(parsed.questions)) {
      throw new Error("Response missing 'questions' array.");
    }

    const VALID_SUBJECTS = ["physics", "chemistry", "biology", "mathematics"];

    for (const q of parsed.questions) {
      // Validate shape
      if (
        !q.question_text?.trim() ||
        !Array.isArray(q.options) ||
        q.options.length !== 4 ||
        q.correct_index === null ||
        q.correct_index === undefined ||
        !Number.isInteger(q.correct_index) ||
        q.correct_index < 0 ||
        q.correct_index > 3
      ) {
        console.warn(
          "[PDF Extractor] Skipping malformed question:",
          q.question_text?.slice(0, 60) ?? "(no text)"
        );
        continue;
      }

      const subject = q.subject?.toLowerCase().trim();
      if (!VALID_SUBJECTS.includes(subject)) {
        console.warn("[PDF Extractor] Unknown subject, skipping:", subject);
        continue;
      }

      const grade =
        q.grade && Number.isInteger(q.grade) && q.grade >= 8 && q.grade <= 12
          ? q.grade
          : null;

      await query(
        `INSERT INTO questions
           (subject, grade, question_text, options, correct_index, difficulty, source_pdf_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT DO NOTHING`,
        [
          subject,
          grade,
          q.question_text.trim(),
          JSON.stringify(q.options.map((o) => String(o).trim())),
          q.correct_index,
          ["easy", "medium", "hard"].includes(q.difficulty) ? q.difficulty : "medium",
          pdfLibraryId,
        ]
      );
      extractedCount++;
    }

    await query(
      `UPDATE pdf_library
       SET status = 'done', extracted_at = NOW(), questions_found = $1
       WHERE id = $2`,
      [extractedCount, pdfLibraryId]
    );

    console.log(
      `[PDF Extractor] PDF ${pdfLibraryId} done — ${extractedCount} questions saved.` +
      (parsed.extraction_notes ? ` Notes: ${parsed.extraction_notes}` : "")
    );

    return {
      success: true,
      questionsFound: extractedCount,
      notes: parsed.extraction_notes || null,
    };
  } catch (err) {
    await query(
      `UPDATE pdf_library SET status = 'error', error_message = $1 WHERE id = $2`,
      [err.message, pdfLibraryId]
    );
    console.error(`[PDF Extractor] Failed for PDF ${pdfLibraryId}:`, err.message);
    throw err;
  }
}
