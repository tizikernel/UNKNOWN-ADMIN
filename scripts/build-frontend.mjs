import fs from "node:fs";
import JavaScriptObfuscator from "javascript-obfuscator";

const sourcePath = "src/admin-app.js";
const outputPath = "public/app.js";
const source = fs.readFileSync(sourcePath, "utf8");
const result = JavaScriptObfuscator.obfuscate(source, {
  compact: true,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.75,
  deadCodeInjection: true,
  deadCodeInjectionThreshold: 0.15,
  disableConsoleOutput: true,
  identifierNamesGenerator: "hexadecimal",
  renameGlobals: false,
  selfDefending: true,
  sourceMap: false,
  splitStrings: true,
  splitStringsChunkLength: 8,
  stringArray: true,
  stringArrayEncoding: ["base64"],
  stringArrayThreshold: 0.8,
  unicodeEscapeSequence: false,
});

fs.writeFileSync(outputPath, `${result.getObfuscatedCode()}\n`, "utf8");
console.log(`Frontend obfuscado: ${sourcePath} -> ${outputPath}`);
