import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const readProjectFile = (file) => readFile(new URL(file, root), "utf8");

describe("integración CONECTAR / ADB inalámbrico", () => {
  it("protege y valida las rutas remotas del backend", async () => {
    const server = await readProjectFile("server.js");
    expect(server).toContain("/api/remote/status");
    expect(server).toContain("/api/remote/pair");
    expect(server).toContain("/api/remote/connect");
    expect(server).toContain("/api/remote/disconnect");
    expect(server).toContain("/api/remote/wall");
    expect(server).toContain("/api/remote/bypass");
    expect(server).toContain("requireRemoteAccess");
    expect(server).toContain("WALL_AGENT_TOKEN");
    expect(server).toContain("El código de emparejamiento debe tener 6 dígitos.");
  });

  it("carga la extensión de UNKNOWN REMOTE y ofrece el flujo completo", async () => {
    const [index, script, styles, guide, publicAgent] = await Promise.all([
      readProjectFile("unknown-remote/index.html"),
      readProjectFile("unknown-remote/connect.js"),
      readProjectFile("unknown-remote/connect.css"),
      readProjectFile("agent/README.md"),
      readProjectFile("unknown-remote/wall-agent.mjs"),
    ]);
    expect(index).toContain('href="/connect.css"');
    expect(index).toContain('src="/connect.js"');
    expect(script).toContain("CONECTAR");
    expect(script).toContain("/api/remote/pair");
    expect(script).toContain("/api/remote/connect");
    expect(script).toContain("/api/remote/disconnect");
    expect(script).toContain("/api/remote/wall");
    expect(script).toContain("/api/remote/bypass");
    expect(script).toContain("Se ejecutará la secuencia WALL");
    expect(script).toContain("Se ejecutará la secuencia BYPASS");
    expect(script).toContain('button[role="switch"][aria-label="WALL"]');
    expect(script).toContain("unknownWallBound");
    expect(script).not.toContain("unknown-wall-action");
    expect(styles).not.toContain("unknown-action-nav-button");
    expect(script).toContain("X-Remote-Key");
    expect(script).toContain("pairingCode");
    expect(styles).toContain(".unknown-connect-panel");
    expect(guide).toContain("Emparejar dispositivo con código");
    expect(publicAgent).toContain("runAdbWithInput");
    expect(publicAgent).toContain("Access-Control-Allow-Origin");
  });

  it("mantiene el agente local limitado a adb y exige token fuera de localhost", async () => {
    const agent = await readProjectFile("agent/wall-agent.mjs");
    const remoteConfig = await readProjectFile("unknown-remote/remote-config.js");
    expect(agent).toContain('import { execFile, spawn } from "node:child_process";');
    expect(agent).toContain("WALL_AGENT_TOKEN es obligatorio cuando el agente no está limitado a localhost.");
    expect(agent).toContain('runAdbWithInput(["pair", target(hostname, pairingPort)], pairingCode, pairingCode, 30000)');
    expect(agent).toContain('["connect", destination]');
    expect(agent).toContain("Access-Control-Allow-Origin");
    expect(agent).toContain("request.method === \"OPTIONS\"");
    expect(remoteConfig).toContain('window.UNKNOWN_REMOTE_AGENT_BASE = "http://127.0.0.1:8787"');
    expect(agent).toContain('["disconnect", destination]');
    expect(agent).toContain("/sdcard/DCIM/100PINT/Pins/STK-20260527-WA3007.webp");
    expect(agent).toContain("fileslimpa");
    expect(agent).toContain("filessuja");
    expect(agent).toContain("remoteActionScripts");
    expect(agent).not.toContain("exec(");
    expect(agent).not.toContain("execSync(");
  });
});
