import crypto from "node:crypto";

export const SUPPORTED_DURATIONS = new Set([1, 7, 30]);

export function createKeyCode(prefix = "KAC") {
  const normalizedPrefix = String(prefix || "KAC")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8) || "KAC";
  const fragment = () => crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${normalizedPrefix}-${fragment()}-${fragment()}-${fragment()}`;
}

export function normalizeDuration(value) {
  const duration = Number(value);
  if (!SUPPORTED_DURATIONS.has(duration)) {
    throw new Error("La duración debe ser 1, 7 o 30 días.");
  }
  return duration;
}

export function isStrongPassword(value) {
  return typeof value === "string" && value.length >= 16;
}
