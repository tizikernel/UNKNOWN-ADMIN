import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JavaScriptObfuscator from "javascript-obfuscator";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseDir = path.join(rootDir, "release");
const browserTargets = [
  path.join(releaseDir, "admin-public"),
  path.join(releaseDir, "unknown-remote"),
];

const obfuscationOptions = {
  compact: true,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  identifierNamesGenerator: "hexadecimal",
  renameGlobals: false,
  selfDefending: false,
  sourceMap: false,
  stringArray: true,
  stringArrayEncoding: ["base64"],
  stringArrayThreshold: 0.75,
  transformObjectKeys: false,
  unicodeEscapeSequence: false,
};

async function collectJavaScriptFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nestedFiles = await Promise.all(
    entries.map(async entry => {
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) return collectJavaScriptFiles(absolutePath);
      return entry.isFile() && entry.name.endsWith(".js") ? [absolutePath] : [];
    }),
  );

  return nestedFiles.flat();
}

await rm(releaseDir, { recursive: true, force: true });
await mkdir(releaseDir, { recursive: true });
await cp(path.join(rootDir, "public"), path.join(releaseDir, "admin-public"), { recursive: true });
await cp(path.join(rootDir, "unknown-remote"), path.join(releaseDir, "unknown-remote"), { recursive: true });

const scripts = (await Promise.all(browserTargets.map(collectJavaScriptFiles))).flat();
for (const scriptPath of scripts) {
  const source = await readFile(scriptPath, "utf8");
  const protectedSource = JavaScriptObfuscator.obfuscate(source, obfuscationOptions).getObfuscatedCode();
  await writeFile(scriptPath, `${protectedSource}\n`, "utf8");
}

console.log(`Entrega creada en ${path.relative(rootDir, releaseDir)} con ${scripts.length} archivo(s) JavaScript ofuscado(s).`);
