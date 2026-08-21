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
    const [index, app, config, responsive] = await Promise.all([
      readProjectFile("unknown-admin-surge/index.html"),
      readProjectFile("unknown-admin-surge/app.js"),
      readProjectFile("unknown-admin-surge/config.js"),
      readProjectFile("unknown-admin-surge/responsive.css"),
    ]);

    expect(index).toContain('src="/config.js"');
    expect(index).toContain('href="/responsive.css"');
    expect(app).toContain("credentials:\"include\"");
    expect(app).toContain("sessionStorage");
    expect(config).toContain("https://key-admin-console.onrender.com");
    expect(responsive).toContain("@media");
  });

  it("bloquea UNKNOWN REMOTE hasta que una key se valide con el dispositivo local", async () => {
    const [server, index, gate, config, responsive, refined, mobileFix] = await Promise.all([
      readProjectFile("server.js"),
      readProjectFile("unknown-remote/index.html"),
      readProjectFile("unknown-remote/gate.js"),
      readProjectFile("unknown-remote/remote-config.js"),
      readProjectFile("unknown-remote/responsive.css"),
      readProjectFile("unknown-remote/refined.css"),
      readProjectFile("unknown-remote/mobile-fix.css"),
    ]);

    expect(server).toContain("REMOTE_ORIGIN");
    expect(index).toContain('src="/gate.js"');
    expect(index).toContain('href="/responsive.css"');
    expect(index).toContain('href="/refined.css"');
    expect(index).toContain('href="/mobile-fix.css"');
    expect(gate).toContain("/api/validate");
    expect(gate).toContain("deviceFingerprint");
    expect(gate).toContain("remote-license-gate");
    expect(gate).toContain("installExpiryCounter");
    expect(gate).toContain("TIEMPO RESTANTE");
    expect(gate).toContain('addEventListener("click"');
    expect(gate).not.toContain("MutationObserver");
    expect(gate).toContain("delayToNextMinute");
    expect(gate).toContain("window.setInterval(updateCounter, 60000)");
    expect(config).toContain("https://key-admin-console.onrender.com");
    expect(responsive).toContain("@media");
    expect(refined).toContain("data-theme=\"light\"");
    expect(mobileFix).toContain("max-width: 430px");
    expect(mobileFix).toContain("flex-direction: column");
  });
});
