(() => {
  const apiBase = String(window.UNKNOWN_REMOTE_API_BASE || "").replace(/\/$/, "");
  const directAgentBase = String(window.UNKNOWN_REMOTE_AGENT_BASE || "").replace(/\/$/, "");
  const directAgentToken = String(window.UNKNOWN_REMOTE_AGENT_TOKEN || "").trim();
  const keyStorage = "unknown_remote_access_key";
  const deviceStorage = "unknown_remote_device_id";
  const hostStorage = "unknown_remote_adb_host";
  const pairingPortStorage = "unknown_remote_adb_pairing_port";
  const connectPortStorage = "unknown_remote_adb_connect_port";
  const panelId = "unknown-connect-panel";
  const navButtonId = "unknown-connect-nav";
  const state = { open: false, busy: false, message: "", status: null };
  const remoteActionPaths = { wall: "/api/remote/wall", bypass: "/api/remote/bypass" };

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  const saved = (key, fallback = "") => localStorage.getItem(key) || fallback;
  const deviceFingerprint = () => localStorage.getItem(deviceStorage) || "";

  function headers() {
    return {
      "Content-Type": "application/json",
      "X-Remote-Key": sessionStorage.getItem(keyStorage) || "",
      "X-Remote-Device": deviceFingerprint(),
    };
  }

  async function request(base, path, options = {}, requestHeaders = {}) {
    const response = await fetch(`${base}${path}`, { ...options, headers: { "Content-Type": "application/json", ...requestHeaders, ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || "No se pudo completar la operación remota.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function api(path, options = {}) {
    const isAgentRoute = path.startsWith("/api/remote/");
    if (directAgentBase && isAgentRoute) {
      try {
        const agentHeaders = directAgentToken ? { Authorization: `Bearer ${directAgentToken}` } : {};
        return await request(directAgentBase, path.replace(/^\/api/, ""), options, agentHeaders);
      } catch (error) {
        if (error.status) throw error;
      }
    }
    if (!apiBase) throw new Error("El validador remoto no está configurado.");
    return request(apiBase, path, options, headers());
  }

  function nav() {
    return document.querySelector(".reference-sidebar nav");
  }

  function content() {
    return document.querySelector(".reference-content");
  }

  function panel() {
    return document.getElementById(panelId);
  }

  function setMessage(message, error = false) {
    state.message = message;
    const messageNode = document.querySelector("[data-connect-message]");
    if (messageNode) {
      messageNode.textContent = message;
      messageNode.dataset.error = error ? "true" : "false";
    }
  }

  function setOutput(value) {
    const output = document.querySelector("[data-connect-output]");
    if (output) output.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  }

  function actionToast(message, error = false) {
    let toast = document.getElementById("unknown-action-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "unknown-action-toast";
      document.body.append(toast);
    }
    toast.textContent = message;
    toast.dataset.error = error ? "true" : "false";
    toast.classList.add("visible");
    window.clearTimeout(Number(toast.dataset.timer || 0));
    toast.dataset.timer = String(window.setTimeout(() => toast.classList.remove("visible"), 6000));
  }

  function setBusy(busy) {
    state.busy = busy;
    document.querySelectorAll("#unknown-connect-panel button").forEach((button) => { button.disabled = busy; });
    const wallSwitch = document.querySelector('button[role="switch"][aria-label="WALL"]');
    if (wallSwitch) wallSwitch.disabled = busy;
  }

  function statusLabel(data) {
    if (!data) return "SIN COMPROBAR";
    if (data.configured === false) return "AGENTE NO CONFIGURADO";
    if (data.connected) return "CONECTADO";
    return "DESCONECTADO";
  }

  function updateStatus(data) {
    state.status = data;
    const badge = document.querySelector("[data-connect-status]");
    if (badge) {
      badge.textContent = statusLabel(data);
      badge.dataset.connected = data?.connected ? "true" : "false";
    }
    const target = document.querySelector("[data-connect-target]");
    if (target) target.textContent = data?.target || "Ningún dispositivo seleccionado";
    const devices = document.querySelector("[data-connect-devices]");
    if (devices) {
      const list = Array.isArray(data?.devices) ? data.devices : [];
      devices.textContent = list.length ? list.map((device) => `${device.serial || "sin serie"} · ${device.state || "sin estado"}`).join("\n") : "No hay dispositivos ADB informados.";
    }
  }

  function panelMarkup() {
    const host = saved(hostStorage);
    const pairingPort = saved(pairingPortStorage);
    const connectPort = saved(connectPortStorage);
    return `<section id="${panelId}" class="unknown-connect-panel" hidden aria-labelledby="unknown-connect-heading">
      <div class="unknown-connect-heading section-title">
        <div><p class="unknown-connect-eyebrow">DEPURACIÓN INALÁMBRICA</p><h1 id="unknown-connect-heading">CONECTAR</h1><p>Empareja y conecta otro dispositivo Android mediante ADB inalámbrico.</p></div>
        <span class="unknown-connect-badge" data-connect-status>SIN COMPROBAR</span>
      </div>
      <section class="unknown-connect-notice"><strong>Antes de comenzar</strong><span>Los dos dispositivos deben estar en la misma red o en la red privada del agente. En Android abre Opciones de desarrollador, activa Depuración inalámbrica y usa Emparejar dispositivo con código.</span></section>
      <div class="unknown-connect-grid">
        <article class="unknown-connect-card">
          <div class="unknown-connect-step">01</div><div><p class="unknown-connect-eyebrow">EMPAREJAMIENTO</p><h2>Vincular dispositivo</h2><p class="unknown-connect-copy">Usa el puerto que aparece en la pantalla de emparejamiento y el código de seis dígitos.</p></div>
          <form data-connect-pair class="unknown-connect-form">
            <label>IP o host del Android<input name="host" value="${escapeHtml(host)}" placeholder="192.168.1.25" autocomplete="off" required></label>
            <label>Puerto de emparejamiento<input name="pairingPort" value="${escapeHtml(pairingPort)}" placeholder="37123" inputmode="numeric" pattern="[0-9]{1,5}" required></label>
            <label>Código de emparejamiento<input name="pairingCode" value="" placeholder="123456" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" required></label>
            <button class="reference-connect-button" type="submit">EMPAREJAR</button>
          </form>
        </article>
        <article class="unknown-connect-card">
          <div class="unknown-connect-step">02</div><div><p class="unknown-connect-eyebrow">CONEXIÓN ADB</p><h2>Conectar dispositivo</h2><p class="unknown-connect-copy">Después del emparejamiento, vuelve a la pantalla principal de Depuración inalámbrica y usa su puerto de conexión.</p></div>
          <form data-connect-device class="unknown-connect-form">
            <label>IP o host del Android<input name="host" value="${escapeHtml(host)}" placeholder="192.168.1.25" autocomplete="off" required></label>
            <label>Puerto de conexión<input name="connectPort" value="${escapeHtml(connectPort)}" placeholder="42425" inputmode="numeric" pattern="[0-9]{1,5}" required></label>
            <div class="unknown-connect-form-actions"><button class="reference-connect-button" type="submit">CONECTAR</button><button class="reference-connect-button secondary" type="button" data-connect-disconnect>DESCONECTAR</button></div>
          </form>
        </article>
      </div>
      <section class="unknown-connect-status-card">
        <div class="unknown-connect-status-head"><div><p class="unknown-connect-eyebrow">ESTADO ADB</p><h2>Dispositivo remoto</h2></div><button class="reference-connect-button secondary" type="button" data-connect-refresh>ACTUALIZAR ESTADO</button></div>
        <div class="unknown-connect-status-grid"><div><span>DESTINO</span><strong data-connect-target>Ningún dispositivo seleccionado</strong></div><div><span>DISPOSITIVOS DETECTADOS</span><pre data-connect-devices>No hay dispositivos ADB informados.</pre></div></div>
        <p class="unknown-connect-message" data-connect-message aria-live="polite">El estado todavía no se ha consultado.</p><pre class="unknown-connect-output" data-connect-output>La respuesta del agente aparecerá aquí.</pre>
      </section>
      <section class="unknown-connect-guide"><p class="unknown-connect-eyebrow">GUÍA RÁPIDA</p><h2>Cómo obtener los datos</h2><ol><li>En el Android remoto, abre Ajustes y entra en Opciones de desarrollador.</li><li>Activa Depuración inalámbrica y pulsa Emparejar dispositivo con código.</li><li>Copia la IP y el puerto de esa pantalla en el bloque 01, junto con el código de seis dígitos.</li><li>Al terminar, copia el puerto de la pantalla principal de Depuración inalámbrica en el bloque 02 y pulsa CONECTAR.</li></ol><p>No compartas el código de emparejamiento ni expongas el puerto ADB directamente a Internet.</p></section>
    </section>`;
  }

  function setOpen(open) {
    state.open = open;
    const currentPanel = panel();
    const currentContent = content();
    const inner = currentContent?.querySelector(":scope > .content-inner");
    if (currentPanel) currentPanel.hidden = !open;
    if (inner) Array.from(inner.children).forEach((child) => { if (child.id !== panelId) child.hidden = open; });
    const button = document.getElementById(navButtonId);
    if (button) button.classList.toggle("active", open);
    if (open) refreshStatus();
  }

  function ensureNav() {
    const currentNav = nav();
    if (!currentNav) return false;
    let button = document.getElementById(navButtonId);
    if (!button) {
      button = document.createElement("button");
      button.id = navButtonId;
      button.type = "button";
      button.className = "unknown-connect-nav-button";
      button.innerHTML = `<span class="unknown-connect-symbol" aria-hidden="true">ADB</span><span>CONECTAR</span>`;
      const bypass = Array.from(currentNav.querySelectorAll("button")).find((item) => item.textContent.trim().toUpperCase() === "BYPASS");
      currentNav.insertBefore(button, bypass || null);
      button.addEventListener("click", () => setOpen(true));
    }
    return true;
  }

  function wallSwitch() {
    return [...document.querySelectorAll('button[role="switch"]')].find((button) => button.getAttribute("aria-label")?.trim().toUpperCase() === "WALL") || null;
  }

  function bindWallSwitch() {
    const button = wallSwitch();
    if (!button || button.dataset.unknownWallBound === "true") return;
    button.dataset.unknownWallBound = "true";
    button.addEventListener("click", (event) => {
      if (button.dataset.unknownWallPermit === "true") {
        delete button.dataset.unknownWallPermit;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const nextEnabled = button.getAttribute("aria-checked") !== "true";
      runRemoteAction(nextEnabled ? "wall" : "bypass", button);
    });
  }

  function ensurePanel() {
    const currentContent = content();
    const inner = currentContent?.querySelector(":scope > .content-inner");
    if (!inner || panel()) return Boolean(panel());
    inner.insertAdjacentHTML("beforeend", panelMarkup());
    inner.querySelector("[data-connect-pair]")?.addEventListener("submit", pair);
    inner.querySelector("[data-connect-device]")?.addEventListener("submit", connect);
    inner.querySelector("[data-connect-disconnect]")?.addEventListener("click", disconnect);
    inner.querySelector("[data-connect-refresh]")?.addEventListener("click", refreshStatus);
    return true;
  }

  function rememberForm(form, includeCode = false) {
    const formData = new FormData(form);
    const host = String(formData.get("host") || "").trim();
    const pairingPort = String(formData.get("pairingPort") || "").trim();
    const connectPort = String(formData.get("connectPort") || "").trim();
    if (host) localStorage.setItem(hostStorage, host);
    if (pairingPort) localStorage.setItem(pairingPortStorage, pairingPort);
    if (connectPort) localStorage.setItem(connectPortStorage, connectPort);
    return { host, pairingPort, connectPort, pairingCode: includeCode ? String(formData.get("pairingCode") || "").trim() : "" };
  }

  async function pair(event) {
    event.preventDefault();
    if (state.busy) return;
    const values = rememberForm(event.currentTarget, true);
    setBusy(true); setMessage("Solicitando emparejamiento…");
    try {
      const data = await api("/api/remote/pair", { method: "POST", body: JSON.stringify({ host: values.host, pairingPort: Number(values.pairingPort), pairingCode: values.pairingCode }) });
       setMessage("Emparejamiento completado. Ahora usa el puerto de conexión del bloque 02."); setOutput(data);
     } catch (error) { setMessage(error.message, true); setOutput(error.message); } finally { setBusy(false); await refreshStatus(); }
  }

  async function connect(event) {
    event.preventDefault();
    if (state.busy) return;
    const values = rememberForm(event.currentTarget);
    setBusy(true); setMessage("Conectando mediante ADB inalámbrico…");
    try {
      const data = await api("/api/remote/connect", { method: "POST", body: JSON.stringify({ host: values.host, connectPort: Number(values.connectPort) }) });
       setMessage("Dispositivo conectado."); setOutput(data);
     } catch (error) { setMessage(error.message, true); setOutput(error.message); } finally { setBusy(false); await refreshStatus(); }
  }

  async function disconnect() {
    if (state.busy) return;
    const form = document.querySelector("[data-connect-device]");
    if (!form) return;
    const values = rememberForm(form);
    setBusy(true); setMessage("Desconectando dispositivo…");
    try {
      const data = await api("/api/remote/disconnect", { method: "POST", body: JSON.stringify({ host: values.host, connectPort: Number(values.connectPort) }) });
       setMessage("Dispositivo desconectado."); setOutput(data);
     } catch (error) { setMessage(error.message, true); setOutput(error.message); } finally { setBusy(false); await refreshStatus(); }
  }

  async function refreshStatus() {
    if (!state.open || state.busy) return;
    setMessage("Consultando estado del agente…");
    try { const data = await api("/api/remote/status"); updateStatus(data); setOutput(data); setMessage(data.message || (data.connected ? "Conexión ADB activa." : "No hay una conexión ADB activa.")); }
    catch (error) { updateStatus(null); setMessage(error.message, true); setOutput(error.message); }
  }

  async function runRemoteAction(action, switchButton = null) {
    if (state.busy) return;
    const label = action === "wall" ? "WALL" : "BYPASS";
    const question = action === "wall"
      ? "Se ejecutará la secuencia WALL sobre el dispositivo ADB conectado. ¿Confirmas la inyección?"
      : "Se ejecutará la secuencia BYPASS para retirar WALL y restaurar los archivos. ¿Confirmas la retirada?";
    if (!window.confirm(question)) return;
    setBusy(true); actionToast(`${label}: ejecutando…`);
    try {
      const target = state.status?.target || "";
      const data = await api(remoteActionPaths[action], { method: "POST", body: JSON.stringify({ target }) });
      setOutput(data);
      if (data.connected !== undefined || Array.isArray(data.devices)) updateStatus(data);
      else if (data.target) updateStatus({ ...(state.status || {}), target: data.target, connected: true, lastAction: data.action });
      actionToast(`${label}: operación completada en ${data.target || "el dispositivo ADB"}.`);
      if (switchButton) {
        setBusy(false);
        switchButton.dataset.unknownWallPermit = "true";
        switchButton.click();
      }
    } catch (error) { setOutput(error.message); actionToast(`${label}: ${error.message}`, true); } finally { setBusy(false); }
  }

  function bindNavigation() {
    const currentNav = nav();
    if (!currentNav || currentNav.dataset.unknownConnectBound === "true") return;
    currentNav.dataset.unknownConnectBound = "true";
    currentNav.addEventListener("click", (event) => {
      const clicked = event.target.closest("button");
      if (!clicked) return;
      if (clicked.id !== navButtonId) setOpen(false);
    });
  }

  function install() {
    if (!ensureNav()) return;
    ensurePanel(); bindNavigation(); bindWallSwitch();
  }

  window.addEventListener("load", () => {
    install();
    window.setInterval(install, 800);
  }, { once: true });
})();
