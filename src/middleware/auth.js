// src/middleware/auth.js

import jwt from "jsonwebtoken";

// ── Student auth ──────────────────────────────────────────────────────────────
// Attaches req.student = { id, name, grade, branch, country } on success
export function requireStudent(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "No token provided." });
  }
  const token = header.slice(7);
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload.role !== "student") {
      return res.status(403).json({ error: "Not a student token." });
    }
    req.student = payload;
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token." });
  }
}

// ── Admin auth ────────────────────────────────────────────────────────────────
// Simple static secret in Authorization header: "Bearer <ADMIN_SECRET>"
// For a production system you could replace this with a proper admin JWT.
export function requireAdmin(req, res, next) {
  const header = req.headers.authorization;
  const token = header?.replace("Bearer ", "");
  if (!token || token !== process.env.ADMIN_SECRET) {
    return res.status(403).json({ error: "Admin access required." });
  }
  next();
}
