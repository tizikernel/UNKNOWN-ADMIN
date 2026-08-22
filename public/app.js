const state = { dashboard: null, keys: [], events: [], view: "overview", wall: { configured: false, connected: false, message: "" } };
const apiBase = String(window.UNKNOWN_ADMIN_API_BASE || "").replace(/\/$/, "");
let sessionToken = sessionStorage.getItem("unknown_admin_session") || "";
const $ = (selector) => document.querySelector(selector);
const fmt = (date) => date ? new Intl.DateTimeFormat("es-AR", { dateStyle: "medium" }).format(new Date(date)) : "—";
const escape = (value) => String(value ?? "").replace(/[&<>\"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function api(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    credentials:"include",
    headers: { "Content-Type": "application/json", ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}), ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "No se pudo completar la operación.");
  return data;
}

function brand() { return `<img class="brand-image" src="/unknown-team.jpg" alt="UNKNOWN TEAM">`; }
function status(value) { return `<span class="pill ${escape(value)}">${escape(value)}</span>`; }

async function boot() {
  try { await api("/api/dashboard"); await refresh(); renderPanel(); }
  catch { renderLogin(); }
}

async function refresh() {
  const [dashboard, keys, events] = await Promise.all([api("/api/dashboard"), api("/api/keys"), api("/api/events")]);
  state.dashboard = dashboard;
  state.keys = keys;
  state.events = events;
}

async function loadWallStatus() {
  try { state.wall = await api("/api/wall/status"); }
  catch (error) { state.wall = { configured: false, connected: false, message: error.message }; }
}

function renderLogin() {
  $("#app").innerHTML = `<main class="access-page"><section class="auth-card"><div class="auth-brand">${brand()}<div><strong>UNKNOWN TEAM</strong><small>ADMINISTRACIÓN DE CLAVES</small></div></div><h1 style="font-size:22px;margin:0 0 6px">Panel de administración</h1><form id="login-form"><label class="field"><span>Contraseña</span><input id="password" type="password" autocomplete="current-password" required></label><button class="primary full" type="submit">Entrar →</button><p id="login-error" class="auth-error"></p></form></section></main>`;
  $("#login-form").addEventListener("submit", login);
}

async function login(event) {
  event.preventDefault();
  try {
    const result = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ password: $("#password").value }) });
    if (result.sessionToken) { sessionToken = result.sessionToken; sessionStorage.setItem("unknown_admin_session", sessionToken); }
    $("#password").value = "";
    await refresh();
    renderPanel();
  } catch (error) { $("#login-error").textContent = error.message; }
}

function navItems() { return [["overview", "▦", "Resumen"], ["create", "⚿", "Crear"], ["manage", "☷", "Gestionar"], ["activity", "◉", "Actividad"], ["wall", "W", "WALL"], ["menu", "≡", "Menú"]]; }

function renderPanel() {
  $("#app").innerHTML = `<main class="shell"><aside class="sidebar"><div class="side-brand">${brand()}<div><b>UNKNOWN<br>TEAM</b><span>ADMINISTRACIÓN DE CLAVES</span></div></div><p class="side-caption">PANEL</p><nav class="side-nav">${navItems().map(([id, icon, label]) => `<button class="nav-btn ${state.view === id ? "active" : ""}" data-view="${id}"><i>${icon}</i>${label}</button>`).join("")}</nav><div class="side-profile"><div class="profile-row"><span class="avatar">U</span><div><b>Administrador</b></div></div><button id="logout" class="side-logout">↪ Cerrar sesión</button></div></aside><section class="workspace"><header class="topbar"><span class="crumb"><b>UNKNOWN TEAM</b> / ADMIN</span><span class="admin-badge">● SEGURO</span></header><div id="view"></div></section><nav class="mobile-nav">${navItems().map(([id, icon, label]) => `<button class="${state.view === id ? "active" : ""}" data-view="${id}"><i>${icon}</i>${label}</button>`).join("")}</nav></main>`;
  document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => { state.view = button.dataset.view; renderPanel(); }));
  $("#logout").addEventListener("click", logout);
  renderView();
}

function head(title, action = "") { return `<div class="page-head"><div><p class="eyebrow">UNKNOWN TEAM</p><h1>${title}</h1></div>${action}</div>`; }
function metric(icon, label, value, variant = "", accent = "") { return `<article class="metric ${variant}"><span class="m-icon">${icon}</span><span>${label}</span><strong class="${accent}">${value ?? 0}</strong></article>`; }

function renderView() {
  const renderers = { overview: renderOverview, create: renderCreate, manage: renderManage, activity: renderActivity, wall: renderWall, menu: renderMenu };
  $("#view").innerHTML = (renderers[state.view] || renderOverview)();
  bindView();
  if (state.view === "wall" && state.wall.message === "") loadWallStatus().then(() => { if (state.view === "wall") renderPanel(); });
}

function renderOverview() {
  const d = state.dashboard;
  return head("Resumen") + `<section class="grid-metrics">${metric("⚿", "Claves", d.total_keys, "", "purple-text")}${metric("✓", "Activas", d.active_keys, "green", "green-text")}${metric("◉", "Dispositivos", d.bound_devices, "blue")}${metric("◷", "Próximas a vencer", d.expiring_soon, "orange")}</section>${activityCard("Actividad")}`;
}

function activityCard(title) {
  return `<section class="card"><div class="card-head"><div><h2>${title}</h2></div></div><div class="activity">${state.events.slice(0, 8).map((event) => `<div class="activity-row"><span class="activity-ico">${event.event_type === "generated" ? "⚿" : "◉"}</span><div><b>${escape(event.event_type.replaceAll("_", " "))}${event.key_code ? `: ${escape(event.key_code)}` : ""}</b><small>${escape(event.device_label || event.source || "Sistema")}</small></div><time>${fmt(event.created_at)}</time></div>`).join("") || `<p class="empty">Sin actividad</p>`}</div></section>`;
}

function renderCreate() {
  return head("Crear clave") + `<div class="generate-grid"><section class="card"><div class="card-head"><div><h2>⚿ Nueva clave</h2></div></div><form id="key-form" class="form-card"><label class="field"><span>Duración</span><select id="duration"><option value="1">1 día</option><option value="7">7 días</option><option value="30" selected>30 días</option></select></label><label class="field"><span>Prefijo</span><input id="prefix" maxlength="8" placeholder="UNKNOWN"></label><button class="primary full" type="submit">Generar →</button><p id="key-error" class="auth-error"></p></form></section></div>`;
}

function renderManage() {
  return head("Gestionar", `<button id="refresh" class="secondary">↻ Actualizar</button>`) + `<section class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Clave</th><th>Estado</th><th>Días</th><th>Dispositivo</th><th>Vence</th><th></th></tr></thead><tbody>${state.keys.map((key) => `<tr><td class="key-code">${escape(key.key_code)}</td><td>${status(key.status)}</td><td>${key.duration_days}</td><td>${escape(key.device_label || "—")}</td><td>${fmt(key.expires_at)}</td><td><button class="inline-action" data-edit="${key.id}">Gestionar</button></td></tr>`).join("") || `<tr><td colspan="6" class="empty">Sin claves</td></tr>`}</tbody></table></div></section>`;
}

function renderActivity() { return head("Actividad", `<button id="refresh" class="secondary">↻ Actualizar</button>`) + activityCard("Registro"); }

function wallStateLabel() {
  if (state.wall.connected) return "AGENTE CONECTADO";
  if (state.wall.configured) return "AGENTE NO DISPONIBLE";
  return "AGENTE NO CONFIGURADO";
}

function renderWall() {
  const message = state.wall.message || "Configura WALL_AGENT_URL en Render para conectar esta consola con el agente que ejecuta WALL en Termux.";
  return head("WALL", `<span class="wall-state ${state.wall.connected ? "online" : "offline"}">${wallStateLabel()}</span>`) + `<section class="wall-hero card"><div><p class="eyebrow">WALL PRIVATE</p><h2>UNKNOWN TEAM</h2><p>Consola de operaciones para consultar dispositivos y ejecutar acciones permitidas desde el agente WALL.</p></div><div class="wall-connection"><span class="connection-dot ${state.wall.connected ? "online" : ""}"></span><div><b>${state.wall.connected ? "Conexión activa" : "Conexión pendiente"}</b><small>${escape(message)}</small></div></div></section><section class="wall-grid"><article class="card wall-card"><p class="eyebrow">DISPOSITIVOS</p><h2>Estado de conexión</h2><p>Consulta los teléfonos visibles para el agente y verifica el enlace ADB.</p><button class="primary" data-wall-command="devices">Consultar dispositivos</button></article><article class="card wall-card"><p class="eyebrow">VERIFICACIÓN</p><h2>Diagnóstico</h2><p>Comprueba el estado de claves, FFRTC y la disponibilidad del flujo WALL.</p><div class="wall-actions"><button class="secondary" data-wall-command="check-status">Estado</button><button class="secondary" data-wall-command="check-ffrtc">FFRTC</button></div></article><article class="card wall-card"><p class="eyebrow">TRANSFERENCIA</p><h2>Operaciones</h2><p>Ejecuta desde esta consola las operaciones del script original para transferir o revisar los archivos de replay.</p><div class="wall-actions"><button class="secondary" data-wall-command="send">Enviar replay</button><button class="secondary" data-wall-command="burla-ffrtc">Burlar FFRTC</button></div></article></section><section class="card wall-console-card"><div class="card-head"><div><p class="eyebrow">SALIDA DEL AGENTE</p><h2>Consola</h2></div><button id="wall-refresh" class="secondary">↻ Actualizar</button></div><pre id="wall-console">Aún no se ha ejecutado ninguna operación.</pre></section>`;
}

function renderMenu() { return head("Configuración") + `<section class="card"><div class="info-list"><div class="info-line"><b>Administrador</b></div><div class="info-line"><button id="logout-main" class="secondary danger">↪ Cerrar sesión</button></div></div></section>`; }

function bindView() {
  $("#key-form")?.addEventListener("submit", createKey);
  $("#refresh")?.addEventListener("click", async () => { await refresh(); renderPanel(); });
  $("#wall-refresh")?.addEventListener("click", async () => { await loadWallStatus(); renderPanel(); });
  $("#logout-main")?.addEventListener("click", logout);
  document.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", () => openKeyEditor(button.dataset.edit)));
  document.querySelectorAll("[data-wall-command]").forEach((button) => button.addEventListener("click", () => runWallCommand(button.dataset.wallCommand)));
}

async function runWallCommand(command) {
  const consoleBox = $("#wall-console");
  if (consoleBox) consoleBox.textContent = `Ejecutando ${command}...`;
  try {
    const result = await api("/api/wall/command", { method: "POST", body: JSON.stringify({ command, options: {} }) });
    if (consoleBox) consoleBox.textContent = typeof result.output === "string" ? result.output : JSON.stringify(result, null, 2);
  } catch (error) { if (consoleBox) consoleBox.textContent = `Error: ${error.message}`; }
}

async function createKey(event) {
  event.preventDefault();
  try { const key = await api("/api/keys", { method: "POST", body: JSON.stringify({ durationDays: Number($("#duration").value), prefix: $("#prefix").value }) }); await refresh(); openResult(key); }
  catch (error) { $("#key-error").textContent = error.message; }
}

function closeButton(id) { return `<button type="button" id="${id}" aria-label="Cerrar" style="position:absolute;right:15px;top:14px;width:29px;height:29px;border:1px solid #704694;border-radius:7px;background:#110d17;color:#f5eaff;font-size:20px;line-height:1">×</button>`; }
function openResult(key) { $("#app").insertAdjacentHTML("beforeend", `<div class="modal" id="result-modal"><div class="modal-box" style="position:relative">${closeButton("close-result")}<p class="eyebrow">CLAVE CREADA</p><div class="key-result"><b>${escape(key.key_code)}</b><small>Vence: ${fmt(key.expires_at)}</small></div><div class="modal-actions"><button class="primary" id="done-result">Listo</button></div></div></div>`); const close = () => { $("#result-modal").remove(); state.view = "manage"; renderPanel(); }; $("#close-result").addEventListener("click", close); $("#done-result").addEventListener("click", close); }
function openKeyEditor(id) { const key = state.keys.find((item) => item.id === id); if (!key) return; $("#app").insertAdjacentHTML("beforeend", `<div class="modal" id="editor-modal"><form class="modal-box" id="editor-form" style="position:relative">${closeButton("close-editor")}<p class="eyebrow">CLAVE</p><h2>${escape(key.key_code)}</h2><label class="field"><span>Estado</span><select id="edit-status"><option value="active" ${key.status === "active" ? "selected" : ""}>Activa</option><option value="suspended" ${key.status === "suspended" ? "selected" : ""}>Suspendida</option><option value="revoked" ${key.status === "revoked" ? "selected" : ""}>Revocada</option></select></label><label class="field"><span>Agregar días</span><input id="edit-days" type="number" min="0" max="3650" value="0"></label><div class="modal-actions"><button type="button" id="reset-device" class="secondary">Restablecer</button><button type="submit" class="primary">Guardar</button></div><p id="edit-error" class="auth-error"></p></form></div>`); const close = () => $("#editor-modal").remove(); $("#close-editor").addEventListener("click", close); $("#editor-form").addEventListener("submit", (event) => saveKey(event, id)); $("#reset-device").addEventListener("click", () => resetDevice(id)); }
async function saveKey(event, id) { event.preventDefault(); try { await api(`/api/keys/${id}`, { method: "PATCH", body: JSON.stringify({ status: $("#edit-status").value, extraDays: Number($("#edit-days").value) }) }); $("#editor-modal").remove(); await refresh(); renderPanel(); } catch (error) { $("#edit-error").textContent = error.message; } }
async function resetDevice(id) { if (!confirm("¿Restablecer dispositivo?")) return; try { await api(`/api/keys/${id}/reset-device`, { method: "POST" }); $("#editor-modal").remove(); await refresh(); renderPanel(); } catch (error) { alert(error.message); } }
async function logout() { await api("/api/auth/logout", { method: "POST" }); sessionToken = ""; sessionStorage.removeItem("unknown_admin_session"); renderLogin(); }

boot();
