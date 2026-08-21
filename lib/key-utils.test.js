import { describe, expect, it } from "vitest";
import { createKeyCode, isStrongPassword, normalizeDuration } from "./key-utils.js";

describe("key utilities", () => {
  it("creates a readable key with a normalized prefix", () => {
    expect(createKeyCode("client 1")).toMatch(/^CLIENT1-[A-F0-9]{6}-[A-F0-9]{6}-[A-F0-9]{6}$/);
  });
  it("only accepts the requested durations", () => {
    expect(normalizeDuration(1)).toBe(1);
    expect(normalizeDuration(7)).toBe(7);
    expect(normalizeDuration(30)).toBe(30);
    expect(() => normalizeDuration(14)).toThrow();
  });
  it("requires a sufficiently long admin password", () => {
    expect(isStrongPassword("too-short")).toBe(false);
    expect(isStrongPassword("a-strong-admin-pass")).toBe(true);
  });
});
