(() => {
  const apiBase = String(window.UNKNOWN_REMOTE_API_BASE || "").replace(/\/$/, "");
  const keyStorage = "unknown_remote_access_key";
  const expiryStorage = "unknown_remote_key_expiry";
  const deviceStorage = "unknown_remote_device_id";

  const style = document.createElement("style");
  style.textContent = `
    #remote-license-gate { position: fixed; inset: 0; z-index: 2147483647; overflow: auto; }
    .remote-gate { min-height: 100%; display: grid; place-items: center; padding: 22px; box-sizing: border-box; background: radial-gradient(circle at 20% 18%, rgba(0,103,255,.19), transparent 34%), #050506; color: #f5f8ff; font-family: Rajdhani, system-ui, sans-serif; }
    .remote-gate-card { width: min(100%, 430px); border: 1px solid rgba(71,139,255,.38); background: linear-gradient(145deg, rgba(12,15,22,.98), rgba(5,5,6,.98)); box-shadow: 0 0 40px rgba(0,102,255,.14); padding: 34px; text-align: center; }
    .remote-gate-eyebrow { color: #438bff; font: 600 12px Orbitron, sans-serif; letter-spacing: .18em; margin: 0 0 14px; }
    .remote-gate-title { margin: 0; font: 600 clamp(30px, 8vw, 45px)/.95 "Bebas Neue", sans-serif; letter-spacing: .06em; }
    .remote-gate-copy { margin: 16px auto 24px; max-width: 290px; color: #9ea9ba; font-size: 16px; }
    .remote-gate-form { display: grid; gap: 12px; }
    .remote-gate-input { width: 100%; box-sizing: border-box; border: 1px solid #25334c; background: #090b0f; color: #fff; padding: 15px 14px; text-align: center; text-transform: uppercase; letter-spacing: .08em; font: 600 15px "DM Mono", monospace; outline: none; }
    .remote-gate-input:focus { border-color: #438bff; box-shadow: 0 0 0 3px rgba(67,139,255,.13); }
    .remote-gate-button { border: 1px solid #438bff; background: #0f56cc; color: #fff; padding: 14px; cursor: pointer; font: 600 13px Orbitron, sans-serif; letter-spacing: .1em; }
    .remote-gate-button:disabled { opacity: .65; cursor: wait; }
    .remote-gate-error { min-height: 20px; margin: 2px 0 0; color: #ff7687; font-size: 14px; }
    .remote-gate-footer { margin: 22px 0 0; color: #536177; font: 11px "DM Mono", monospace; }
    .license-remaining { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: 16px; padding: 15px 17px; border: 1px solid rgba(45,129,255,.38); border-radius: 10px; background: linear-gradient(90deg, rgba(18,71,155,.18), rgba(7,12,23,.12)); }
    .license-remaining p { margin: 0; color: #8fa6c7; font: 600 10px Orbitron, sans-serif; letter-spacing: .1em; }
    .license-remaining strong { color: #7db4ff; font: 700 15px Rajdhani, sans-serif; letter-spacing: .04em; text-align: right; }
    @media (max-width: 600px) { .remote-gate { padding: 16px; align-items: center; } .remote-gate-card { padding: 25px 18px; } .remote-gate-title { font-size: 35px; } .remote-gate-copy { margin: 13px auto 20px; font-size: 15px; } .remote-gate-input { padding: 13px 10px; font-size: 13px; } .remote-gate-button { padding: 13px 10px; font-size: 11px; } }
    @media (max-width: 600px) { .license-remaining { margin-top:12px; padding:12px 13px; } .license-remaining p { font-size:8px; } .license-remaining strong { font-size:13px; } }
  `;
  document.head.append(style);

  function deviceFingerprint() {
    let value = localStorage.getItem(deviceStorage);
    if (!value) {
      value = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(deviceStorage, value);
    }
    return value;
  }

  function deviceLabel() {
    return `Web · ${navigator.platform || "dispositivo"}`.slice(0, 120);
  }

  async function validateKey(keyCode) {
    const response = await fetch(`${apiBase}/api/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keyCode, deviceFingerprint: deviceFingerprint(), deviceLabel: deviceLabel() }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.reason || "No se pudo validar la key.");
    return data;
  }

  function reasonMessage(reason) {
    return ({ expired: "Esta key venció.", suspended: "Esta key está suspendida.", revoked: "Esta key fue revocada.", device_mismatch: "Esta key ya está vinculada a otro dispositivo.", device_already_bound: "Este dispositivo ya está vinculado a otra key. Usa la key original o pide restablecerla.", not_found: "La key no existe." }[reason] || "La key no es válida.");
  }

  function formatRemaining(expiresAt) {
    const remaining = new Date(expiresAt).getTime() - Date.now();
    if (!Number.isFinite(remaining)) return "VIGENCIA NO DISPONIBLE";
    if (remaining <= 0) return "KEY VENCIDA";
    const totalMinutes = Math.floor(remaining / 60000);
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const minutes = totalMinutes % 60;
    return days > 0 ? `${days}D ${hours}H ${minutes}M` : `${hours}H ${minutes}M`;
  }

  function installExpiryCounter(expiresAt) {
    if (expiresAt) sessionStorage.setItem(expiryStorage, expiresAt);
    const currentExpiry = () => sessionStorage.getItem(expiryStorage);
    const updateCounter = () => {
      const root = document.getElementById("root");
      const settingsPanel = root?.querySelector(".settings-panel");
      if (!settingsPanel) return;
      let card = settingsPanel.querySelector(".license-remaining");
      if (!card) {
        card = document.createElement("section");
        card.className = "license-remaining";
        card.innerHTML = `<p>TIEMPO RESTANTE</p><strong aria-live="polite"></strong>`;
        settingsPanel.append(card);
      }
      card.querySelector("strong").textContent = formatRemaining(currentExpiry());
    };
    const root = document.getElementById("root");
    root?.addEventListener("click", () => window.setTimeout(updateCounter, 0));
    updateCounter();
    const delayToNextMinute = 60000 - (Date.now() % 60000) + 25;
    window.setTimeout(() => {
      updateCounter();
      window.setInterval(updateCounter, 60000);
    }, delayToNextMinute);
  }

  function showGate(message = "") {
    document.body.style.overflow = "hidden";
    let gate = document.getElementById("remote-license-gate");
    if (!gate) {
      gate = document.createElement("div");
      gate.id = "remote-license-gate";
      document.body.append(gate);
    }
    gate.innerHTML = `<main class="remote-gate"><section class="remote-gate-card"><p class="remote-gate-eyebrow">UNKNOWN TEAM</p><h1 class="remote-gate-title">REMOTE<br>ANDROID</h1><p class="remote-gate-copy">Ingresa una key activa para acceder.</p><form class="remote-gate-form" id="remote-key-form"><input class="remote-gate-input" id="remote-key" autocomplete="off" autocapitalize="characters" placeholder="KEY DE ACCESO" required><button class="remote-gate-button" type="submit">VALIDAR KEY</button><p class="remote-gate-error" id="remote-key-error">${message}</p></form><p class="remote-gate-footer">UNKNOWN TEAM</p></section></main>`;
    const form = gate.querySelector("#remote-key-form");
    const input = gate.querySelector("#remote-key");
    const button = form.querySelector("button");
    const error = gate.querySelector("#remote-key-error");
    input.focus();
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const keyCode = input.value.trim().toUpperCase();
      button.disabled = true;
      button.textContent = "VALIDANDO…";
      error.textContent = "";
      try {
        const result = await validateKey(keyCode);
        if (!result.valid) throw new Error(reasonMessage(result.reason));
        sessionStorage.setItem(keyStorage, keyCode);
        sessionStorage.setItem(expiryStorage, result.expires_at || "");
        window.location.reload();
      } catch (validationError) {
        error.textContent = validationError.message || "No se pudo validar la key.";
      } finally {
        button.disabled = false;
        button.textContent = "VALIDAR KEY";
      }
    });
  }

  async function start() {
    const savedKey = sessionStorage.getItem(keyStorage);
    if (!savedKey) return showGate();
    try {
      const result = await validateKey(savedKey);
      if (!result.valid) {
        sessionStorage.removeItem(keyStorage);
        sessionStorage.removeItem(expiryStorage);
        return showGate(reasonMessage(result.reason));
      }
      document.getElementById("remote-license-gate")?.remove();
      document.body.style.overflow = "";
      installExpiryCounter(result.expires_at);
    } catch {
      sessionStorage.removeItem(keyStorage);
      sessionStorage.removeItem(expiryStorage);
      showGate("No se pudo conectar al validador de keys.");
    }
  }

  window.addEventListener("load", start, { once: true });
})();
