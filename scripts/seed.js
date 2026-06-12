// scripts/seed.js
// Inserts a small set of demo questions so you can test without uploading PDFs.
// Run: npm run db:seed

import pg from "pg";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";
dotenv.config();

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const DEMO_STUDENTS = [
  { name: "Aarav Sharma",       grade: 10, branch: "A", country: "India",        password: "aarav123" },
  { name: "Priya Nair",         grade: 11, branch: "B", country: "India",        password: "priya123" },
  { name: "Mohammed Al-Rashid", grade: 9,  branch: "A", country: "Saudi Arabia", password: "mohd123"  },
  { name: "Sneha Kapoor",       grade: 12, branch: "C", country: "India",        password: "sneha123" },
];

const DEMO_QUESTIONS = [
  // PHYSICS
  { subject:"physics", grade:null, question_text:"Which law states that force equals mass times acceleration?", options:["Newton's 1st Law","Newton's 2nd Law","Newton's 3rd Law","Hooke's Law"], correct_index:1, difficulty:"easy" },
  { subject:"physics", grade:null, question_text:"What is the SI unit of electric current?", options:["Volt","Ohm","Ampere","Watt"], correct_index:2, difficulty:"easy" },
  { subject:"physics", grade:null, question_text:"The speed of light in vacuum is approximately:", options:["3×10⁸ m/s","3×10⁶ m/s","3×10¹⁰ m/s","3×10⁴ m/s"], correct_index:0, difficulty:"medium" },
  { subject:"physics", grade:null, question_text:"Which type of wave does not require a medium?", options:["Sound wave","Seismic wave","Electromagnetic wave","Water wave"], correct_index:2, difficulty:"medium" },
  { subject:"physics", grade:null, question_text:"The bending of light around obstacles is called:", options:["Reflection","Refraction","Diffraction","Dispersion"], correct_index:2, difficulty:"medium" },
  { subject:"physics", grade:null, question_text:"Which quantity is conserved in all collisions?", options:["Kinetic energy","Momentum","Speed","Acceleration"], correct_index:1, difficulty:"medium" },
  { subject:"physics", grade:null, question_text:"Ohm's law states that V is proportional to:", options:["Resistance","Current","Power","Frequency"], correct_index:1, difficulty:"easy" },
  // CHEMISTRY
  { subject:"chemistry", grade:null, question_text:"The atomic number of Carbon is:", options:["4","6","8","12"], correct_index:1, difficulty:"easy" },
  { subject:"chemistry", grade:null, question_text:"Which gas is produced when zinc reacts with dilute H₂SO₄?", options:["Oxygen","Carbon dioxide","Hydrogen","Nitrogen"], correct_index:2, difficulty:"medium" },
  { subject:"chemistry", grade:null, question_text:"The pH of pure water at 25°C is:", options:["5","6","7","8"], correct_index:2, difficulty:"easy" },
  { subject:"chemistry", grade:null, question_text:"Which of these is a noble gas?", options:["Nitrogen","Oxygen","Argon","Chlorine"], correct_index:2, difficulty:"easy" },
  { subject:"chemistry", grade:null, question_text:"Rusting of iron is an example of:", options:["Physical change","Reduction","Oxidation","Decomposition"], correct_index:2, difficulty:"medium" },
  { subject:"chemistry", grade:null, question_text:"The valency of oxygen is:", options:["1","2","3","4"], correct_index:1, difficulty:"easy" },
  { subject:"chemistry", grade:null, question_text:"Which acid is present in lemon juice?", options:["Acetic acid","Citric acid","Tartaric acid","Oxalic acid"], correct_index:1, difficulty:"easy" },
  // BIOLOGY
  { subject:"biology", grade:null, question_text:"The powerhouse of the cell is:", options:["Nucleus","Ribosome","Mitochondria","Golgi body"], correct_index:2, difficulty:"easy" },
  { subject:"biology", grade:null, question_text:"Which blood group is the universal donor?", options:["A","B","AB","O"], correct_index:3, difficulty:"medium" },
  { subject:"biology", grade:null, question_text:"Photosynthesis takes place in:", options:["Mitochondria","Chloroplast","Nucleus","Vacuole"], correct_index:1, difficulty:"easy" },
  { subject:"biology", grade:null, question_text:"DNA stands for:", options:["Deoxyribose Nucleic Acid","Di-nucleic Acid","Dynamic Nucleic Acid","Deoxyribonucleic Acid"], correct_index:3, difficulty:"medium" },
  { subject:"biology", grade:null, question_text:"Plants lose water through leaves via:", options:["Transpiration","Respiration","Photosynthesis","Osmosis"], correct_index:0, difficulty:"easy" },
  { subject:"biology", grade:null, question_text:"The basic unit of life is:", options:["Tissue","Organ","Cell","Organism"], correct_index:2, difficulty:"easy" },
  { subject:"biology", grade:null, question_text:"Which organ produces insulin?", options:["Liver","Kidney","Pancreas","Stomach"], correct_index:2, difficulty:"medium" },
  // MATHEMATICS
  { subject:"mathematics", grade:null, question_text:"What is the value of sin(90°)?", options:["0","0.5","1","√2/2"], correct_index:2, difficulty:"easy" },
  { subject:"mathematics", grade:null, question_text:"The derivative of x² with respect to x is:", options:["x","2x","x²","2"], correct_index:1, difficulty:"medium" },
  { subject:"mathematics", grade:null, question_text:"In a right triangle with legs 3 and 4, the hypotenuse is:", options:["5","6","7","√7"], correct_index:0, difficulty:"easy" },
  { subject:"mathematics", grade:null, question_text:"What is the sum of interior angles of a hexagon?", options:["540°","620°","720°","840°"], correct_index:2, difficulty:"medium" },
  { subject:"mathematics", grade:null, question_text:"If log₁₀(100) = x, then x equals:", options:["1","2","10","100"], correct_index:1, difficulty:"easy" },
  { subject:"mathematics", grade:null, question_text:"The area of a circle with radius r is:", options:["πr","2πr","πr²","2πr²"], correct_index:2, difficulty:"easy" },
  { subject:"mathematics", grade:null, question_text:"What is the value of cos(0°)?", options:["0","1","-1","0.5"], correct_index:1, difficulty:"easy" },
];

async function seed() {
  const client = await pool.connect();
  try {
    console.log("🌱 Seeding demo data…\n");

    // Students
    console.log("👤 Inserting demo students…");
    for (const s of DEMO_STUDENTS) {
      const hash = await bcrypt.hash(s.password, 12);
      await client.query(
        `INSERT INTO students (name, grade, branch, country, password_hash)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [s.name, s.grade, s.branch, s.country, hash]
      );
      console.log(`   ✓ ${s.name} (password: ${s.password})`);
    }

    // Questions
    console.log("\n📝 Inserting demo questions…");
    let count = 0;
    for (const q of DEMO_QUESTIONS) {
      const { rowCount } = await client.query(
        `INSERT INTO questions (subject, grade, question_text, options, correct_index, difficulty)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT DO NOTHING`,
        [q.subject, q.grade, q.question_text, JSON.stringify(q.options), q.correct_index, q.difficulty]
      );
      count += rowCount;
    }
    console.log(`   ✓ ${count} questions inserted`);

    // Verify counts
    const { rows: qCounts } = await client.query(
      `SELECT subject, COUNT(*) FROM questions WHERE is_active = TRUE GROUP BY subject ORDER BY subject`
    );
    console.log("\n📊 Question bank:");
    qCounts.forEach(r => console.log(`   ${r.subject}: ${r.count} questions`));

    console.log("\n✅ Seed complete. Test login credentials:");
    DEMO_STUDENTS.forEach(s => console.log(`   ${s.name} → password: ${s.password}`));
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch(err => { console.error("❌ Seed failed:", err.message); process.exit(1); });
