import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const root = new URL("../", import.meta.url);
const readProjectFile = (file) => readFile(new URL(file, root), "utf8");

describe("integración de WALL", () => {
  it("registra el puente protegido y limita los comandos", async () => {
    const server = await readProjectFile("server.js");
    expect(server).toContain("/api/wall/status");
    expect(server).toContain("/api/wall/command");
    expect(server).toContain("requireAdmin");
    expect(server).toContain('new Set(["devices", "send", "check-status", "check-ffrtc", "burla-ffrtc"])');
    expect(server).toContain("WALL_AGENT_URL");
  });

  it("incluye la vista WALL en los dos frontends", async () => {
    const [publicApp, surgeApp, publicStyles, surgeStyles] = await Promise.all([
      readProjectFile("public/app.js"),
      readProjectFile("unknown-admin-surge/app.js"),
      readProjectFile("public/styles.css"),
      readProjectFile("unknown-admin-surge/styles.css"),
    ]);
    for (const app of [publicApp, surgeApp]) {
      expect(app).toContain('["wall", "W", "WALL"]');
      expect(app).toContain("function renderWall()");
      expect(app).toContain("/api/wall/command");
      expect(app).toContain('data-wall-command="devices"');
    }
    expect(publicStyles).toContain(".wall-hero");
    expect(surgeStyles).toContain(".wall-hero");
  });

  it("ejecuta el motor completo del script original y lo distribuye con el agente", async () => {
    const [agent, engine, publicAgent, publicEngine] = await Promise.all([
      readProjectFile("agent/wall-agent.mjs"),
      readProjectFile("agent/original-wall-engine.mjs"),
      readProjectFile("unknown-remote/wall-agent.mjs"),
      readProjectFile("unknown-remote/original-wall-engine.mjs"),
    ]);
    for (const source of [agent, publicAgent]) {
      expect(source).toContain("runOriginalWall");
      expect(source).toContain("devices");
      expect(source).toContain("send");
      expect(source).toContain("check-status");
      expect(source).toContain("check-ffrtc");
      expect(source).toContain("burla-ffrtc");
      expect(source).not.toContain("501");
    }
    expect(engine).toContain("ORIGINAL_WALL_GZIP_B64");
    expect(publicEngine).toContain("ORIGINAL_WALL_GZIP_B64");
  });

  it("mantiene el contrato de configuración de Render y no publica la fuente Python", async () => {
    const [render, env, wallSource] = await Promise.all([
      readProjectFile("render.yaml"),
      readProjectFile(".env.example"),
      readProjectFile("../BYPASS-WALL/wall_source.py").catch(() => ""),
    ]);
    expect(render).toContain("WALL_AGENT_URL");
    expect(env).toContain("WALL_AGENT_URL");
    expect(wallSource).toBe("");
  });
});
