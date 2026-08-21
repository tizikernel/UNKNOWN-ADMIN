import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import { createClient } from "@supabase/supabase-js";
import { createKeyCode, isStrongPassword, normalizeDuration } from "./lib/key-utils.js";

const required = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "ADMIN_PASSWORD"];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  throw new Error(`Faltan variables de entorno: ${missing.join(", ")}`);
}
if (!isStrongPassword(process.env.ADMIN_PASSWORD)) {
  throw new Error("ADMIN_PASSWORD debe contener al menos 16 caracteres.");
}

const app = express();
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const sessions = new Map();
const SESSION_TTL_MS = 1000 * 60 * 60 * 8;

app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));
app.use(express.static("public", { extensions: ["html"] }));

function readCookies(request) {
  return Object.fromEntries(
    (request.headers.cookie || "")
      .split(";")
      .map((part) => part.trim().split("="))
      .filter(([key, value]) => key && value),
  );
}

function timingSafeMatch(value, expected) {
  const source = Buffer.from(String(value || ""));
  const target = Buffer.from(expected);
  return source.length === target.length && crypto.timingSafeEqual(source, target);
}

function createSession() {
  const token = crypto.randomBytes(32).toString("base64url");
  sessions.set(token, Date.now() + SESSION_TTL_MS);
  return token;
}

function requireAdmin(request, response, next) {
  const token = readCookies(request).key_admin_session;
  const expiration = token && sessions.get(token);
  if (!expiration || expiration < Date.now()) {
    if (token) sessions.delete(token);
    return response.status(401).json({ error: "Sesión de administrador requerida." });
  }
  next();
}

async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    console.error(`[Supabase RPC] ${name}:`, error.message);
    throw new Error(error.message);
  }
  return data;
}

function adminArgs(args = {}) {
  return { p_admin_password: process.env.ADMIN_PASSWORD, ...args };
}

app.get("/api/health", (_request, response) => {
  response.json({ ok: true, service: "key-admin-console" });
});

app.post("/api/auth/login", (request, response) => {
  if (!timingSafeMatch(request.body?.password, process.env.ADMIN_PASSWORD)) {
    return response.status(401).json({ error: "Contraseña incorrecta." });
  }
  const session = createSession();
  response.cookie("key_admin_session", session, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SESSION_TTL_MS,
    path: "/",
  });
  response.json({ ok: true });
});

app.post("/api/auth/logout", (request, response) => {
  const token = readCookies(request).key_admin_session;
  if (token) sessions.delete(token);
  response.clearCookie("key_admin_session", { path: "/" });
  response.json({ ok: true });
});

app.get("/api/dashboard", requireAdmin, async (_request, response, next) => {
  try {
    response.json(await rpc("admin_dashboard", adminArgs()));
  } catch (error) { next(error); }
});

app.get("/api/keys", requireAdmin, async (_request, response, next) => {
  try {
    response.json(await rpc("admin_list_keys", adminArgs()));
  } catch (error) { next(error); }
});

app.get("/api/events", requireAdmin, async (request, response, next) => {
  try {
    const limit = Math.min(Math.max(Number(request.query.limit) || 100, 1), 250);
    response.json(await rpc("admin_recent_events", adminArgs({ p_limit: limit })));
  } catch (error) { next(error); }
});

app.post("/api/keys", requireAdmin, async (request, response, next) => {
  try {
    const duration = normalizeDuration(request.body?.durationDays);
    const key = createKeyCode(request.body?.prefix);
    const notes = String(request.body?.notes || "").trim().slice(0, 500) || null;
    const result = await rpc("admin_create_key", adminArgs({
      p_key_code: key,
      p_duration_days: duration,
      p_notes: notes,
    }));
    response.status(201).json(Array.isArray(result) ? result[0] : result);
  } catch (error) { next(error); }
});

app.patch("/api/keys/:id", requireAdmin, async (request, response, next) => {
  try {
    const body = request.body || {};
    const extraDays = body.extraDays === undefined || body.extraDays === "" ? 0 : Number(body.extraDays);
    if (!Number.isInteger(extraDays) || extraDays < 0 || extraDays > 3650) {
      return response.status(400).json({ error: "Los días adicionales deben ser un entero entre 0 y 3650." });
    }
    const status = ["active", "suspended", "revoked"].includes(body.status) ? body.status : null;
    const notes = body.notes === undefined ? null : String(body.notes).trim().slice(0, 500);
    const expiresAt = body.expiresAt ? new Date(body.expiresAt).toISOString() : null;
    response.json(await rpc("admin_update_key", adminArgs({
      p_key_id: request.params.id,
      p_status: status,
      p_expires_at: expiresAt,
      p_extra_days: extraDays,
      p_notes: notes,
    })));
  } catch (error) { next(error); }
});

app.post("/api/keys/:id/reset-device", requireAdmin, async (request, response, next) => {
  try {
    response.json(await rpc("admin_reset_device", adminArgs({ p_key_id: request.params.id })));
  } catch (error) { next(error); }
});

app.post("/api/validate", async (request, response, next) => {
  try {
    const keyCode = String(request.body?.keyCode || "").trim().toUpperCase();
    const fingerprint = String(request.body?.deviceFingerprint || "").trim();
    const label = String(request.body?.deviceLabel || "").trim().slice(0, 120) || null;
    if (!keyCode || !fingerprint || fingerprint.length < 8) {
      return response.status(400).json({ valid: false, reason: "key_and_device_required" });
    }
    const result = await rpc("validate_access_key", {
      p_key_code: keyCode,
      p_device_fingerprint: fingerprint,
      p_device_label: label,
    });
    response.json(Array.isArray(result) ? result[0] : result);
  } catch (error) { next(error); }
});

app.use((error, _request, response, _next) => {
  response.status(500).json({ error: error.message || "Error interno." });
});

const port = Number(process.env.PORT || 10000);
app.listen(port, () => console.log(`Key admin console running on port ${port}`));
