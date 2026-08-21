#!/usr/bin/env node
import http from "node:http";
import { execFile } from "node:child_process";

const host = process.env.WALL_AGENT_HOST || "127.0.0.1";
const port = Number(process.env.WALL_AGENT_PORT || 8787);
const adbPath = process.env.ADB_PATH || "adb";
const token = String(process.env.WALL_AGENT_TOKEN || "").trim();
const isLoopback = ["127.0.0.1", "::1", "localhost"].includes(host);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("WALL_AGENT_PORT inválido.");
if (!token && !isLoopback) throw new Error("WALL_AGENT_TOKEN es obligatorio cuando el agente no está limitado a localhost.");

const allowedWallCommands = new Set(["devices", "check-status", "send", "check-ffrtc", "burla-ffrtc"]);
let lastTarget = "";
let lastAction = "";
let lastResult = "";
let lastUpdatedAt = null;

function json(response, status, payload) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(payload));
}

function authorized(request) {
  if (!token) return isLoopback;
  return request.headers.authorization === `Bearer ${token}`;
}

function validateHost(value) {
  const candidate = String(value || "").trim();
  if (!candidate || candidate.length > 120 || !/^[a-z0-9._:-]+$/i.test(candidate)) throw new Error("Host remoto inválido.");
  return candidate;
}

function validatePort(value, label) {
  const candidate = Number(value);
  if (!Number.isInteger(candidate) || candidate < 1 || candidate > 65535) throw new Error(`${label} inválido.`);
  return candidate;
}

function validatePairingCode(value) {
  const candidate = String(value || "").trim();
  if (!/^\d{6}$/.test(candidate)) throw new Error("El código de emparejamiento debe tener 6 dígitos.");
  return candidate;
}

function cleanOutput(value, secret = "") {
  let output = String(value || "").replaceAll(secret, "[oculto]").trim();
  if (output.length > 4000) output = `${output.slice(0, 4000)}\n[salida recortada]`;
  return output || "ADB no devolvió texto.";
}

function runAdb(args, secret = "") {
  return new Promise((resolve, reject) => {
    execFile(adbPath, args, { timeout: 15000, maxBuffer: 256 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      const result = { code: error?.code ?? 0, stdout: cleanOutput(stdout, secret), stderr: cleanOutput(stderr, secret) };
      lastResult = [result.stdout, result.stderr].filter(Boolean).join("\n");
      lastUpdatedAt = new Date().toISOString();
      if (error) {
        const detail = result.stderr !== "ADB no devolvió texto." ? result.stderr : result.stdout;
        reject(new Error(detail || "ADB no pudo completar la operación."));
        return;
      }
      resolve(result);
    });
  });
}

function target(hostname, servicePort) {
  return `${hostname}:${servicePort}`;
}

function parseDevices(output) {
  return String(output || "").split(/\r?\n/).slice(1).filter(Boolean).map((line) => {
    const [serial, state, ...details] = line.trim().split(/\s+/);
    return { serial, state, details: details.join(" ") };
  });
}

async function readBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 16 * 1024) throw new Error("La solicitud es demasiado grande.");
  }
  if (!body) return {};
  try { return JSON.parse(body); } catch { throw new Error("JSON inválido."); }
}

async function statusPayload() {
  const result = await runAdb(["devices", "-l"]);
  const devices = parseDevices(`${result.stdout}\n${result.stderr}`);
  const connected = lastTarget ? devices.some((device) => device.serial === lastTarget && device.state === "device") : devices.some((device) => device.state === "device");
  return { ok: true, connected, target: lastTarget || null, lastAction: lastAction || null, lastUpdatedAt, devices, output: result.stdout };
}

async function handle(request, response) {
  if (!authorized(request)) return json(response, 401, { ok: false, error: "Token del agente inválido o ausente." });
  const url = new URL(request.url, `http://${host}:${port}`);
  try {
    if (request.method === "GET" && url.pathname === "/health") return json(response, 200, { ok: true, service: "wall-agent", adb: adbPath, host });
    if (request.method === "GET" && url.pathname === "/remote/status") return json(response, 200, await statusPayload());

    if (request.method === "POST") {
      const body = await readBody(request);
      if (url.pathname === "/remote/pair") {
        const hostname = validateHost(body.host);
        const pairingPort = validatePort(body.pairingPort, "Puerto de emparejamiento");
        const pairingCode = validatePairingCode(body.pairingCode);
        const result = await runAdb(["pair", target(hostname, pairingPort), pairingCode], pairingCode);
        lastAction = "pair";
        return json(response, 200, { ok: true, paired: true, target: target(hostname, pairingPort), output: result.stdout });
      }
      if (url.pathname === "/remote/connect") {
        const hostname = validateHost(body.host);
        const connectPort = validatePort(body.connectPort, "Puerto de conexión");
        const destination = target(hostname, connectPort);
        const result = await runAdb(["connect", destination]);
        lastTarget = destination;
        lastAction = "connect";
        return json(response, 200, { ok: true, connected: true, target: destination, output: result.stdout });
      }
      if (url.pathname === "/remote/disconnect") {
        const hostname = validateHost(body.host);
        const connectPort = validatePort(body.connectPort, "Puerto de conexión");
        const destination = target(hostname, connectPort);
        const result = await runAdb(["disconnect", destination]);
        if (lastTarget === destination) lastTarget = "";
        lastAction = "disconnect";
        return json(response, 200, { ok: true, connected: false, target: destination, output: result.stdout });
      }
      if (url.pathname === "/wall/command") {
        const command = String(body.command || "");
        if (!allowedWallCommands.has(command)) return json(response, 400, { ok: false, error: "Comando WALL no permitido." });
        if (command === "devices" || command === "check-status") return json(response, 200, await statusPayload());
        return json(response, 501, { ok: false, error: `El agente local aún no implementa ${command}; usa CONECTAR para ADB inalámbrico.` });
      }
    }
    return json(response, 404, { ok: false, error: "Ruta no encontrada." });
  } catch (error) {
    return json(response, 400, { ok: false, error: error.message || "Error del agente ADB." });
  }
}

const server = http.createServer((request, response) => {
  handle(request, response).catch((error) => json(response, 500, { ok: false, error: error.message || "Error interno del agente." }));
});
server.listen(port, host, () => console.log(`WALL agent escuchando en ${host}:${port}`));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
process.on("SIGINT", () => server.close(() => process.exit(0)));
