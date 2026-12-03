import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { normalizeClientIp, remoteBindingFromRequest } from "../lib/remote-auth.js";

const projectRoot = new URL("../", import.meta.url);
const migration = await readFile(new URL("supabase/migrations/023_remote_ip_and_shared_keys.sql", projectRoot), "utf8");
const serverSource = await readFile(new URL("server.js", projectRoot), "utf8");

test("preserva direcciones IPv4 válidas", () => {
  assert.equal(normalizeClientIp("203.0.113.42"), "203.0.113.42");
});

test("normaliza IPv4 mapeada en IPv6 a la misma IPv4", () => {
  assert.equal(normalizeClientIp("::ffff:203.0.113.42"), "203.0.113.42");
  assert.equal(normalizeClientIp("203.0.113.42"), normalizeClientIp("::ffff:203.0.113.42"));
});

test("canonicaliza representaciones equivalentes de IPv6", () => {
  assert.equal(normalizeClientIp("2001:0DB8:0:0:0:0:0:1"), "2001:db8::1");
  assert.equal(normalizeClientIp("2001:0DB8:0:0:0:0:0:1"), normalizeClientIp("2001:db8::1"));
});

test("rechaza ausencia, nombres de host y texto que no sea una IP", () => {
  for (const value of [null, undefined, "", "unknown", "203.0.113.42, 10.0.0.1", "999.1.1.1"]) {
    assert.equal(normalizeClientIp(value), null, `expected ${String(value)} to be rejected`);
  }
});

test("construye fingerprint y etiqueta usando solo la IP de Express", () => {
  const binding = remoteBindingFromRequest({
    ip: "::ffff:203.0.113.42",
    headers: { "x-forwarded-for": "198.51.100.77" },
  });
  assert.deepEqual(binding, {
    clientIp: "203.0.113.42",
    fingerprint: "remote-ip:203.0.113.42",
    deviceLabel: "REMOTE ANDROID · IP: 203.0.113.42",
  });
});

test("no crea vínculo REMOTE cuando Express no resolvió una IP válida", () => {
  assert.equal(remoteBindingFromRequest({ ip: "" }), null);
  assert.equal(remoteBindingFromRequest({ headers: { "x-forwarded-for": "203.0.113.42" } }), null);
});

test("la ruta del servidor usa el helper derivado de request.ip y no X-Forwarded-For directamente", () => {
  assert.match(serverSource, /remoteBindingFromRequest\(request\)/);
  assert.doesNotMatch(serverSource, /request\.get\(["']x-forwarded-for["']\)/i);
  assert.doesNotMatch(serverSource, /request\.headers\[\s*["']x-forwarded-for["']\s*\]/i);
});

test("la migración permite repetir fingerprint en REMOTE y conserva unicidad en otros productos", () => {
  assert.match(migration, /drop index if exists public\.access_keys_non_proxy_device_fingerprint_idx/i);
  const uniqueIndex = migration.match(/create unique index access_keys_non_proxy_device_fingerprint_idx([\s\S]*?);/i)?.[1];
  assert.ok(uniqueIndex, "expected the non-REMOTE uniqueness index");
  assert.match(uniqueIndex, /product not in\s*\('PROXY'\s*,\s*'REMOTE'\)/i);
  assert.doesNotMatch(uniqueIndex, /product is distinct from 'PROXY'/i);
  assert.match(migration, /create index if not exists access_keys_remote_device_fingerprint_idx/i);
  assert.doesNotMatch(migration, /create unique index[^;]*access_keys_remote_device_fingerprint_idx/i);
});

test("la migración conserva mismatch entre IPs distintas y actualiza la IP legible al validar", () => {
  assert.match(migration, /v_key\.device_fingerprint_hash\s*<>\s*v_hash/i);
  assert.match(migration, /set last_validated_at\s*=\s*now\(\),\s*device_label\s*=\s*v_label/i);
  assert.match(migration, /device_label\)\s*values\s*\(v_key\.id,\s*v_key\.key_code,\s*'validated'/i);
});
