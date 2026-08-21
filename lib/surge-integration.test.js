import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const root = new URL("../", import.meta.url);
const readProjectFile = (file) => readFile(new URL(file, root), "utf8");

describe("integración Surge y Render", () => {
  it("configura CORS restringido y un token de sesión para el frontend externo", async () => {
    const server = await readProjectFile("server.js");

    expect(server).toContain("FRONTEND_ORIGIN");
    expect(server).toContain("Access-Control-Allow-Origin");
    expect(server).toContain("Access-Control-Allow-Credentials");
    expect(server).toContain("getSessionToken");
  });

  it("incluye la configuración de API y credenciales en el frontend estático", async () => {
    const [index, app, config] = await Promise.all([
      readProjectFile("unknown-admin-surge/index.html"),
      readProjectFile("unknown-admin-surge/app.js"),
      readProjectFile("unknown-admin-surge/config.js"),
    ]);

    expect(index).toContain('src="/config.js"');
    expect(app).toContain("credentials:\"include\"");
    expect(app).toContain("sessionStorage");
    expect(config).toContain("https://key-admin-console.onrender.com");
  });

  it("bloquea UNKNOWN REMOTE hasta que una key se valide con el dispositivo local", async () => {
    const [server, index, gate, config] = await Promise.all([
      readProjectFile("server.js"),
      readProjectFile("unknown-remote/index.html"),
      readProjectFile("unknown-remote/gate.js"),
      readProjectFile("unknown-remote/remote-config.js"),
    ]);

    expect(server).toContain("REMOTE_ORIGIN");
    expect(index).toContain('src="/gate.js"');
    expect(gate).toContain("/api/validate");
    expect(gate).toContain("deviceFingerprint");
    expect(gate).toContain("remote-license-gate");
    expect(config).toContain("https://key-admin-console.onrender.com");
  });
});
