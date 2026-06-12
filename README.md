# QuizSharp Backend

Node.js + Express + PostgreSQL backend for the CBSE Quiz Platform.

## Quick Start

### 1. Set up environment
```bash
cp .env.example .env
# Edit .env — fill in DATABASE_URL, JWT_SECRET, ANTHROPIC_API_KEY, ADMIN_SECRET
```

### 2. Create the database
**Option A — Supabase (recommended, free)**
1. Go to https://supabase.com → New Project
2. Copy the connection string from Settings → Database → URI
3. Paste into `.env` as `DATABASE_URL`

**Option B — Local PostgreSQL**
```bash
createdb quizsharp
# DATABASE_URL=postgresql://postgres:password@localhost:5432/quizsharp
```

### 3. Run migrations
```bash
npm run db:migrate
```

### 4. Seed demo data
```bash
npm run db:seed
```

### 5. Start the server
```bash
npm run dev     # development (auto-restarts)
npm start       # production
```

---

## API Reference

All routes return JSON. Protected routes require `Authorization: Bearer <token>`.

### Auth

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| GET | `/api/auth/search?q=aarav` | None | Real-time name search, returns up to 8 matches |
| POST | `/api/auth/login` | None | Returns JWT token |
| GET | `/api/auth/me` | Student | Returns decoded student profile |

**Login body:**
```json
{ "studentId": 1, "password": "aarav123" }
```

**Login response:**
```json
{
  "token": "eyJ...",
  "student": { "id": 1, "name": "Aarav Sharma", "grade": 10, "branch": "A", "country": "India" }
}
```

---

### Quiz

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| GET | `/api/quiz/status` | Student | Lock status for all 4 subjects today |
| GET | `/api/quiz/today/:subject` | Student | Today's 5 questions (no answers) |
| POST | `/api/quiz/submit` | Student | Submit answers, get score |

**Submit body:**
```json
{ "subject": "physics", "answers": [1, 2, 0, 2, 2] }
```

**Submit response:**
```json
{
  "score": 4,
  "total": 5,
  "graded": [
    { "questionId": 12, "studentAnswer": 1, "correctAnswer": 1, "isCorrect": true },
    ...
  ],
  "unlocksAt": "2025-06-13T00:00:00.000Z",
  "streak": { "currentStreak": 3, "longestStreak": 5 }
}
```

---

### Leaderboard

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| GET | `/api/leaderboard/rank?subject=physics` | Student | Student's rank in grade/branch/country |
| GET | `/api/leaderboard/top?subject=physics&scope=grade` | Student | Top 10 in scope |

**Rank response:**
```json
{
  "ranks": {
    "grade_rank": 3, "grade_total": 250,
    "branch_rank": 1, "branch_total": 65,
    "country_rank": 12, "country_total": 850
  }
}
```

---

### Student

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| GET | `/api/student/streak` | Student | Streak data |
| GET | `/api/student/history` | Student | Last 60 attempts |

---

### Admin  (Authorization: Bearer `<ADMIN_SECRET>`)

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/api/admin/upload-pdf` | Upload PDF, starts async extraction |
| GET | `/api/admin/pdfs` | List all PDFs + status |
| GET | `/api/admin/pdfs/:id` | Single PDF status (poll after upload) |
| POST | `/api/admin/reextract/:id` | Re-extract questions from a PDF |
| POST | `/api/admin/import-students` | Upload student CSV |
| GET | `/api/admin/questions` | List questions (filter by subject/grade) |
| PATCH | `/api/admin/questions/:id` | Edit a question |
| POST | `/api/admin/schedule-today` | Force-build today's schedule |
| GET | `/api/admin/stats` | Dashboard counts |

**Upload PDF (multipart/form-data):**
```
pdf       = <file>
subject   = physics | chemistry | biology | mathematics
grade     = 10   (optional — null means shared across all grades)
```

**Import students CSV format:**
```csv
name,grade,branch,country,password
Aarav Sharma,10,A,India,aarav123
Priya Nair,11,B,India,priya456
```

---

## Database Schema

```
students         — name, grade, branch, country, bcrypt hash
pdf_library      — uploaded PDFs + extraction status
questions        — MCQ bank (subject, options[], correct_index, difficulty)
daily_schedule   — 5 question IDs per subject per date
quiz_attempts    — one row per student/subject/date (UNIQUE constraint)
streaks          — current/longest streak + daily history
```

---

## Daily Question Rotation

A cron job runs at midnight every night and picks 5 questions per subject using a deterministic seeded shuffle keyed on `date + subject`. Same seed = same questions for all students. No manual work needed — just keep uploading PDFs to grow the question bank.

The scheduler also runs lazily: if a student opens the quiz before midnight's cron fires, it builds the schedule on demand.

---

## Deployment (Railway)

```bash
# Install Railway CLI
npm install -g @railway/cli
railway login
railway init
railway add postgresql          # provisions a free Postgres instance
railway variables set JWT_SECRET=... ANTHROPIC_API_KEY=... ADMIN_SECRET=...
railway up
```

Railway automatically sets `DATABASE_URL` when you add PostgreSQL.
After deploy: `railway run npm run db:migrate && railway run npm run db:seed`

---

## Connecting to the React Frontend

Replace the mock data in `src/data.js` and `App.jsx` with API calls:

```js
// Instead of: const filtered = STUDENTS.filter(...)
const res = await fetch(`${API_URL}/api/auth/search?q=${query}`);
const { students } = await res.json();

// Instead of: recordActivity(student.id)
await fetch(`${API_URL}/api/quiz/submit`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ subject, answers }),
});
```
