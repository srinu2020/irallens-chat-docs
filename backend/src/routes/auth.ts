import { Router, CookieOptions } from "express";
import bcrypt from "bcryptjs";
import { pool } from "../db";
import { signToken } from "../middleware/auth";

const router = Router();

// Cross-origin deploy (e.g. Vercel frontend + Render API) needs SameSite=None; Secure.
// Localhost same-site ports work with Lax.
function authCookieOptions(): CookieOptions {
  const crossSite = Boolean(process.env.FRONTEND_URL && !process.env.FRONTEND_URL.includes("localhost"));
  return {
    httpOnly: true,
    sameSite: crossSite ? "none" : "lax",
    secure: crossSite || process.env.NODE_ENV === "production",
    maxAge: 7 * 24 * 3600 * 1000,
  };
}

router.post("/signup", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password || password.length < 8) {
      return res.status(400).json({ error: "Email and a password of at least 8 characters are required" });
    }
    const existing = await pool.query("SELECT id FROM users WHERE email = $1", [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: "An account with that email already exists" });
    }
    const hash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email",
      [email, hash]
    );
    const user = result.rows[0];
    const token = signToken(user.id);
    res.cookie("token", token, authCookieOptions());
    res.json({ user: { id: user.id, email: user.email } });
  } catch (err) {
    console.error("Signup failed:", err);
    res.status(500).json({ error: "Signup failed. Check that the database is reachable and credentials are correct." });
  }
});

router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: "Email and password required" });
    const result = await pool.query("SELECT id, email, password_hash FROM users WHERE email = $1", [email]);
    const user = result.rows[0];
    if (!user) return res.status(401).json({ error: "Invalid email or password" });
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: "Invalid email or password" });
    const token = signToken(user.id);
    res.cookie("token", token, authCookieOptions());
    res.json({ user: { id: user.id, email: user.email } });
  } catch (err) {
    console.error("Login failed:", err);
    res.status(500).json({ error: "Login failed. Check that the database is reachable and credentials are correct." });
  }
});

router.post("/logout", (_req, res) => {
  res.clearCookie("token", authCookieOptions());
  res.json({ ok: true });
});

export default router;