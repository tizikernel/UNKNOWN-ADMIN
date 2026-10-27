const state = { dashboard: null, keys: [], events: [], versions: [], playing: [], view: "overview", createProduct: "PROXY" };
const PRODUCTS = [
  { id: "CS2", label: "CS2" },
  { id: "ROBLOX", label: "ROBLOX" },
  { id: "PROXY", label: "PROXY" },
  { id: "FORNITE", label: "FORTNITE" },
  { id: "REMOTE", label: "REMOTE / UNKNOWN" },
];
const apiBase = String(window.UNKNOWN_ADMIN_API_BASE || "").replace(/\/$/, "");
let sessionToken = sessionStorage.getItem("unknown_admin_session") || "";
let csrfToken = sessionStorage.getItem("unknown_admin_csrf") || "";
let playingTimer = null;
let visibilityHandlerBound = false;
const $ = (selector) => document.querySelector(selector);
const fmt = (date) => date ? new Intl.DateTimeFormat("es-AR", { dateStyle: "medium" }).format(new Date(date)) : "—";
const fmtDateTime = (date) => date ? new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "medium" }).format(new Date(date)) : "—";
const escape = (value) => String(value ?? "").replace(/[&<>\"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function api(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, { ...options, credentials: "include", headers: { "Content-Type": "application/json", ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}), ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}), ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "No se pudo completar la operación.");
  return data;
}
function brand() { return `<img class="brand-image" src="/unknown-team.jpg" alt="UNKNOWN TEAM">`; }
function status(value) { return `<span class="pill ${escape(value)}">${escape(value)}</span>`; }
async function boot() { try { await api("/api/dashboard"); await refresh(); renderPanel(); startPlayingPolling(); } catch { renderLogin(); } }
async function refresh() { const [dashboard, keys, events, versions] = await Promise.all([api("/api/dashboard"), api("/api/keys"), api("/api/events"), api("/api/versions")]); state.dashboard = dashboard; state.keys = keys; state.events = events; state.versions = versions; }
async function refreshPlaying() { try { const playing = await api("/api/playing"); state.playing = Array.isArray(playing) ? playing : []; } catch { state.playing = []; } if (state.view === "overview" && $("#view")) renderView(); }
function startPlayingPolling() {
  if (!playingTimer) playingTimer = window.setInterval(() => { if (document.visibilityState === "visible") void refreshPlaying(); }, 30000);
  if (!visibilityHandlerBound) {
    document.addEventListener("visibilitychange", () => { if (!sessionToken) return; if (document.visibilityState === "visible") void refreshPlaying(); else { state.playing = []; if (state.view === "overview" && $("#view")) renderView(); } });
    visibilityHandlerBound = true;
  }
  void refreshPlaying();
}
function renderLogin() { $("#app").innerHTML = `<main class="access-page"><section class="auth-card"><div class="auth-brand">${brand()}<div><strong>UNKNOWN TEAM</strong><small>ADMINISTRACIÓN DE CLAVES</small></div></div><h1 style="font-size:22px;margin:0 0 6px">Panel de administración</h1><form id="login-form"><label class="field"><span>Contraseña</span><input id="password" type="password" autocomplete="current-password" required></label><button class="primary full" type="submit">Entrar →</button><p id="login-error" class="auth-error"></p></form></section></main>`; $("#login-form").addEventListener("submit", login); }
async function login(event) { event.preventDefault(); try { const result = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ password: $("#password").value }) }); if (result.sessionToken) { sessionToken = result.sessionToken; sessionStorage.setItem("unknown_admin_session", sessionToken); } if (result.csrfToken) { csrfToken = result.csrfToken; sessionStorage.setItem("unknown_admin_csrf", csrfToken); } $("#password").value = ""; await refresh(); renderPanel(); startPlayingPolling(); } catch (error) { $("#login-error").textContent = error.message; } }
function navItems() { return [["overview", "▦", "Resumen"], ["create", "⚿", "Crear"], ["manage", "☷", "Gestionar"], ["versions", "↻", "Versiones"], ["activity", "◉", "Actividad"], ["menu", "≡", "Menú"]]; }
function renderPanel() { $("#app").innerHTML = `<main class="shell"><aside class="sidebar"><div class="side-brand">${brand()}<div><b>UNKNOWN<br>TEAM</b><span>ADMINISTRACIÓN DE CLAVES</span></div></div><p class="side-caption">PANEL</p><nav class="side-nav">${navItems().map(([id, icon, label]) => `<button class="nav-btn ${state.view === id ? "active" : ""}" data-view="${id}"><i>${icon}</i>${label}</button>`).join("")}</nav><div class="side-profile"><div class="profile-row"><span class="avatar">U</span><div><b>Administrador</b></div></div><button id="logout" class="side-logout">↪ Cerrar sesión</button></div></aside><section class="workspace"><header class="topbar"><span class="crumb"><b>UNKNOWN TEAM</b> / ADMIN</span><span class="admin-badge">● SEGURO</span></header><div id="view"></div></section><nav class="mobile-nav">${navItems().map(([id, icon, label]) => `<button class="${state.view === id ? "active" : ""}" data-view="${id}"><i>${icon}</i>${label}</button>`).join("")}</nav></main>`; document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => { state.view = button.dataset.view; renderPanel(); })); $("#logout").addEventListener("click", logout); renderView(); }
function head(title, action = "") { return `<div class="page-head"><div><p class="eyebrow">UNKNOWN TEAM</p><h1>${title}</h1></div>${action}</div>`; }
function metric(icon, label, value, variant = "", accent = "") { return `<article class="metric ${variant}"><span class="m-icon">${icon}</span><span>${label}</span><strong class="${accent}">${value ?? 0}</strong></article>`; }
function productStats(productId) {
  const keys = state.keys.filter((key) => String(key.product || "CS2").toUpperCase() === productId);
  const now = Date.now();
  return {
    total: keys.length,
    active: keys.filter((key) => key.status === "active").length,
    bound: keys.filter((key) => Boolean(key.device_label)).length,
    expiring: keys.filter((key) => key.status === "active" && key.expires_at && new Date(key.expires_at).getTime() > now && new Date(key.expires_at).getTime() <= now + 72 * 60 * 60 * 1000).length,
  };
}
function productCard(product, mode = "open") {
  const stats = productStats(product.id);
  const live = product.id === "PROXY" ? freshPlaying("PROXY") : [];
  const selectable = mode === "select";
  const action = selectable ? "data-product-select" : "data-product-open";
  const selected = selectable && state.createProduct === product.id;
  const playing = live.length ? `<span class="playing-count">Jugando ahora · ${live.length}</span>` : "";
  return `<button type="button" class="product-card ${selected ? "selected" : ""}" ${action}="${product.id}" aria-pressed="${selected}"><span class="product-card-name">${escape(product.label)}</span><strong>${stats.total}</strong><small>${stats.active} activas · ${stats.bound} vinculadas · ${stats.expiring} por vencer</small>${playing}</button>`;
}
function freshPlaying(productId) { const now = Date.now(); return state.playing.filter((row) => { const seen = new Date(row.last_seen_at).getTime(); return row.product === productId && row.product === "PROXY" && ["com.dts.freefireth", "com.dts.freefiremax"].includes(row.game_package) && Number.isFinite(seen) && seen <= now && now - seen <= 90000; }); }
function productSection(title, description, mode = "open") {
  return `<section class="card"><div class="card-head"><div><h2>${title}</h2><p>${description}</p></div></div><div class="product-grid">${PRODUCTS.map((product) => productCard(product, mode)).join("")}</div></section>`;
}
function playingSection() {
  const rows = freshPlaying("PROXY");
  const body = rows.map((row) => `<tr><td>${row.game_package === "com.dts.freefiremax" ? "Free Fire MAX" : "Free Fire"}</td><td class="key-code">${escape(row.key_code)}</td><td>${escape(row.device_label || "—")}</td><td>${fmtDateTime(row.last_seen_at)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">No hay jugadores con heartbeat reciente.</td></tr>`;
  return `<section class="card"><div class="card-head"><div><h2>Jugando ahora · PROXY</h2><p>Se muestran señales recientes (menos de 90 segundos) de Free Fire y Free Fire MAX.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Juego</th><th>Key</th><th>Dispositivo</th><th>Última señal</th></tr></thead><tbody>${body}</tbody></table></div></section>`;
}
function renderView() { const renderers = { overview: renderOverview, create: renderCreate, manage: renderManage, versions: renderVersions, activity: renderActivity, menu: renderMenu }; $("#view").innerHTML = (renderers[state.view] || renderOverview)(); bindView(); }
function renderOverview() { const d = state.dashboard; return head("Resumen") + `<section class="grid-metrics">${metric("⚿", "Claves", d.total_keys, "", "purple-text")}${metric("✓", "Activas", d.active_keys, "green", "green-text")}${metric("◉", "Claves vinculadas", d.bound_devices, "blue")}${metric("▶", "Jugando · PROXY", freshPlaying("PROXY").length, "green", "green-text")}${metric("◷", "Próximas a vencer", d.expiring_soon, "orange")}</section>${productSection("Estadísticas por juego", "Playing solo refleja un heartbeat reciente del juego; una key activa no significa que el jugador esté conectado.")}${playingSection()}${activityCard("Actividad")}`; }
function activityCard(title) { return `<section class="card"><div class="card-head"><div><h2>${title}</h2></div></div><div class="activity">${state.events.slice(0, 8).map((event) => `<div class="activity-row"><span class="activity-ico">${event.event_type === "generated" ? "⚿" : "◉"}</span><div><b>${escape(event.event_type.replaceAll("_", " "))}${event.key_code ? `: ${escape(event.key_code)}` : ""}</b><small>${escape(event.device_label || event.source || "Sistema")}</small></div><time>${fmt(event.created_at)}</time></div>`).join("") || `<p class="empty">Sin actividad</p>`}</div></section>`; }
function renderCreate() {
  const selected = PRODUCTS.find((product) => product.id === state.createProduct) || PRODUCTS[0];
  const stats = productStats(selected.id);
  return head("Crear claves") + productSection("Elige el juego", "Cada sección muestra sus propias claves, estado y vencimientos.", "select") + `<div class="generate-grid"><section class="card"><div class="card-head"><div><h2>⚿ Generar ${escape(selected.label)}</h2><p>La generación se confirma completa o no se crea ninguna key.</p></div></div><form id="key-form" class="form-card"><input id="product" type="hidden" value="${selected.id}"><label class="field"><span>Duración</span><select id="duration"><option value="1">1 día</option><option value="7">7 días</option><option value="30" selected>30 días</option></select></label><label class="field"><span>Cantidad (1–50)</span><input id="quantity" type="number" min="1" max="50" step="1" value="1" inputmode="numeric" required></label><button class="primary full" type="submit">Generar keys →</button><p id="key-error" class="auth-error"></p></form></section><section class="card"><div class="card-head"><div><h2>Estadísticas de ${escape(selected.label)}</h2><p>Licencias de este producto</p></div></div><div class="info-list"><div class="info-line"><b>${stats.total} keys totales</b></div><div class="info-line"><b>${stats.active} keys activas</b></div><div class="info-line"><b>${stats.bound} keys vinculadas a un dispositivo</b></div><div class="info-line"><b>${stats.expiring} vencen en las próximas 72 horas</b></div></div></section></div>`;
}
function renderManage() { return head("Gestionar", `<button id="refresh" class="secondary">↻ Actualizar</button>`) + `<section class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Producto</th><th>Clave</th><th>Estado</th><th>Días</th><th>Dispositivo</th><th>Vence</th><th></th></tr></thead><tbody>${state.keys.map((key) => `<tr><td><span class="pill purple">${escape(key.product || "CS2")}</span></td><td class="key-code">${escape(key.key_code)}</td><td>${status(key.status)}</td><td>${key.duration_days}</td><td>${escape(key.device_label || "—")}</td><td>${fmt(key.expires_at)}</td><td><button class="inline-action" data-edit="${key.id}">Gestionar</button></td></tr>`).join("") || `<tr><td colspan="7" class="empty">Sin claves</td></tr>`}</tbody></table></div></section>`; }
function renderVersions() { const rows = state.versions.map((v) => `<tr><td><b>${escape(v.version)}</b></td><td>${v.version_code}</td><td>${status(v.enabled ? "activa" : "bloqueada")}</td><td>${v.minimum_supported_code}</td><td class="key-code">${escape(v.sha256 || "—")}</td><td><button class="inline-action" data-version-toggle="${v.id}" data-enabled="${v.enabled}">${v.enabled ? "Desactivar" : "Activar"}</button></td></tr>`).join("") || `<tr><td colspan="6" class="empty">Sin versiones</td></tr>`; return head("Versiones", `<button id="refresh" class="secondary">↻ Actualizar</button>`) + `<div class="generate-grid"><section class="card"><div class="card-head"><div><h2>↻ Publicar versión CS2</h2></div></div><form id="version-form" class="form-card"><label class="field"><span>Versión</span><input id="version" placeholder="1.0.1" pattern="\d+\.\d+\.\d+" required></label><label class="field"><span>Código numérico</span><input id="version-code" type="number" min="0" required></label><label class="field"><span>Código mínimo requerido</span><input id="minimum-code" type="number" min="0" value="0" required></label><label class="field"><span>URL del ejecutable</span><input id="download-url" type="url" placeholder="GitHub Release" required></label><label class="field"><span>URL del actualizador</span><input id="updater-url" type="url" required></label><label class="field"><span>SHA-256 del ejecutable</span><input id="sha256" minlength="64" maxlength="64" required></label><label class="field"><span>SHA-256 del actualizador</span><input id="updater-sha256" minlength="64" maxlength="64" required></label><label class="field"><span>Notas</span><textarea id="version-notes" maxlength="1000"></textarea></label><button class="primary full" type="submit">Publicar versión →</button><p id="version-error" class="auth-error"></p></form></section></div><section class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Versión</th><th>Código</th><th>Estado</th><th>Mínimo</th><th>SHA-256</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section>`; }
function renderActivity() { return head("Actividad", `<button id="refresh" class="secondary">↻ Actualizar</button>`) + activityCard("Registro"); }
function renderMenu() { return head("Configuración") + `<section class="card"><div class="info-list"><div class="info-line"><b>Administrador</b></div><div class="info-line"><button id="logout-main" class="secondary danger">↪ Cerrar sesión</button></div></div></section>`; }
function bindView() {
  $("#key-form")?.addEventListener("submit", createKey);
  $("#refresh")?.addEventListener("click", async () => { await refresh(); await refreshPlaying(); renderPanel(); });
  $("#version-form")?.addEventListener("submit", publishVersion);
  $("#logout-main")?.addEventListener("click", logout);
  document.querySelectorAll("[data-product-select]").forEach((button) => button.addEventListener("click", () => { state.createProduct = button.dataset.productSelect; renderView(); }));
  document.querySelectorAll("[data-product-open]").forEach((button) => button.addEventListener("click", () => { state.createProduct = button.dataset.productOpen; state.view = "create"; renderPanel(); }));
  document.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", () => openKeyEditor(button.dataset.edit)));
  document.querySelectorAll("[data-version-toggle]").forEach((button) => button.addEventListener("click", () => toggleVersion(button.dataset.versionToggle, button.dataset.enabled === "true")));
}
async function createKey(event) {
  event.preventDefault();
  const error = $("#key-error");
  error.textContent = "";
  try {
    const result = await api("/api/keys", { method: "POST", body: JSON.stringify({ product: $("#product").value, durationDays: Number($("#duration").value), quantity: Number($("#quantity").value) }) });
    const keys = Array.isArray(result) ? result : Array.isArray(result?.keys) ? result.keys : [result];
    if (!keys.length || !keys[0]?.key_code) throw new Error("No se recibió ninguna key generada.");
    await refresh();
    openResult(keys);
  } catch (error) { $("#key-error").textContent = error.message; }
}
async function publishVersion(event) { event.preventDefault(); try { await api("/api/versions", { method: "POST", body: JSON.stringify({ version: $("#version").value, versionCode: Number($("#version-code").value), minimumSupportedCode: Number($("#minimum-code").value), downloadUrl: $("#download-url").value, updaterUrl: $("#updater-url").value, sha256: $("#sha256").value, updaterSha256: $("#updater-sha256").value, notes: $("#version-notes").value }) }); await refresh(); renderPanel(); } catch (error) { $("#version-error").textContent = error.message; } }
async function toggleVersion(id, enabled) { if (!confirm(`${enabled ? "¿Desactivar" : "¿Activar"} esta versión?`)) return; try { await api(`/api/versions/${id}`, { method: "PATCH", body: JSON.stringify({ enabled: !enabled }) }); await refresh(); renderPanel(); } catch (error) { alert(error.message); } }
function closeButton(id) { return `<button type="button" id="${id}" aria-label="Cerrar" style="position:absolute;right:15px;top:14px;width:29px;height:29px;border:1px solid #704694;border-radius:7px;background:#110d17;color:#f5eaff;font-size:20px;line-height:1">×</button>`; }
function openResult(keys) {
  const generated = Array.isArray(keys) ? keys : [keys];
  const codes = generated.map((key) => key.key_code).filter(Boolean);
  const rows = Math.min(Math.max(codes.length, 3), 12);
  $("#app").insertAdjacentHTML("beforeend", `<div class="modal" id="result-modal"><div class="modal-box" style="position:relative">${closeButton("close-result")}<p class="eyebrow">${codes.length} ${codes.length === 1 ? "CLAVE CREADA" : "CLAVES CREADAS"}</p><div class="key-result"><label class="field"><span>Códigos generados (copiables)</span><textarea id="generated-keys" class="generated-keys" rows="${rows}" readonly>${escape(codes.join("\n"))}</textarea></label><small>Vencimiento: ${fmt(generated[0]?.expires_at)}</small></div><div class="modal-actions"><button class="secondary" id="copy-keys">Copiar ${codes.length === 1 ? "key" : "todas"}</button><button class="primary" id="done-result">Listo</button></div><p id="copy-status" class="auth-error"></p></div></div>`);
  const close = () => { $("#result-modal").remove(); state.view = "manage"; renderPanel(); };
  $("#close-result").addEventListener("click", close);
  $("#done-result").addEventListener("click", close);
  $("#copy-keys").addEventListener("click", async () => { try { await navigator.clipboard.writeText(codes.join("\n")); $("#copy-status").textContent = `${codes.length} ${codes.length === 1 ? "key copiada" : "keys copiadas"}.`; } catch { $("#copy-status").textContent = "No se pudo copiar automáticamente."; } });
}
function openKeyEditor(id) { const key = state.keys.find((item) => item.id === id); if (!key) return; $("#app").insertAdjacentHTML("beforeend", `<div class="modal" id="editor-modal"><form class="modal-box" id="editor-form" style="position:relative">${closeButton("close-editor")}<p class="eyebrow">CLAVE</p><h2>${escape(key.key_code)}</h2><label class="field"><span>Estado</span><select id="edit-status"><option value="active" ${key.status === "active" ? "selected" : ""}>Activa</option><option value="suspended" ${key.status === "suspended" ? "selected" : ""}>Suspendida</option><option value="revoked" ${key.status === "revoked" ? "selected" : ""}>Revocada</option></select></label><label class="field"><span>Agregar días</span><input id="edit-days" type="number" min="0" max="3650" value="0"></label><div class="modal-actions"><button type="button" id="reset-device" class="secondary">Restablecer</button><button type="submit" class="primary">Guardar</button></div><p id="edit-error" class="auth-error"></p></form></div>`); const close = () => $("#editor-modal").remove(); $("#close-editor").addEventListener("click", close); $("#editor-form").addEventListener("submit", (event) => saveKey(event, id)); $("#reset-device").addEventListener("click", () => resetDevice(id)); }
async function saveKey(event, id) { event.preventDefault(); try { await api(`/api/keys/${id}`, { method: "PATCH", body: JSON.stringify({ status: $("#edit-status").value, extraDays: Number($("#edit-days").value) }) }); $("#editor-modal").remove(); await refresh(); renderPanel(); } catch (error) { $("#edit-error").textContent = error.message; } }
async function resetDevice(id) { if (!confirm("¿Restablecer dispositivo?")) return; try { await api(`/api/keys/${id}/reset-device`, { method: "POST" }); $("#editor-modal").remove(); await refresh(); renderPanel(); } catch (error) { alert(error.message); } }
async function logout() { await api("/api/auth/logout", { method: "POST" }); if (playingTimer) window.clearInterval(playingTimer); playingTimer = null; state.playing = []; sessionToken = ""; csrfToken = ""; sessionStorage.removeItem("unknown_admin_session"); sessionStorage.removeItem("unknown_admin_csrf"); renderLogin(); }
boot();
