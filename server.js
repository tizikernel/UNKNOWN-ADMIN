import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import { createClient } from "@supabase/supabase-js";
import { createKeyCode, isStrongPassword, normalizeDuration } from "./lib/key-utils.js";

const required = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "ADMIN_PASSWORD"];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) throw new Error(`Faltan variables de entorno: ${missing.join(", ")}`);
if (!isStrongPassword(process.env.ADMIN_PASSWORD)) throw new Error("ADMIN_PASSWORD debe contener al menos 16 caracteres.");

const app = express();
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const sessions = new Map();
const SESSION_TTL_MS = 1000 * 60 * 60 * 8;
const frontendOrigin = (process.env.FRONTEND_ORIGIN || "").replace(/\/$/, "");
const remoteOrigin = (process.env.REMOTE_ORIGIN || "").replace(/\/$/, "");
const wallAgentUrl = (process.env.WALL_AGENT_URL || "").replace(/\/$/, "");
const wallAgentToken = String(process.env.WALL_AGENT_TOKEN || "").trim();
const wallCommands = new Set(["devices", "send", "check-status", "check-ffrtc", "burla-ffrtc"]);
const allowedOrigins = new Set([frontendOrigin, remoteOrigin].filter(Boolean));
const usesCrossSiteFrontend = Boolean(frontendOrigin);
const sessionCookieOptions = {
  httpOnly: true,
  secure: usesCrossSiteFrontend || process.env.NODE_ENV === "production",
  sameSite: usesCrossSiteFrontend ? "none" : "lax",
  maxAge: SESSION_TTL_MS,
  path: "/",
};

app.disable("x-powered-by");
app.use((request, response, next) => {
  const origin = request.get("origin");
  if (origin && allowedOrigins.has(origin)) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Remote-Key, X-Remote-Device");
    response.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,OPTIONS");
    response.append("Vary", "Origin");
    if (request.method === "OPTIONS") return response.sendStatus(204);
  }
  next();
});
app.use(express.json({ limit: "32kb" }));
app.use(express.static("public", { extensions: ["html"] }));

function readCookies(request) { return Object.fromEntries((request.headers.cookie || "").split(";").map((part) => part.trim().split("=")).filter(([key, value]) => key && value)); }
function timingSafeMatch(value, expected) { const source = Buffer.from(String(value || "")); const target = Buffer.from(expected); return source.length === target.length && crypto.timingSafeEqual(source, target); }
function createSession() { const token = crypto.randomBytes(32).toString("base64url"); sessions.set(token, Date.now() + SESSION_TTL_MS); return token; }
function getSessionToken(request) { const authorization = request.get("authorization") || ""; return authorization.startsWith("Bearer ") ? authorization.slice(7) : readCookies(request).unknown_team_admin; }
function requireAdmin(request, response, next) { const token = getSessionToken(request); const expiration = token && sessions.get(token); if (!expiration || expiration < Date.now()) { if (token) sessions.delete(token); return response.status(401).json({ error: "Sesión de administrador requerida." }); } next(); }
function remoteAccessHeaders(request) { return { keyCode: String(request.get("x-remote-key") || "").trim().toUpperCase(), fingerprint: String(request.get("x-remote-device") || "").trim() }; }
async function requireRemoteAccess(request, response, next) {
  const { keyCode, fingerprint } = remoteAccessHeaders(request);
  if (!keyCode || fingerprint.length < 8) return response.status(401).json({ error: "Key y dispositivo remoto requeridos." });
  try {
    const result = await rpc("validate_access_key", { p_key_code: keyCode, p_device_fingerprint: fingerprint, p_device_label: "UNKNOWN REMOTE · CONECTAR" });
    const validation = Array.isArray(result) ? result[0] : result;
    if (!validation?.valid) return response.status(403).json({ error: "La key no permite esta conexión remota." });
    request.remoteAccess = validation;
    next();
  } catch (error) {
    next(error);
  }
}
async function rpc(name, args = {}) { const { data, error } = await supabase.rpc(name, args); if (error) { console.error(`[Supabase RPC] ${name}:`, error.message); throw new Error(error.message); } return data; }
function adminArgs(args = {}) { return { p_admin_password: process.env.ADMIN_PASSWORD, ...args }; }
function remoteHost(value) { const host = String(value || "").trim(); if (!host || host.length > 120 || !/^[a-z0-9.:-]+$/i.test(host)) throw new Error("Host remoto inválido."); return host; }
function remotePort(value, label) { const port = Number(value); if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${label} inválido.`); return port; }
function remotePairingCode(value) { const code = String(value || "").trim(); if (!/^\d{6}$/.test(code)) throw new Error("El código de emparejamiento debe tener 6 dígitos."); return code; }
function remoteTarget(value) { const target = String(value || "").trim(); if (target && (target.length > 120 || !/^[a-z0-9._:-]+$/i.test(target))) throw new Error("Dispositivo ADB inválido."); return target; }
async function wallAgentRequest(path, options = {}) {
  if (!wallAgentUrl) return { configured: false, connected: false, message: "WALL_AGENT_URL no está configurado en Render." };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const result = await fetch(`${wallAgentUrl}${path}`, { ...options, signal: controller.signal, headers: { "Content-Type": "application/json", ...(wallAgentToken ? { Authorization: `Bearer ${wallAgentToken}` } : {}), ...(options.headers || {}) } });
    const data = await result.json().catch(() => ({}));
    if (!result.ok) throw new Error(data.error || `El agente WALL respondió con HTTP ${result.status}.`);
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

app.get("/api/health", (_request, response) => response.json({ ok: true, service: "unknown-team-admin" }));
app.post("/api/auth/login", (request, response) => { if (!timingSafeMatch(request.body?.password, process.env.ADMIN_PASSWORD)) return response.status(401).json({ error: "Contraseña incorrecta." }); const session = createSession(); response.cookie("unknown_team_admin", session, sessionCookieOptions); response.json({ ok: true, sessionToken: request.get("origin") === frontendOrigin ? session : undefined }); });
app.post("/api/auth/logout", (request, response) => { const token = getSessionToken(request); if (token) sessions.delete(token); response.clearCookie("unknown_team_admin", sessionCookieOptions); response.json({ ok: true }); });
app.get("/api/dashboard", requireAdmin, async (_request, response, next) => { try { response.json(await rpc("admin_dashboard", adminArgs())); } catch (error) { next(error); } });
app.get("/api/keys", requireAdmin, async (_request, response, next) => { try { response.json(await rpc("admin_list_keys", adminArgs())); } catch (error) { next(error); } });
app.get("/api/events", requireAdmin, async (request, response, next) => { try { const limit = Math.min(Math.max(Number(request.query.limit) || 100, 1), 250); response.json(await rpc("admin_recent_events", adminArgs({ p_limit: limit }))); } catch (error) { next(error); } });
app.get("/api/wall/status", requireAdmin, async (_request, response, next) => { try { response.json(await wallAgentRequest("/health")); } catch (error) { next(error); } });
app.post("/api/wall/command", requireAdmin, async (request, response, next) => { try { const command = String(request.body?.command || ""); if (!wallCommands.has(command)) return response.status(400).json({ error: "Comando WALL no permitido." }); const options = request.body?.options && typeof request.body.options === "object" ? request.body.options : {}; const result = await wallAgentRequest("/wall/command", { method: "POST", body: JSON.stringify({ command, options }) }); response.json(result); } catch (error) { next(error); } });
app.get("/api/remote/status", requireRemoteAccess, async (_request, response, next) => { try { response.json(await wallAgentRequest("/remote/status")); } catch (error) { next(error); } });
app.post("/api/remote/pair", requireRemoteAccess, async (request, response, next) => { try { const host = remoteHost(request.body?.host); const pairingPort = remotePort(request.body?.pairingPort, "Puerto de emparejamiento"); const pairingCode = remotePairingCode(request.body?.pairingCode); response.json(await wallAgentRequest("/remote/pair", { method: "POST", body: JSON.stringify({ host, pairingPort, pairingCode }) })); } catch (error) { next(error); } });
app.post("/api/remote/connect", requireRemoteAccess, async (request, response, next) => { try { const host = remoteHost(request.body?.host); const connectPort = remotePort(request.body?.connectPort, "Puerto de conexión"); response.json(await wallAgentRequest("/remote/connect", { method: "POST", body: JSON.stringify({ host, connectPort }) })); } catch (error) { next(error); } });
app.post("/api/remote/disconnect", requireRemoteAccess, async (request, response, next) => { try { const host = remoteHost(request.body?.host); const connectPort = remotePort(request.body?.connectPort, "Puerto de conexión"); response.json(await wallAgentRequest("/remote/disconnect", { method: "POST", body: JSON.stringify({ host, connectPort }) })); } catch (error) { next(error); } });
app.post("/api/remote/wall", requireRemoteAccess, async (request, response, next) => { try { const target = remoteTarget(request.body?.target); response.json(await wallAgentRequest("/remote/wall", { method: "POST", body: JSON.stringify({ target }) })); } catch (error) { next(error); } });
app.post("/api/remote/bypass", requireRemoteAccess, async (request, response, next) => { try { const target = remoteTarget(request.body?.target); response.json(await wallAgentRequest("/remote/bypass", { method: "POST", body: JSON.stringify({ target }) })); } catch (error) { next(error); } });
app.post("/api/keys", requireAdmin, async (request, response, next) => { try { const result = await rpc("admin_create_key", adminArgs({ p_key_code: createKeyCode(request.body?.prefix), p_duration_days: normalizeDuration(request.body?.durationDays) })); response.status(201).json(Array.isArray(result) ? result[0] : result); } catch (error) { next(error); } });
app.patch("/api/keys/:id", requireAdmin, async (request, response, next) => { try { const body = request.body || {}; const extraDays = body.extraDays === undefined || body.extraDays === "" ? 0 : Number(body.extraDays); if (!Number.isInteger(extraDays) || extraDays < 0 || extraDays > 3650) return response.status(400).json({ error: "Los días adicionales deben ser un entero entre 0 y 3650." }); const status = ["active", "suspended", "revoked"].includes(body.status) ? body.status : null; response.json(await rpc("admin_update_key", adminArgs({ p_key_id: request.params.id, p_status: status, p_expires_at: body.expiresAt ? new Date(body.expiresAt).toISOString() : null, p_extra_days: extraDays }))); } catch (error) { next(error); } });
app.post("/api/keys/:id/reset-device", requireAdmin, async (request, response, next) => { try { response.json(await rpc("admin_reset_device", adminArgs({ p_key_id: request.params.id }))); } catch (error) { next(error); } });
app.post("/api/validate", async (request, response, next) => { try { const keyCode = String(request.body?.keyCode || "").trim().toUpperCase(); const fingerprint = String(request.body?.deviceFingerprint || "").trim(); const label = String(request.body?.deviceLabel || "").trim().slice(0, 120) || null; if (!keyCode || !fingerprint || fingerprint.length < 8) return response.status(400).json({ valid: false, reason: "key_and_device_required" }); const result = await rpc("validate_access_key", { p_key_code: keyCode, p_device_fingerprint: fingerprint, p_device_label: label }); response.json(Array.isArray(result) ? result[0] : result); } catch (error) { next(error); } });
app.use((error, _request, response, _next) => response.status(400).json({ error: error.message || "Error interno." }));
const port = Number(process.env.PORT || 10000);
app.listen(port, () => console.log(`UNKNOWN TEAM admin running on port ${port}`));
