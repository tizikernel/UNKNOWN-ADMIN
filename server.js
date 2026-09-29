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
const remoteAgentUrl = (process.env.REMOTE_AGENT_URL || "").replace(/\/$/, "");
const remoteAgentToken = String(process.env.REMOTE_AGENT_TOKEN || "").trim();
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
    const result = await rpc("validate_access_key", { p_key_code: keyCode, p_device_fingerprint: fingerprint, p_device_label: "UNKNOWN REMOTE · CONEXIÓN" });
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
async function remoteAgentRequest(path, options = {}) {
  if (!remoteAgentUrl) return { configured: false, connected: false, message: "REMOTE_AGENT_URL no está configurado en Render." };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const result = await fetch(`${remoteAgentUrl}${path}`, { ...options, signal: controller.signal, headers: { "Content-Type": "application/json", ...(remoteAgentToken ? { Authorization: `Bearer ${remoteAgentToken}` } : {}), ...(options.headers || {}) } });
    const data = await result.json().catch(() => ({}));
    if (!result.ok) throw new Error(data.error || `El agente remoto respondió con HTTP ${result.status}.`);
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
app.get("/api/client/cs2/policy", async (request, response, next) => { try { const versionCode = Number(request.query.versionCode); if (!Number.isSafeInteger(versionCode) || versionCode < 0) return response.status(400).json({ error: "versionCode inválido." }); const result = await rpc("get_cs2_update_policy", { p_version_code: versionCode }); response.setHeader("Cache-Control", "no-store"); response.json(Array.isArray(result) ? result[0] : result); } catch (error) { next(error); } });
app.get("/api/versions", requireAdmin, async (_request, response, next) => { try { response.json(await rpc("admin_list_app_versions", adminArgs())); } catch (error) { next(error); } });
app.post("/api/versions", requireAdmin, async (request, response, next) => { try { const body = request.body || {}; const version = String(body.version || "").trim(); const versionCode = Number(body.versionCode); const minimumSupportedCode = Number(body.minimumSupportedCode ?? 0); if (!/^\d+\.\d+\.\d+$/.test(version) || !Number.isSafeInteger(versionCode) || versionCode < 0 || !Number.isSafeInteger(minimumSupportedCode) || minimumSupportedCode < 0) return response.status(400).json({ error: "Versión o código inválido." }); const result = await rpc("admin_upsert_app_version", adminArgs({ p_version: version, p_version_code: versionCode, p_enabled: body.enabled !== false, p_minimum_supported_code: minimumSupportedCode, p_download_url: String(body.downloadUrl || ""), p_updater_url: String(body.updaterUrl || ""), p_sha256: String(body.sha256 || ""), p_updater_sha256: String(body.updaterSha256 || ""), p_notes: String(body.notes || "").slice(0, 1000) })); response.status(201).json(result); } catch (error) { next(error); } });
app.patch("/api/versions/:id", requireAdmin, async (request, response, next) => { try { const enabled = request.body?.enabled; if (typeof enabled !== "boolean") return response.status(400).json({ error: "enabled debe ser booleano." }); response.json(await rpc("admin_set_app_version_enabled", adminArgs({ p_id: request.params.id, p_enabled: enabled }))); } catch (error) { next(error); } });
app.get("/api/remote/status", requireRemoteAccess, async (_request, response, next) => { try { response.json(await remoteAgentRequest("/remote/status")); } catch (error) { next(error); } });
app.post("/api/remote/pair", requireRemoteAccess, async (request, response, next) => { try { const host = remoteHost(request.body?.host); const pairingPort = remotePort(request.body?.pairingPort, "Puerto de emparejamiento"); const pairingCode = remotePairingCode(request.body?.pairingCode); response.json(await remoteAgentRequest("/remote/pair", { method: "POST", body: JSON.stringify({ host, pairingPort, pairingCode }) })); } catch (error) { next(error); } });
app.post("/api/remote/connect", requireRemoteAccess, async (request, response, next) => { try { const host = remoteHost(request.body?.host); const connectPort = remotePort(request.body?.connectPort, "Puerto de conexión"); response.json(await remoteAgentRequest("/remote/connect", { method: "POST", body: JSON.stringify({ host, connectPort }) })); } catch (error) { next(error); } });
app.post("/api/remote/disconnect", requireRemoteAccess, async (request, response, next) => { try { const host = remoteHost(request.body?.host); const connectPort = remotePort(request.body?.connectPort, "Puerto de conexión"); response.json(await remoteAgentRequest("/remote/disconnect", { method: "POST", body: JSON.stringify({ host, connectPort }) })); } catch (error) { next(error); } });
app.post("/api/keys", requireAdmin, async (request, response, next) => { try { const product = String(request.body?.product || "REMOTE").trim().toUpperCase(); const prefixMap = { CS2: "CS2", ROBLOX: "ROBLOX", REMOTE: "UNKNOWN" }; const prefix = request.body?.prefix || prefixMap[product] || "UNKNOWN"; const args = { p_key_code: createKeyCode(prefix), p_duration_days: normalizeDuration(request.body?.durationDays) }; const result = (product === "CS2" || product === "ROBLOX") ? await rpc("admin_create_key", adminArgs({ p_product: product, ...args })) : product === "REMOTE" ? await rpc("admin_create_key", adminArgs(args)) : (() => { throw new Error("Producto no permitido."); })(); response.status(201).json(Array.isArray(result) ? result[0] : result); } catch (error) { next(error); } });
app.patch("/api/keys/:id", requireAdmin, async (request, response, next) => { try { const body = request.body || {}; const extraDays = body.extraDays === undefined || body.extraDays === "" ? 0 : Number(body.extraDays); if (!Number.isInteger(extraDays) || extraDays < 0 || extraDays > 3650) return response.status(400).json({ error: "Los días adicionales deben ser un entero entre 0 y 3650." }); const status = ["active", "suspended", "revoked"].includes(body.status) ? body.status : null; response.json(await rpc("admin_update_key", adminArgs({ p_key_id: request.params.id, p_status: status, p_expires_at: body.expiresAt ? new Date(body.expiresAt).toISOString() : null, p_extra_days: extraDays }))); } catch (error) { next(error); } });
app.post("/api/keys/:id/reset-device", requireAdmin, async (request, response, next) => { try { response.json(await rpc("admin_reset_device", adminArgs({ p_key_id: request.params.id }))); } catch (error) { next(error); } });
app.post("/api/validate", async (request, response, next) => { try { const product = String(request.body?.product || "ROBLOX").trim().toUpperCase(); const keyCode = String(request.body?.keyCode || "").trim().toUpperCase(); const fingerprint = String(request.body?.deviceFingerprint || "").trim(); const label = String(request.body?.deviceLabel || "").trim().slice(0, 120) || null; if (product !== "ROBLOX") return response.status(400).json({ valid: false, reason: "unsupported_product" }); if (!/^[A-Z0-9-]{12,64}$/.test(keyCode) || !/^[A-Za-z0-9:._-]{8,256}$/.test(fingerprint)) return response.status(400).json({ valid: false, reason: "invalid_request" }); const result = await rpc("validate_access_key", { p_product: product, p_key_code: keyCode, p_device_fingerprint: fingerprint, p_device_label: label }); response.json(Array.isArray(result) ? result[0] : result); } catch (error) { next(error); } });
app.use((error, _request, response, _next) => response.status(400).json({ error: error.message || "Error interno." }));
const port = Number(process.env.PORT || 10000);
app.listen(port, () => console.log(`UNKNOWN TEAM admin running on port ${port}`));
