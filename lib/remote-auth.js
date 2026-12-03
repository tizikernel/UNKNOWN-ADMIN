import { isIP } from "node:net";

/**
 * Canonicaliza una dirección ya resuelta por Express desde request.ip.
 * No lee X-Forwarded-For ni otro encabezado suministrado por el cliente.
 * Devuelve null si el valor no es una dirección IP válida.
 */
export function normalizeClientIp(value) {
  let ip = String(value ?? "").trim();
  if (!ip) return null;

  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  ip = ip.toLowerCase();

  if (ip.startsWith("::ffff:")) {
    const mappedAddress = ip.slice("::ffff:".length);
    if (isIP(mappedAddress) === 4) return mappedAddress;
  }

  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6) return null;

  try {
    return new URL(`http://[${ip}]/`).hostname.slice(1, -1).toLowerCase();
  } catch {
    return null;
  }
}

/** Construye el vínculo REMOTE usando únicamente la IP de confianza de Express. */
export function remoteBindingFromRequest(request) {
  const clientIp = normalizeClientIp(request?.ip);
  if (!clientIp) return null;

  return {
    clientIp,
    fingerprint: `remote-ip:${clientIp}`,
    deviceLabel: `REMOTE ANDROID · IP: ${clientIp}`,
  };
}
