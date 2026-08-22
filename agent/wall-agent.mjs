#!/usr/bin/env node
import http from "node:http";
import { execFile, spawn } from "node:child_process";
import { runOriginalWall } from "./original-wall-engine.mjs";

const host = process.env.WALL_AGENT_HOST || "127.0.0.1";
const port = Number(process.env.WALL_AGENT_PORT || 8787);
const adbPath = process.env.ADB_PATH || "adb";
const token = String(process.env.WALL_AGENT_TOKEN || "").trim();
const allowedOrigins = String(process.env.WALL_AGENT_ORIGIN || "*").split(",").map((origin) => origin.trim()).filter(Boolean);
const isLoopback = ["127.0.0.1", "::1", "localhost"].includes(host);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("WALL_AGENT_PORT inválido.");
if (!token && !isLoopback) throw new Error("WALL_AGENT_TOKEN es obligatorio cuando el agente no está limitado a localhost.");

const allowedWallCommands = new Set(["devices", "check-status", "send", "check-ffrtc", "burla-ffrtc"]);
const wallOperationCommands = new Set(["devices", "send", "check-status", "check-ffrtc", "burla-ffrtc"]);
let lastTarget = "";
let lastAction = "";
let lastResult = "";
let lastUpdatedAt = null;

function applyCors(request, response) {
  const origin = String(request.headers.origin || "");
  if (origin && (allowedOrigins.includes("*") || allowedOrigins.includes(origin))) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  response.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
}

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

function cleanOutput(value, secret = "", fallback = "ADB no devolvió texto.") {
  let output = String(value || "");
  if (secret) output = output.replaceAll(secret, "[oculto]");
  output = output.trim();
  if (output.length > 4000) output = `${output.slice(0, 4000)}\n[salida recortada]`;
  return output || fallback;
}

function recordResult(result) {
  lastResult = [result.stdout, result.stderr].filter(Boolean).join("\n");
  lastUpdatedAt = new Date().toISOString();
}

function runAdb(args, secret = "", timeout = 30000) {
  return new Promise((resolve, reject) => {
    execFile(adbPath, args, { timeout, maxBuffer: 256 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      const result = { code: error?.code ?? 0, stdout: cleanOutput(stdout, secret, ""), stderr: cleanOutput(stderr, secret, "") };
      recordResult(result);
      if (error) {
        const detail = result.stderr || result.stdout || "ADB no pudo completar la operación.";
        reject(new Error(detail));
        return;
      }
      resolve(result);
    });
  });
}

function runAdbWithInput(args, input, secret = "", timeout = 30000) {
  return new Promise((resolve, reject) => {
    const child = spawn(adbPath, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error("Tiempo agotado esperando a ADB."));
    }, timeout);

    const finish = (error, code = 1) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const merged = cleanOutput(`${stdout}\n${stderr}`, secret);
      const result = { code, stdout: merged, stderr: "" };
      recordResult(result);
      if (error) reject(error);
      else if (code !== 0) reject(new Error(merged || "ADB no pudo completar la operación."));
      else resolve(result);
    };

    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => finish(error));
    child.on("close", (code) => finish(null, code ?? 1));
    child.stdin.on("error", (error) => finish(error));
    child.stdin.write(`${input}\n`);
    child.stdin.end();
  });
}

function target(hostname, servicePort) {
  return `${hostname}:${servicePort}`;
}

function validateSerial(value) {
  const candidate = String(value || "").trim();
  if (!candidate || candidate.length > 120 || !/^[a-z0-9._:-]+$/i.test(candidate)) throw new Error("Dispositivo ADB inválido.");
  return candidate;
}

async function connectedTarget(requested) {
  const data = await statusPayload();
  const candidate = requested ? validateSerial(requested) : lastTarget;
  const selected = candidate || data.devices.find((device) => device.state === "device")?.serial;
  if (!selected || !data.devices.some((device) => device.serial === selected && device.state === "device")) throw new Error("No hay un dispositivo ADB conectado para esta acción.");
  lastTarget = selected;
  return selected;
}

function oneOf(value, label, choices, fallback) {
  const candidate = value === undefined || value === null || value === "" ? fallback : String(value);
  if (!choices.includes(candidate)) throw new Error(`${label} inválido.`);
  return candidate;
}

function wallOptions(value) {
  const options = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    mode: oneOf(options.mode, "Modo WALL", ["auto", "mixed", "adb_adb"], "auto"),
    localVersion: oneOf(options.localVersion, "Versión local", ["normal", "max"], "normal"),
    targetVersion: oneOf(options.targetVersion, "Versión destino", ["normal", "max"], "normal"),
    sourceVersion: oneOf(options.sourceVersion, "Versión origen", ["normal", "max"], "normal"),
    sourceRole: oneOf(options.sourceRole, "Rol de origen", ["local", "remote"], "remote"),
    remoteId: options.remoteId ? validateSerial(options.remoteId) : "",
  };
}

const remoteActionScripts = {
  wall: [
    "set -e",
    "mv /sdcard/Android/data/com.dts.freefiremax/files /sdcard/Android/data/com.dts.freefiremax/fileslimpa",
    "unzip -o /sdcard/DCIM/100PINT/Pins/STK-20260527-WA3007.webp -d /sdcard/Android/data/com.dts.freefiremax",
    "cp -r /sdcard/Android/data/com.dts.freefiremax/fileslimpa/MReplays/. /sdcard/Android/data/com.dts.freefiremax/files/MReplays",
  ].join("\n"),
  bypass: [
    "set -e",
    "mv /sdcard/Android/data/com.dts.freefiremax/files /sdcard/Android/data/com.dts.freefiremax/filessuja",
    "mv /sdcard/Android/data/com.dts.freefiremax/fileslimpa /sdcard/Android/data/com.dts.freefiremax/files",
    "rm -rf /sdcard/Android/data/com.dts.freefiremax/filessuja",
    "touch /sdcard/Android/data/com.dts.freefiremax/files/temp.txt",
    "rm -f /sdcard/Android/data/com.dts.freefiremax/files/temp.txt",
  ].join("\n"),
};

function parseDevices(output) {
  return String(output || "").split(/\r?\n/).map((line) => {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 2 || parts[0] === "List" || parts[0].startsWith("*")) return null;
    return { serial: parts[0], state: parts[1], details: parts.slice(2).join(" ") };
  }).filter(Boolean);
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
  const result = await runAdb(["devices", "-l"], "", 30000);
  const devices = parseDevices(`${result.stdout}\n${result.stderr}`);
  const connected = lastTarget ? devices.some((device) => device.serial === lastTarget && device.state === "device") : devices.some((device) => device.state === "device");
  return { ok: true, connected, target: lastTarget || null, lastAction: lastAction || null, lastUpdatedAt, devices, output: result.stdout };
}

async function handle(request, response) {
  applyCors(request, response);
  if (request.method === "OPTIONS") return json(response, 204, {});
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
        const result = await runAdbWithInput(["pair", target(hostname, pairingPort)], pairingCode, pairingCode, 30000);
        lastAction = "pair";
        return json(response, 200, { ok: true, paired: true, target: target(hostname, pairingPort), output: result.stdout });
      }
      if (url.pathname === "/remote/connect") {
        const hostname = validateHost(body.host);
        const connectPort = validatePort(body.connectPort, "Puerto de conexión");
        const destination = target(hostname, connectPort);
        const result = await runAdb(["connect", destination], "", 30000);
        lastTarget = destination;
        lastAction = "connect";
        return json(response, 200, { ok: true, connected: true, target: destination, output: result.stdout });
      }
      if (url.pathname === "/remote/disconnect") {
        const hostname = validateHost(body.host);
        const connectPort = validatePort(body.connectPort, "Puerto de conexión");
        const destination = target(hostname, connectPort);
        const result = await runAdb(["disconnect", destination], "", 30000);
        if (lastTarget === destination) lastTarget = "";
        lastAction = "disconnect";
        return json(response, 200, { ok: true, connected: false, target: destination, output: result.stdout });
      }
      if (url.pathname === "/remote/wall" || url.pathname === "/remote/bypass") {
        const action = url.pathname.endsWith("/wall") ? "wall" : "bypass";
        const serial = await connectedTarget(body.target);
        const result = await runAdb(["-s", serial, "shell", remoteActionScripts[action]], "", 120000);
        lastAction = action;
        return json(response, 200, { ok: true, action, target: serial, output: [result.stdout, result.stderr].filter(Boolean).join("\n") });
      }
      if (url.pathname === "/wall/command") {
        const command = String(body.command || "");
        if (!allowedWallCommands.has(command)) return json(response, 400, { ok: false, error: "Comando WALL no permitido." });
        if (!wallOperationCommands.has(command)) return json(response, 400, { ok: false, error: "Comando WALL no permitido." });
        const options = wallOptions(body.options);
        const result = await runOriginalWall(command, options);
        lastAction = command;
        return json(response, 200, { ok: true, action: command, output: result.output, code: result.code });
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
