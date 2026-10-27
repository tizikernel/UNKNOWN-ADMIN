import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createClient } from "@supabase/supabase-js";
import { createKeyCode, isStrongPassword, normalizeDuration } from "./lib/key-utils.js";

const isProduction = process.env.NODE_ENV === "production" || process.env.RENDER === "true";
const required = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "ADMIN_PASSWORD"];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) throw new Error(`Faltan variables de entorno: ${missing.join(", ")}`);
if (!isStrongPassword(process.env.ADMIN_PASSWORD)) throw new Error("ADMIN_PASSWORD debe contener al menos 16 caracteres.");
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);

function normalizeOrigin(value, label) {
  const origin = String(value || "").trim().replace(/\/$/, "");
  if (!origin) return "";
  let parsed;
  try { parsed = new URL(origin); } catch { throw new Error(`${label} inválido.`); }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.pathname !== "/" || parsed.search || parsed.hash) throw new Error(`${label} inválido.`);
  return parsed.origin;
}

const frontendOrigin = normalizeOrigin(process.env.FRONTEND_ORIGIN, "FRONTEND_ORIGIN");
const remoteOrigin = normalizeOrigin(process.env.REMOTE_ORIGIN, "REMOTE_ORIGIN");
const remoteAgentUrl = String(process.env.REMOTE_AGENT_URL || "").trim().replace(/\/$/, "");
const remoteAgentToken = String(process.env.REMOTE_AGENT_TOKEN || "").trim();
const remoteAccessProduct = String(process.env.REMOTE_ACCESS_PRODUCT || "REMOTE").trim().toUpperCase();
const allowedOrigins = new Set([frontendOrigin, remoteOrigin].filter(Boolean));
const SESSION_TTL_MS = 1000 * 60 * 60 * 8;
const sessions = new Map();

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", isProduction ? 1 : false);

const cspConnectSources = ["'self'", ...allowedOrigins];
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      connectSrc: cspConnectSources,
    },
  },
  frameguard: { action: "deny" },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: "no-referrer" },
}));

app.use((request, response, next) => {
  const requestId = crypto.randomUUID();
  request.requestId = requestId;
  response.setHeader("X-Request-ID", requestId);
  if (request.path.startsWith("/api/")) response.setHeader("Cache-Control", "no-store");
  next();
});

function sameOrigin(request, origin) {
  if (!origin) return true;
  const protocol = request.get("x-forwarded-proto")?.split(",")[0]?.trim() || request.protocol;
  return origin === `${protocol}://${request.get("host")}` || allowedOrigins.has(origin);
}

app.use((request, response, next) => {
  const origin = request.get("origin");
  if (origin && !sameOrigin(request, origin)) return response.status(403).json({ error: "Origen no permitido." });
  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-CSRF-Token, X-Remote-Key, X-Remote-Device");
    response.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,OPTIONS");
    response.append("Vary", "Origin");
    if (request.method === "OPTIONS") return response.sendStatus(204);
  }
  next();
});

app.use(express.json({ limit: "16kb", strict: true, type: "application/json" }));
app.use(express.static("public", { extensions: ["html"], dotfiles: "deny", index: "index.html", maxAge: isProduction ? "1h" : 0 }));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Demasiados intentos. Intenta de nuevo más tarde." } });
const validationLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Demasiadas validaciones. Intenta de nuevo más tarde." } });
const heartbeatLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Demasiadas señales de juego. Intenta de nuevo más tarde." } });
const writeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Demasiadas operaciones. Intenta de nuevo más tarde." } });

function readCookies(request) {
  const raw = request.headers.cookie || "";
  const cookies = {};
  for (const part of raw.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    try { cookies[key] = decodeURIComponent(value); } catch { /* cookie inválida */ }
  }
  return cookies;
}

function timingSafeMatch(value, expected) {
  const source = Buffer.from(String(value || ""));
  const target = Buffer.from(String(expected || ""));
  return source.length > 0 && source.length === target.length && crypto.timingSafeEqual(source, target);
}

function createSession() {
  const token = crypto.randomBytes(32).toString("base64url");
  const csrfToken = crypto.randomBytes(32).toString("base64url");
  sessions.set(token, { expiresAt: Date.now() + SESSION_TTL_MS, csrfToken });
  return { token, csrfToken };
}

function getSessionToken(request) {
  const authorization = request.get("authorization") || "";
  if (authorization.startsWith("Bearer ")) return authorization.slice(7).trim();
  return readCookies(request).unknown_team_admin || "";
}

function requireTrustedOrigin(request, response, next) {
  const origin = request.get("origin");
  if (origin && !sameOrigin(request, origin)) return response.status(403).json({ error: "Origen no permitido." });
  next();
}

function requireAdmin(request, response, next) {
  const token = getSessionToken(request);
  const session = token && sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (token) sessions.delete(token);
    return response.status(401).json({ error: "Sesión de administrador requerida." });
  }
  request.adminSession = session;
  request.adminToken = token;
  const usesBearer = (request.get("authorization") || "").startsWith("Bearer ");
  if (["POST", "PATCH", "PUT", "DELETE"].includes(request.method) && !usesBearer && !timingSafeMatch(request.get("x-csrf-token"), session.csrfToken)) {
    return response.status(403).json({ error: "Token CSRF requerido." });
  }
  next();
}

function remoteAccessHeaders(request) {
  return {
    keyCode: String(request.get("x-remote-key") || "").trim().toUpperCase(),
    fingerprint: String(request.get("x-remote-device") || "").trim(),
  };
}

async function requireRemoteAccess(request, response, next) {
  const { keyCode, fingerprint } = remoteAccessHeaders(request);
  if (!keyCode || !/^[A-Z0-9-]{12,64}$/.test(keyCode) || !/^[A-Za-z0-9:._-]{8,256}$/.test(fingerprint)) return response.status(401).json({ error: "Key y dispositivo remoto requeridos." });
  try {
    const result = await rpc("validate_access_key", { p_product: remoteAccessProduct, p_key_code: keyCode, p_device_fingerprint: fingerprint, p_device_label: "UNKNOWN REMOTE · CONEXIÓN" });
    const validation = Array.isArray(result) ? result[0] : result;
    if (!validation?.valid) return response.status(403).json({ error: "La key no permite esta conexión remota." });
    request.remoteAccess = validation;
    next();
  } catch (error) { next(error); }
}

async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    console.error(JSON.stringify({ rpc: name, message: error.message }));
    throw new Error("La operación de base de datos no pudo completarse.");
  }
  return data;
}

function adminArgs(args = {}) { return { p_admin_password: process.env.ADMIN_PASSWORD, ...args }; }
function remoteHost(value) { const host = String(value || "").trim(); if (!host || host.length > 120 || !/^[a-z0-9.:-]+$/i.test(host)) throw new Error("Host remoto inválido."); return host; }
function remotePort(value, label) { const port = Number(value); if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${label} inválido.`); return port; }
function remotePairingCode(value) { const code = String(value || "").trim(); if (!/^\d{6}$/.test(code)) throw new Error("El código de emparejamiento debe tener 6 dígitos."); return code; }
function validUuid(value) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || "")); }

async function remoteAgentRequest(path, options = {}) {
  if (!remoteAgentUrl) return { configured: false, connected: false, message: "REMOTE_AGENT_URL no está configurado en Render." };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const result = await fetch(`${remoteAgentUrl}${path}`, { ...options, signal: controller.signal, headers: { "Content-Type": "application/json", ...(remoteAgentToken ? { Authorization: `Bearer ${remoteAgentToken}` } : {}), ...(options.headers || {}) } });
    const data = await result.json().catch(() => ({}));
    if (!result.ok) throw new Error("El agente remoto rechazó la operación.");
    return data;
  } finally { clearTimeout(timeout); }
}

const sessionCookieOptions = {
  httpOnly: true,
  secure: isProduction || Boolean(frontendOrigin),
  sameSite: frontendOrigin ? "none" : "lax",
  maxAge: SESSION_TTL_MS,
  path: "/",
};

app.get("/api/health", (_request, response) => response.json({ ok: true, service: "unknown-team-admin" }));
app.post("/api/auth/login", loginLimiter, requireTrustedOrigin, (request, response) => {
  if (!timingSafeMatch(request.body?.password, process.env.ADMIN_PASSWORD)) return response.status(401).json({ error: "Contraseña incorrecta." });
  const session = createSession();
  response.cookie("unknown_team_admin", session.token, sessionCookieOptions);
  response.json({ ok: true, csrfToken: session.csrfToken, sessionToken: session.token });
});
app.post("/api/auth/logout", requireTrustedOrigin, (request, response) => {
  const token = getSessionToken(request);
  if (token) sessions.delete(token);
  response.clearCookie("unknown_team_admin", sessionCookieOptions);
  response.json({ ok: true });
});
app.get("/api/dashboard", requireAdmin, async (_request, response, next) => { try { response.json(await rpc("admin_dashboard", adminArgs())); } catch (error) { next(error); } });
app.get("/api/keys", requireAdmin, async (_request, response, next) => { try { response.json(await rpc("admin_list_keys", adminArgs())); } catch (error) { next(error); } });
app.get("/api/playing", requireAdmin, async (_request, response, next) => { try { const rows = await rpc("admin_list_playing", adminArgs()); response.json(Array.isArray(rows) ? rows : []); } catch (error) { next(error); } });
app.get("/api/events", requireAdmin, async (request, response, next) => { try { const limit = Math.min(Math.max(Number(request.query.limit) || 100, 1), 250); response.json(await rpc("admin_recent_events", adminArgs({ p_limit: limit }))); } catch (error) { next(error); } });
app.get("/api/client/cs2/policy", async (request, response, next) => { try { const versionCode = Number(request.query.versionCode); if (!Number.isSafeInteger(versionCode) || versionCode < 0) return response.status(400).json({ error: "versionCode inválido." }); const result = await rpc("get_cs2_update_policy", { p_version_code: versionCode }); response.json(Array.isArray(result) ? result[0] : result); } catch (error) { next(error); } });
app.get("/api/versions", requireAdmin, async (_request, response, next) => { try { response.json(await rpc("admin_list_app_versions", adminArgs())); } catch (error) { next(error); } });
app.post("/api/versions", writeLimiter, requireAdmin, async (request, response, next) => { try { const body = request.body || {}; const version = String(body.version || "").trim(); const versionCode = Number(body.versionCode); const minimumSupportedCode = Number(body.minimumSupportedCode ?? 0); if (!/^\d+\.\d+\.\d+$/.test(version) || !Number.isSafeInteger(versionCode) || versionCode < 0 || !Number.isSafeInteger(minimumSupportedCode) || minimumSupportedCode < 0) return response.status(400).json({ error: "Versión o código inválido." }); const result = await rpc("admin_upsert_app_version", adminArgs({ p_version: version, p_version_code: versionCode, p_enabled: body.enabled !== false, p_minimum_supported_code: minimumSupportedCode, p_download_url: String(body.downloadUrl || "").slice(0, 2048), p_updater_url: String(body.updaterUrl || "").slice(0, 2048), p_sha256: String(body.sha256 || ""), p_updater_sha256: String(body.updaterSha256 || ""), p_notes: String(body.notes || "").slice(0, 1000) })); response.status(201).json(result); } catch (error) { next(error); } });
app.patch("/api/versions/:id", writeLimiter, requireAdmin, async (request, response, next) => { try { if (!validUuid(request.params.id)) return response.status(400).json({ error: "Identificador inválido." }); const enabled = request.body?.enabled; if (typeof enabled !== "boolean") return response.status(400).json({ error: "enabled debe ser booleano." }); response.json(await rpc("admin_set_app_version_enabled", adminArgs({ p_id: request.params.id, p_enabled: enabled }))); } catch (error) { next(error); } });
app.get("/api/remote/status", requireRemoteAccess, async (_request, response, next) => { try { response.json(await remoteAgentRequest("/remote/status")); } catch (error) { next(error); } });
app.post("/api/remote/pair", writeLimiter, requireRemoteAccess, async (request, response, next) => { try { const host = remoteHost(request.body?.host); const pairingPort = remotePort(request.body?.pairingPort, "Puerto de emparejamiento"); const pairingCode = remotePairingCode(request.body?.pairingCode); response.json(await remoteAgentRequest("/remote/pair", { method: "POST", body: JSON.stringify({ host, pairingPort, pairingCode }) })); } catch (error) { next(error); } });
app.post("/api/remote/connect", writeLimiter, requireRemoteAccess, async (request, response, next) => { try { const host = remoteHost(request.body?.host); const connectPort = remotePort(request.body?.connectPort, "Puerto de conexión"); response.json(await remoteAgentRequest("/remote/connect", { method: "POST", body: JSON.stringify({ host, connectPort }) })); } catch (error) { next(error); } });
app.post("/api/remote/disconnect", writeLimiter, requireRemoteAccess, async (request, response, next) => { try { const host = remoteHost(request.body?.host); const connectPort = remotePort(request.body?.connectPort, "Puerto de conexión"); response.json(await remoteAgentRequest("/remote/disconnect", { method: "POST", body: JSON.stringify({ host, connectPort }) })); } catch (error) { next(error); } });
app.post("/api/keys", writeLimiter, requireAdmin, async (request, response, next) => {
  try {
    const body = request.body || {};
    const product = String(body.product || "REMOTE").trim().toUpperCase();
    const prefixMap = { CS2: "CS2", ROBLOX: "ROBLOX", FORNITE: "FORNITE", REMOTE: "UNKNOWN", PROXY: "PROXY" };
    if (!prefixMap[product]) return response.status(400).json({ error: "Producto no permitido." });

    const quantity = body.quantity === undefined ? 1 : Number(body.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      return response.status(400).json({ error: "La cantidad debe ser un entero entre 1 y 50." });
    }

    const prefix = String(body.prefix || prefixMap[product]);
    const keyCodes = Array.from({ length: quantity }, () => createKeyCode(prefix));
    const result = await rpc("admin_create_keys", adminArgs({
      p_product: product,
      p_key_codes: keyCodes,
      p_duration_days: normalizeDuration(body.durationDays),
    }));
    const keys = Array.isArray(result) ? result : [];
    if (keys.length !== quantity) throw new Error("La base de datos devolvió una cantidad inesperada de keys.");
    response.status(201).json(quantity === 1 ? keys[0] : { keys });
  } catch (error) { next(error); }
});
app.patch("/api/keys/:id", writeLimiter, requireAdmin, async (request, response, next) => { try { if (!validUuid(request.params.id)) return response.status(400).json({ error: "Identificador inválido." }); const body = request.body || {}; const extraDays = body.extraDays === undefined || body.extraDays === "" ? 0 : Number(body.extraDays); if (!Number.isInteger(extraDays) || extraDays < 0 || extraDays > 3650) return response.status(400).json({ error: "Los días adicionales deben ser un entero entre 0 y 3650." }); const status = ["active", "suspended", "revoked"].includes(body.status) ? body.status : null; response.json(await rpc("admin_update_key", adminArgs({ p_key_id: request.params.id, p_status: status, p_expires_at: body.expiresAt ? new Date(body.expiresAt).toISOString() : null, p_extra_days: extraDays }))); } catch (error) { next(error); } });
app.post("/api/keys/:id/reset-device", writeLimiter, requireAdmin, async (request, response, next) => { try { if (!validUuid(request.params.id)) return response.status(400).json({ error: "Identificador inválido." }); response.json(await rpc("admin_reset_device", adminArgs({ p_key_id: request.params.id }))); } catch (error) { next(error); } });
app.post("/api/validate", validationLimiter, async (request, response, next) => { try { const product = String(request.body?.product || "ROBLOX").trim().toUpperCase(); const keyCode = String(request.body?.keyCode || "").trim().toUpperCase(); const fingerprint = String(request.body?.deviceFingerprint || "").trim(); const label = String(request.body?.deviceLabel || "").trim().slice(0, 120) || null; if (!["CS2", "ROBLOX", "FORNITE", "REMOTE", "PROXY"].includes(product)) return response.status(400).json({ valid: false, reason: "unsupported_product" }); if (!/^[A-Z0-9-]{12,64}$/.test(keyCode) || !/^[A-Za-z0-9:._-]{8,256}$/.test(fingerprint)) return response.status(400).json({ valid: false, reason: "invalid_request" }); const result = await rpc("validate_access_key", { p_product: product, p_key_code: keyCode, p_device_fingerprint: fingerprint, p_device_label: label }); response.json(Array.isArray(result) ? result[0] : result); } catch (error) { next(error); } });


function compatToken(keyCode, kind = "access") {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "none", typ: "JWT" });
  const payload = encode({ sub: "proxy", kind, key: keyCode, exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365 });
  return `${header}.${payload}.compat`;
}

function compatTokenPayload(token) {
  try {
    const [, payload] = String(token || "").split(".");
    return payload ? JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) : null;
  } catch { return null; }
}

function compatFingerprint(value) {
  const input = value && typeof value === "object" ? value : {};
  const androidId = String(input.android_id || input.ssaid || "").trim();
  if (androidId && androidId.toLowerCase() !== "unknown") {
    return crypto.createHash("sha256").update(`PROXY:${androidId.toLowerCase()}`).digest("hex");
  }
  return String(input.device_pubkey || JSON.stringify(input) || "proxy-device").slice(0, 256);
}

function compatError(validation) {
  const reason = validation?.reason || "not_found";
  const status = reason === "device_mismatch" || reason === "device_already_bound" ? 403 : reason === "expired" || reason === "revoked" || reason === "suspended" ? 401 : 403;
  const detail = {
    not_found: "La key PROXY no existe.",
    device_mismatch: "La key PROXY ya está vinculada a otro dispositivo.",
    device_already_bound: "La key PROXY ya está vinculada a otro dispositivo.",
    expired: "La key PROXY está vencida.",
    revoked: "La key PROXY fue revocada.",
    suspended: "La key PROXY está suspendida.",
  }[reason] || "La key PROXY no es válida.";
  return { status, body: { detail } };
}

app.post("/auth/challenge", validationLimiter, (request, response) => {
  // The PROXY client decodes this challenge as hexadecimal before signing it.
  response.json({ nonce: crypto.randomBytes(24).toString("hex") });
});

app.post("/auth/activate", validationLimiter, async (request, response, next) => {
  try {
    const body = request.body || {};
    const keyCode = String(body.license_key || "").trim().toUpperCase();
    if (!/^[A-Z0-9-]{12,64}$/.test(keyCode)) return response.status(401).json({ detail: "La key PROXY no es válida." });
    const fingerprint = compatFingerprint(body.fingerprint_inputs);
    const result = await rpc("validate_access_key", { p_product: "PROXY", p_key_code: keyCode, p_device_fingerprint: fingerprint, p_device_label: "PROXY · ANDROID" });
    const validation = Array.isArray(result) ? result[0] : result;
    if (!validation?.valid) { const error = compatError(validation); return response.status(error.status).json(error.body); }
    const accessToken = compatToken(keyCode, "access");
    const refreshToken = compatToken(keyCode, "refresh");
    response.json({ access_token: accessToken, refresh_token: refreshToken, lease: String(validation.expires_at || ""), tier: "proxy", config_version: 1 });
  } catch (error) { next(error); }
});

app.post("/auth/refresh", validationLimiter, async (request, response, next) => {
  try {
    const body = request.body || {};
    const token = compatTokenPayload(body.refresh_token);
    const keyCode = String(token?.key || "").trim().toUpperCase();
    if (!keyCode) return response.status(401).json({ detail: "La sesión de key expiró." });
    const fingerprint = compatFingerprint(body.fingerprint_inputs);
    const result = await rpc("validate_access_key", { p_product: "PROXY", p_key_code: keyCode, p_device_fingerprint: fingerprint, p_device_label: "PROXY · ANDROID" });
    const validation = Array.isArray(result) ? result[0] : result;
    if (!validation?.valid) { const error = compatError(validation); return response.status(error.status).json(error.body); }
    response.json({ access_token: compatToken(keyCode, "access"), refresh_token: compatToken(keyCode, "refresh"), lease: String(validation.expires_at || ""), tier: "proxy", config_version: 1 });
  } catch (error) { next(error); }
});

const GAME_PACKAGES = new Set(["com.dts.freefireth", "com.dts.freefiremax"]);
app.post("/auth/heartbeat", heartbeatLimiter, async (request, response, next) => {
  try {
    const body = request.body || {};
    const keyCode = String(body.license_key || "").trim().toUpperCase();
    const gamePackage = body.game_package;
    const inputs = body.fingerprint_inputs;
    if (body.product !== "PROXY" || !/^[A-Z0-9-]{12,64}$/.test(keyCode) || !GAME_PACKAGES.has(gamePackage)) {
      return response.status(400).json({ ok: false, detail: "La señal de juego no es válida." });
    }
    if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) {
      return response.status(400).json({ ok: false, detail: "La identidad del dispositivo no es válida." });
    }
    const ssaid = typeof inputs.ssaid === "string" ? inputs.ssaid.trim() : "";
    const devicePubkey = typeof inputs.device_pubkey === "string" ? inputs.device_pubkey.trim() : "";
    if ((ssaid && ssaid.length > 256) || (devicePubkey && devicePubkey.length > 4096) || (!ssaid && !devicePubkey)) {
      return response.status(400).json({ ok: false, detail: "La identidad del dispositivo no es válida." });
    }

    const normalizedFingerprint = compatFingerprint({ ssaid, device_pubkey: devicePubkey });
    const fingerprintHash = crypto.createHash("sha256").update(normalizedFingerprint, "utf8").digest("hex");
    const recorded = await rpc("record_game_heartbeat", {
      p_product: "PROXY",
      p_key_code: keyCode,
      p_fingerprint_hash: fingerprintHash,
      p_game_package: gamePackage,
    });
    if (recorded !== true) return response.status(403).json({ ok: false, detail: "La key no permite registrar esta sesión de juego." });
    response.json({ ok: true });
  } catch (error) { next(error); }
});

app.use((error, request, response, _next) => {
  console.error(JSON.stringify({ requestId: request.requestId, message: error?.message || "unknown_error" }));
  response.status(error?.statusCode && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500).json({ error: "No se pudo completar la solicitud.", requestId: request.requestId });
});

const cleanupTimer = setInterval(() => { const now = Date.now(); for (const [token, session] of sessions) if (session.expiresAt < now) sessions.delete(token); }, 15 * 60 * 1000);
cleanupTimer.unref();
const port = Number(process.env.PORT || 10000);
app.listen(port, () => console.log(`UNKNOWN TEAM admin running on port ${port}`));
