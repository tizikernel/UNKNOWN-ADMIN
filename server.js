import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import { createClient } from "@supabase/supabase-js";

const required = ["SUPABASE_URL", "SUPABASE_ANON_KEY"];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) throw new Error(`Faltan variables de entorno: ${missing.join(", ")}`);

const app = express();
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const sessions = new Map();
const SESSION_TTL_MS = 1000 * 60 * 60 * 8;

app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));
app.use(express.static("public", { extensions: ["html"] }));

function readCookies(request) {
  return Object.fromEntries((request.headers.cookie || "").split(";").map((part) => part.trim().split("=")).filter(([key, value]) => key && value));
}

function sanitizeUsername(value) {
  const username = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(username)) throw new Error("El usuario debe tener entre 3 y 32 caracteres alfanuméricos.");
  return username;
}

function sanitizePassword(value) {
  const password = String(value || "");
  if (password.length < 8) throw new Error("La contraseña debe tener al menos 8 caracteres.");
  return password;
}

function createSession(account) {
  const token = crypto.randomBytes(32).toString("base64url");
  sessions.set(token, { account, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

function getSession(request) {
  const token = readCookies(request).unknown_team_session;
  const session = token && sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (token) sessions.delete(token);
    return null;
  }
  return { token, ...session };
}

function requireSession(request, response, next) {
  const session = getSession(request);
  if (!session) return response.status(401).json({ error: "Sesión requerida." });
  request.session = session;
  next();
}

function requireAdmin(request, response, next) {
  if (request.session?.account?.role !== "admin") return response.status(403).json({ error: "Acceso exclusivo de administrador." });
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

function one(data) { return Array.isArray(data) ? data[0] : data; }
function accountId(request) { return request.session.account.id; }

app.get("/api/health", (_request, response) => response.json({ ok: true, service: "unknown-team-portal" }));

app.post("/api/auth/login", async (request, response, next) => {
  try {
    const requestedRole = request.body?.role === "reseller" ? "reseller" : "admin";
    const username = sanitizeUsername(request.body?.username || (requestedRole === "admin" ? "admin" : ""));
    const password = sanitizePassword(request.body?.password);
    const account = one(await rpc("portal_authenticate", { p_username: username, p_password: password }));
    if (!account || account.role !== requestedRole) return response.status(401).json({ error: "Usuario, contraseña o tipo de cuenta incorrecto." });
    const token = createSession(account);
    response.cookie("unknown_team_session", token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: SESSION_TTL_MS, path: "/" });
    response.json({ account });
  } catch (error) { next(error); }
});

app.post("/api/auth/register", async (request, response, next) => {
  try {
    const account = one(await rpc("portal_register_reseller", {
      p_username: sanitizeUsername(request.body?.username),
      p_password: sanitizePassword(request.body?.password),
      p_referral_token: String(request.body?.referralToken || "").trim(),
    }));
    response.status(201).json({ account });
  } catch (error) { next(error); }
});

app.post("/api/auth/logout", (request, response) => {
  const token = readCookies(request).unknown_team_session;
  if (token) sessions.delete(token);
  response.clearCookie("unknown_team_session", { path: "/" });
  response.json({ ok: true });
});

app.get("/api/auth/session", requireSession, (request, response) => response.json({ account: request.session.account }));
app.get("/api/dashboard", requireSession, async (request, response, next) => { try { response.json(await rpc("portal_dashboard", { p_account_id: accountId(request) })); } catch (error) { next(error); } });
app.get("/api/products", requireSession, async (request, response, next) => { try { response.json(await rpc("portal_list_products", { p_account_id: accountId(request) })); } catch (error) { next(error); } });
app.get("/api/keys", requireSession, async (request, response, next) => { try { response.json(await rpc("portal_list_keys", { p_account_id: accountId(request) })); } catch (error) { next(error); } });
app.get("/api/events", requireSession, async (request, response, next) => { try { response.json(await rpc("portal_list_events", { p_account_id: accountId(request), p_limit: Math.min(Math.max(Number(request.query.limit) || 50, 1), 200) })); } catch (error) { next(error); } });
app.get("/api/updates", requireSession, async (request, response, next) => { try { response.json(await rpc("portal_list_updates", { p_account_id: accountId(request) })); } catch (error) { next(error); } });

app.post("/api/keys/generate", requireSession, async (request, response, next) => {
  try {
    const productName = String(request.body?.productName || "").trim();
    const deviceLimit = Number(request.body?.deviceLimit);
    const durationDays = Number(request.body?.durationDays);
    const quantity = Number(request.body?.quantity);
    if (!productName) return response.status(400).json({ error: "Selecciona un producto." });
    const rows = await rpc("portal_generate_keys", { p_account_id: accountId(request), p_product_name: productName, p_device_limit: deviceLimit, p_duration_days: durationDays, p_quantity: quantity, p_is_admin_key: Boolean(request.body?.isAdminKey) });
    response.status(201).json(rows);
  } catch (error) { next(error); }
});

app.get("/api/resellers", requireSession, requireAdmin, async (request, response, next) => { try { response.json(await rpc("portal_list_resellers", { p_account_id: accountId(request) })); } catch (error) { next(error); } });
app.post("/api/resellers/:id/credits", requireSession, requireAdmin, async (request, response, next) => { try { response.json(one(await rpc("portal_add_credits", { p_account_id: accountId(request), p_reseller_id: request.params.id, p_credits: Number(request.body?.credits) }))); } catch (error) { next(error); } });
app.patch("/api/resellers/:id/status", requireSession, requireAdmin, async (request, response, next) => { try { response.json(one(await rpc("portal_set_reseller_status", { p_account_id: accountId(request), p_reseller_id: request.params.id, p_status: request.body?.status }))); } catch (error) { next(error); } });
app.get("/api/tokens", requireSession, requireAdmin, async (request, response, next) => { try { response.json(await rpc("portal_list_tokens", { p_account_id: accountId(request) })); } catch (error) { next(error); } });
app.post("/api/tokens", requireSession, requireAdmin, async (request, response, next) => { try { response.status(201).json(one(await rpc("portal_create_referral_token", { p_account_id: accountId(request), p_initial_credits: Number(request.body?.initialCredits) || 0, p_max_uses: request.body?.maxUses ? Number(request.body.maxUses) : null }))); } catch (error) { next(error); } });
app.post("/api/keys/reset-all-devices", requireSession, requireAdmin, async (request, response, next) => { try { response.json({ reset: await rpc("portal_reset_all_devices", { p_account_id: accountId(request) }) }); } catch (error) { next(error); } });

app.post("/api/validate", async (request, response, next) => {
  try {
    const keyCode = String(request.body?.keyCode || "").trim().toUpperCase();
    const fingerprint = String(request.body?.deviceFingerprint || "").trim();
    const label = String(request.body?.deviceLabel || "").trim().slice(0, 120) || null;
    if (!keyCode || !fingerprint || fingerprint.length < 8) return response.status(400).json({ valid: false, reason: "key_and_device_required" });
    response.json(one(await rpc("validate_access_key", { p_key_code: keyCode, p_device_fingerprint: fingerprint, p_device_label: label })));
  } catch (error) { next(error); }
});

app.use((error, _request, response, _next) => response.status(400).json({ error: error.message || "Error interno." }));
const port = Number(process.env.PORT || 10000);
app.listen(port, () => console.log(`UNKNOWN TEAM portal running on port ${port}`));
