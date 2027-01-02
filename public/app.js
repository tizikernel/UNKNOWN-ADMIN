const state = { dashboard: null, keys: [], events: [], versions: [], stats: null, user: null, panelUsers: { reseller: [], owner_delegate: [] }, activeView: "overview" };
const PRODUCTS = [
  { id: "CS2", label: "CS2" },
  { id: "ROBLOX", label: "ROBLOX" },
  { id: "PROXY", label: "PROXY" },
  { id: "FORNITE", label: "Fortnite" },
  { id: "REMOTE", label: "REMOTE" },
];
const apiBase = String(window.UNKNOWN_ADMIN_API_BASE || "").replace(/\/$/, "");
let sessionToken = sessionStorage.getItem("unknown_admin_session") || "";
let csrfToken = sessionStorage.getItem("unknown_admin_csrf") || "";
let isAuthenticated = false;
const $ = (selector) => document.querySelector(selector);
const byId = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(date);
};
const toList = (value, property) => Array.isArray(value) ? value : (Array.isArray(value?.[property]) ? value[property] : []);
const hasPermission = (permission) => state.user?.role === "owner" || (state.user?.role === "owner_delegate" && Array.isArray(state.user.permissions) && state.user.permissions.includes(permission));
const canManageUsers = () => state.user?.role === "owner";

async function api(path, options = {}) {
  const headers = { Accept: "application/json", ...(options.headers || {}) };
  if (options.body !== undefined && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
  if (csrfToken) headers["X-CSRF-Token"] = csrfToken;
  const response = await fetch(`${apiBase}${path}`, { ...options, credentials: "include", headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || data.message || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

function setTokens(session = {}) {
  if (typeof session.sessionToken === "string" && session.sessionToken) {
    sessionToken = session.sessionToken;
    sessionStorage.setItem("unknown_admin_session", sessionToken);
  }
  if (typeof session.csrfToken === "string" && session.csrfToken) {
    csrfToken = session.csrfToken;
    sessionStorage.setItem("unknown_admin_csrf", csrfToken);
  }
}

function clearTokens() {
  sessionToken = "";
  csrfToken = "";
  sessionStorage.removeItem("unknown_admin_session");
  sessionStorage.removeItem("unknown_admin_csrf");
}

function setAuthenticated(value) {
  isAuthenticated = Boolean(value);
  document.body.classList.toggle("is-authenticated", isAuthenticated);
  if (!isAuthenticated) state.user = null;
  byId("login-screen")?.classList.toggle("hidden", isAuthenticated);
  byId("dashboard")?.classList.toggle("hidden", !isAuthenticated);
  const loginButton = byId("btn-login-trigger");
  if (loginButton) loginButton.textContent = isAuthenticated ? "SIGN OUT" : "SIGN IN";
  const dashboardButton = byId("btn-open-dashboard");
  if (dashboardButton?.firstElementChild) dashboardButton.firstElementChild.textContent = isAuthenticated ? "OPEN DASHBOARD" : "DASHBOARD";
  applyRoleVisibility();
  if (!isAuthenticated) closeDashboardMenu();
}

function showToast(message, type = "info") {
  const container = byId("toast-container");
  if (!container) return;
  const toast = document.createElement("div");
  const palette = {
    success: "border-emerald-500/30 text-emerald-300 bg-emerald-950/90",
    error: "border-red-500/30 text-red-300 bg-red-950/90",
    info: "border-white/20 text-white bg-zinc-900/95",
  };
  toast.className = `pointer-events-auto flex items-center gap-3 px-5 py-3.5 rounded-2xl border backdrop-blur-xl shadow-2xl min-w-[260px] max-w-md ${palette[type] || palette.info}`;
  const text = document.createElement("span");
  text.className = "text-sm font-bold flex-1";
  text.textContent = String(message || "");
  const close = document.createElement("button");
  close.type = "button";
  close.className = "p-1 hover:opacity-70 text-current";
  close.setAttribute("aria-label", "Dismiss notification");
  close.textContent = "×";
  close.addEventListener("click", () => toast.remove());
  toast.append(text, close);
  container.appendChild(toast);
  window.setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateX(20px)";
    window.setTimeout(() => toast.remove(), 300);
  }, 4200);
}

function openModal(id) {
  const modal = byId(id);
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("role", "dialog");
}
function closeModal(id) {
  const modal = byId(id);
  if (!modal) return;
  modal.classList.add("hidden");
  modal.removeAttribute("aria-modal");
  modal.removeAttribute("role");
}
function showLoginScreen() {
  if (isAuthenticated) return openDashboard();
  const error = byId("login-error");
  if (error) error.textContent = "";
  const screen = byId("login-screen");
  screen?.classList.remove("hidden");
  screen?.scrollIntoView({ behavior: "smooth", block: "center" });
  window.setTimeout(() => byId("login-password")?.focus(), 30);
}
function openDashboard() {
  if (!isAuthenticated) return showLoginScreen();
  const dashboard = byId("dashboard");
  dashboard?.classList.remove("hidden");
  switchDashboardView(preferredDashboardView(), false);
  dashboard?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function bindUi() {
  document.querySelectorAll('[data-action="open-dashboard"]').forEach((button) => button.addEventListener("click", openDashboard));
  byId("btn-login-trigger")?.addEventListener("click", () => isAuthenticated ? logout() : showLoginScreen());
  byId("btn-refresh-dashboard")?.addEventListener("click", () => refreshDashboardData());
  byId("btn-open-keygen")?.addEventListener("click", () => isAuthenticated ? openModal("modal-keygen") : showLoginScreen());
  byId("btn-open-version")?.addEventListener("click", () => isAuthenticated ? openModal("modal-version") : showLoginScreen());
  byId("btn-menu-toggle")?.addEventListener("click", openDashboardMenu);
  byId("btn-menu-close")?.addEventListener("click", closeDashboardMenu);
  byId("dashboard-menu-backdrop")?.addEventListener("click", closeDashboardMenu);
  byId("form-login")?.addEventListener("submit", login);
  byId("form-keygen")?.addEventListener("submit", generateKeys);
  byId("form-version")?.addEventListener("submit", publishVersion);
  byId("form-create-reseller")?.addEventListener("submit", (event) => createPanelUser(event, "reseller"));
  byId("form-create-owner-delegate")?.addEventListener("submit", (event) => createPanelUser(event, "owner_delegate"));
  byId("license-search")?.addEventListener("input", filterKeys);
  document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => switchDashboardView(button.dataset.view)));
  document.querySelectorAll("[data-close-modal]").forEach((button) => button.addEventListener("click", () => closeModal(button.dataset.closeModal)));
  document.querySelectorAll('a[href="#dashboard"]').forEach((link) => link.addEventListener("click", (event) => {
    if (!isAuthenticated) { event.preventDefault(); showLoginScreen(); }
  }));
  ["modal-keygen", "modal-version"].forEach((id) => byId(id)?.addEventListener("click", (event) => {
    if (event.target === byId(id)) closeModal(id);
  }));
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    ["modal-keygen", "modal-version"].forEach((id) => closeModal(id));
    closeDashboardMenu();
  });
  document.addEventListener("click", handleDelegatedClick);
  document.addEventListener("submit", handleDelegatedSubmit);
}

function handleDelegatedClick(event) {
  const toggleUser = event.target.closest("[data-user-toggle]");
  if (toggleUser) { updatePanelUser(toggleUser.dataset.userToggle, { active: toggleUser.dataset.active !== "true" }); return; }
  const editUser = event.target.closest("[data-user-edit]");
  if (editUser) { byId(`user-editor-${editUser.dataset.userEdit}`)?.classList.toggle("hidden"); return; }
  const copyButton = event.target.closest("[data-copy-key]");
  if (copyButton) { copyKey(copyButton.dataset.copyKey); return; }
  const manageButton = event.target.closest("[data-manage-key]");
  if (manageButton) { openKeyEditor(manageButton.dataset.manageKey); return; }
  const resetButton = event.target.closest("[data-reset-key]");
  if (resetButton) { resetDeviceById(resetButton.dataset.resetKey); return; }
  const versionButton = event.target.closest("[data-version-toggle]");
  if (versionButton) toggleVersion(versionButton.dataset.versionToggle, versionButton.dataset.enabled === "true");
}

function handleDelegatedSubmit(event) {
  const form = event.target.closest("form[data-user-editor]");
  if (!form) return;
  event.preventDefault();
  const patch = {};
  if (form.dataset.accountType === "owner_delegate") {
    patch.permissions = Array.from(form.querySelectorAll('input[name="permissions"]:checked')).map((input) => input.value);
  }
  const password = form.elements.namedItem("password")?.value || "";
  if (password) patch.password = password;
  if (!Object.keys(patch).length) return showToast("Escribe una nueva contraseña antes de guardar.", "error");
  updatePanelUser(form.dataset.userEditor, patch);
}

async function boot() {
  bindUi();
  const year = byId("current-year");
  if (year) year.textContent = String(new Date().getFullYear());
  initParticleCanvas();
  await checkServerStatus();
  try {
    const session = await api("/api/auth/session");
    setTokens(session);
    state.user = { username: session.username || "UNKNOWN TEAM Admin", role: session.role || "owner", permissions: toList(session.permissions) };
    setAuthenticated(true);
    await refreshDashboardData({ quiet: true });
    switchDashboardView(preferredDashboardView(), false);
  } catch {
    clearTokens();
    setAuthenticated(false);
  }
}

async function checkServerStatus() {
  const pill = byId("server-status-pill");
  const label = byId("server-status-text");
  try {
    const response = await fetch(`${apiBase}/api/health`, { headers: { Accept: "application/json" }, credentials: "same-origin" });
    if (!response.ok) throw new Error("API unavailable");
    if (label) label.textContent = "API Online";
    pill?.classList.remove("hidden");
  } catch {
    if (label) label.textContent = "API Unavailable";
    pill?.classList.remove("hidden");
    pill?.classList.remove("text-emerald-400", "bg-emerald-500/10", "border-emerald-500/30");
    pill?.classList.add("text-red-400", "bg-red-500/10", "border-red-500/30");
  }
}

async function login(event) {
  event.preventDefault();
  const errorNode = byId("login-error");
  if (errorNode) errorNode.textContent = "";
  const password = byId("login-password")?.value || "";
  const username = byId("login-username")?.value.trim() || "UNKNOWN TEAM Admin";
  try {
    const result = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ username, password }) });
    setTokens(result);
    if (!sessionToken && !result.csrfToken) throw new Error("The server did not return an authenticated session.");
    state.user = { username: result.username || username, role: result.role || "owner", permissions: toList(result.permissions) };
    if (byId("login-password")) byId("login-password").value = "";
    setAuthenticated(true);
    const loaded = await refreshDashboardData({ quiet: true });
    openDashboard();
    if (loaded === false) showToast("Signed in, but some authorized panel data could not be loaded.", "error");
    showToast("Signed in to UNKNOWN TEAM.", "success");
  } catch (error) {
    if (errorNode) errorNode.textContent = error.message;
    else showToast(error.message, "error");
  }
}

async function logout() {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } catch (error) {
    if (error.status !== 401) showToast(error.message, "error");
  } finally {
    clearTokens();
    setAuthenticated(false);
    closeModal("modal-keygen");
    closeModal("modal-version");
    window.scrollTo({ top: 0, behavior: "smooth" });
    showToast("Signed out.", "info");
  }
}

async function refreshDashboardData({ quiet = false } = {}) {
  if (!isAuthenticated) return;
  const requests = [];
  if (hasPermission("dashboard.view")) requests.push(["dashboard", "/api/dashboard"]);
  if (hasPermission("keys.view")) requests.push(["keys", "/api/keys"]);
  if (hasPermission("activity.view")) requests.push(["events", "/api/events?limit=100"]);
  if (hasPermission("versions.view")) requests.push(["versions", "/api/versions"]);
  if (hasPermission("stats.view")) requests.push(["stats", "/api/stats"]);
  const results = await Promise.allSettled(requests.map(([, path]) => api(path)));
  let failed = false;
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    const [key] = requests[index];
    if (result.status === "fulfilled") {
      if (key === "keys") state.keys = toList(result.value, "keys");
      else if (key === "events") state.events = toList(result.value, "events");
      else if (key === "versions") state.versions = toList(result.value, "versions");
      else state[key] = result.value;
      continue;
    }
    failed = true;
    if (result.reason?.status === 401) {
      clearTokens();
      setAuthenticated(false);
      if (!quiet) showLoginScreen();
      return false;
    }
    if (!quiet && result.reason?.status !== 403) showToast(result.reason?.message || "Could not load panel data.", "error");
  }
  renderDashboardData();
  return !failed;
}

function renderDashboardData() {
  const data = state.dashboard || {};
  const value = (id, field) => { const node = byId(id); if (node) node.textContent = hasPermission("dashboard.view") ? String(data[field] ?? 0) : "—"; };
  value("stat-total-keys", "total_keys");
  value("stat-active-keys", "active_keys");
  value("stat-hwid-locked", "bound_devices");
  value("stat-expiring-soon", "expiring_soon");
  renderKeysTable(state.keys);
  renderVersionsTable();
  renderProducts();
  renderActivity();
  renderCharts();
}

function keyProductStats(productId) {
  const keys = state.keys.filter((key) => String(key.product || "").toUpperCase() === productId);
  const now = Date.now();
  return {
    total: keys.length,
    active: keys.filter((key) => key.status === "active").length,
    bound: keys.filter((key) => Boolean(key.device_label)).length,
    expiring: keys.filter((key) => key.status === "active" && key.expires_at && new Date(key.expires_at).getTime() > now && new Date(key.expires_at).getTime() <= now + 72 * 60 * 60 * 1000).length,
  };
}

function renderKeysTable(list = state.keys) {
  const body = byId("licenses-table-body");
  const count = byId("license-count-display");
  if (!body) return;
  if (count) count.textContent = String(list.length);
  if (!list.length) {
    body.innerHTML = '<tr><td colspan="7" class="py-6 text-center text-zinc-500">No keys found.</td></tr>';
    return;
  }
  body.innerHTML = list.map((key) => {
    const status = String(key.status || "unknown").toLowerCase();
    const badge = status === "active" ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30" : status === "suspended" ? "bg-amber-500/10 text-amber-300 border border-amber-500/30" : "bg-red-500/10 text-red-400 border border-red-500/30";
    const id = escapeHtml(key.id);
    const code = escapeHtml(key.key_code);
    const product = escapeHtml(key.product || "—");
    const duration = Number.isFinite(Number(key.duration_days)) ? `${escapeHtml(key.duration_days)} days` : "—";
    const device = escapeHtml(key.device_label || "Unbound");
    return `<tr class="hover:bg-white/[0.02] transition-colors">
      <td class="py-3.5 px-4"><span class="font-bold text-white">${code}</span><button type="button" data-copy-key="${code}" title="Copy key" class="ml-2 text-zinc-500 hover:text-white">Copy</button></td>
      <td class="py-3.5 px-4 text-zinc-300">${product}</td>
      <td class="py-3.5 px-4 text-zinc-300">${duration}</td>
      <td class="py-3.5 px-4"><span class="px-2 py-0.5 rounded text-[10px] font-bold ${badge}">${escapeHtml(status)}</span></td>
      <td class="py-3.5 px-4 text-zinc-400">${device}</td>
      <td class="py-3.5 px-4 text-zinc-500">${formatDate(key.expires_at)}</td>
      <td class="py-3.5 px-4 text-right space-x-2">${hasPermission("keys.reset_device") ? `<button type="button" data-reset-key="${id}" class="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[10px] text-zinc-300 font-bold border border-white/10">Reset Device</button>` : ""}${hasPermission("keys.manage") ? `<button type="button" data-manage-key="${id}" class="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[10px] font-bold text-zinc-300 border border-white/10">Manage</button>` : ""}</td>
    </tr>`;
  }).join("");
}

function filterKeys() {
  const query = String(byId("license-search")?.value || "").trim().toLowerCase();
  const filtered = state.keys.filter((key) => [key.key_code, key.device_label, key.product, key.status].some((value) => String(value || "").toLowerCase().includes(query)));
  renderKeysTable(filtered);
}

function renderVersionsTable() {
  const body = byId("versions-table-body");
  if (!body) return;
  if (!state.versions.length) {
    body.innerHTML = '<tr><td colspan="6" class="py-6 text-center text-zinc-500">No versions published.</td></tr>';
    return;
  }
  body.innerHTML = state.versions.map((version) => {
    const enabled = Boolean(version.enabled);
    return `<tr class="hover:bg-white/[0.02]">
      <td class="py-3.5 px-4 font-bold text-white">${escapeHtml(version.version)}</td>
      <td class="py-3.5 px-4 text-zinc-300">${escapeHtml(version.version_code)}</td>
      <td class="py-3.5 px-4"><span class="px-2 py-0.5 rounded text-[10px] font-bold ${enabled ? "bg-emerald-500/10 text-emerald-400" : "bg-zinc-800 text-zinc-400"}">${enabled ? "Enabled" : "Disabled"}</span></td>
      <td class="py-3.5 px-4 text-zinc-300">${escapeHtml(version.minimum_supported_code ?? 0)}</td>
      <td class="py-3.5 px-4 text-zinc-400" title="${escapeHtml(version.sha256 || "")}">${escapeHtml(version.sha256 ? `${String(version.sha256).slice(0, 16)}…` : "—")}</td>
      <td class="py-3.5 px-4 text-right">${hasPermission("versions.manage") ? `<button type="button" data-version-toggle="${escapeHtml(version.id)}" data-enabled="${enabled}" class="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[10px] font-bold text-zinc-300 border border-white/10">${enabled ? "Disable" : "Enable"}</button>` : "—"}</td>
    </tr>`;
  }).join("");
}

function renderProducts() {
  const container = byId("apps-card-container");
  if (!container) return;
  container.innerHTML = PRODUCTS.map((product) => {
    const stats = keyProductStats(product.id);
    const display = (value) => hasPermission("keys.view") ? String(value) : "—";
    return `<article class="gaming-card p-6 rounded-2xl border border-white/10">
      <div class="flex items-center justify-between mb-4"><h4 class="text-base font-black text-white">${escapeHtml(product.label)}</h4><span class="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 text-[10px] font-bold">SUPPORTED</span></div>
      <div class="grid grid-cols-2 gap-3 text-xs font-mono text-zinc-400">
        <div><span class="text-zinc-600">Total keys:</span> ${display(stats.total)}</div><div><span class="text-zinc-600">Active:</span> ${display(stats.active)}</div>
        <div><span class="text-zinc-600">Bound:</span> ${display(stats.bound)}</div><div><span class="text-zinc-600">Expiring ≤72h:</span> ${display(stats.expiring)}</div>
      </div>
    </article>`;
  }).join("");
}

function renderActivity() {
  const body = byId("logs-table-body");
  if (!body) return;
  if (!state.events.length) {
    body.innerHTML = '<tr><td colspan="4" class="py-6 text-center text-zinc-500">No recent activity.</td></tr>';
    return;
  }
  body.innerHTML = state.events.map((event) => `<tr class="hover:bg-white/[0.02]">
    <td class="py-3.5 px-4 text-zinc-500">${formatDate(event.created_at)}</td>
    <td class="py-3.5 px-4 font-bold text-white">${escapeHtml(String(event.event_type || "event").replaceAll("_", " "))}</td>
    <td class="py-3.5 px-4 text-zinc-300">${escapeHtml(event.key_code || "—")}</td>
    <td class="py-3.5 px-4 text-zinc-500">${escapeHtml(event.device_label || event.source || event.product || "—")}</td>
  </tr>`).join("");
}

const VIEW_CONFIG = {
  overview: { id: "dashboard-page-overview", title: "UNKNOWN TEAM Dashboard", permission: "dashboard.view" },
  licenses: { id: "dashboard-page-licenses", title: "Licencias", permissions: ["keys.view", "keys.create", "keys.manage", "keys.reset_device"] },
  stats: { id: "dashboard-page-stats", title: "Estadísticas y gráficos", permission: "stats.view" },
  resellers: { id: "dashboard-page-resellers", title: "Revendedores", ownerOnly: true },
  "owner-access": { id: "dashboard-page-owner-access", title: "Accesos Owner", ownerOnly: true },
  versions: { id: "dashboard-page-versions", title: "Versiones", permissions: ["versions.view", "versions.manage"] },
  products: { id: "dashboard-page-products", title: "Productos", permission: "products.view" },
  activity: { id: "dashboard-page-activity", title: "Actividad", permission: "activity.view" },
};

const PANEL_PERMISSIONS = [
  ["dashboard.view", "Ver panel y métricas"], ["stats.view", "Ver estadísticas y gráficos"],
  ["keys.view", "Ver licencias"], ["keys.create", "Crear licencias"], ["keys.manage", "Modificar licencias"],
  ["keys.reset_device", "Restablecer dispositivos"], ["activity.view", "Ver actividad"],
  ["versions.view", "Ver versiones"], ["versions.manage", "Publicar/administrar versiones"],
  ["products.view", "Ver productos"],
];

function applyRoleVisibility() {
  document.querySelectorAll("[data-permission]").forEach((element) => {
    const requested = String(element.dataset.permission || "").split(/[\s,|]+/).filter(Boolean);
    const alternate = element.dataset.view === "licenses" ? ["keys.create", "keys.manage", "keys.reset_device"] : element.dataset.view === "versions" ? ["versions.manage"] : [];
    element.classList.toggle("hidden", !requested.concat(alternate).some(hasPermission));
  });
  document.querySelectorAll('[data-owner-only="true"]').forEach((element) => {
    element.classList.toggle("hidden", !canManageUsers());
  });
  const menuToggle = byId("btn-menu-toggle");
  const hasMenuItem = Array.from(document.querySelectorAll("#dashboard-menu [data-view]")).some((item) => !item.classList.contains("hidden"));
  menuToggle?.classList.toggle("hidden", !isAuthenticated || !hasMenuItem);
  byId("btn-refresh-dashboard")?.classList.toggle("hidden", !isAuthenticated || state.user?.role === "reseller");
  const label = byId("panel-account-label");
  if (label) label.textContent = isAuthenticated ? `${state.user?.username || "UNKNOWN TEAM Admin"} · ${state.user?.role === "owner" ? "Owner" : state.user?.role === "reseller" ? "Revendedor" : "Acceso delegado"}` : "";
  const heading = document.querySelector("#dashboard-menu h3");
  if (heading) heading.textContent = state.user?.role === "owner" ? "Menú Owner" : "Menú de acceso";
}

function openDashboardMenu() {
  if (!isAuthenticated) return showLoginScreen();
  const menu = byId("dashboard-menu"), backdrop = byId("dashboard-menu-backdrop");
  menu?.classList.remove("hidden"); backdrop?.classList.remove("hidden");
  byId("btn-menu-toggle")?.setAttribute("aria-expanded", "true");
  byId("btn-menu-close")?.focus();
}

function closeDashboardMenu() {
  byId("dashboard-menu")?.classList.add("hidden");
  byId("dashboard-menu-backdrop")?.classList.add("hidden");
  byId("btn-menu-toggle")?.setAttribute("aria-expanded", "false");
}

function ensureMessagePage(id, title, message) {
  let page = byId(id);
  if (page) return page;
  const root = byId("dashboard")?.firstElementChild;
  if (!root) return null;
  page = document.createElement("section");
  page.id = id;
  page.className = "dashboard-page hidden mt-6";
  const card = document.createElement("div");
  card.className = "gaming-card rounded-2xl border border-white/10 p-6 md:p-10";
  const heading = document.createElement("h3");
  heading.className = "text-xl font-black text-white";
  heading.textContent = title;
  const text = document.createElement("p");
  text.className = "mt-3 max-w-2xl text-sm leading-6 text-zinc-400";
  text.textContent = message;
  card.append(heading, text);
  page.appendChild(card);
  root.appendChild(page);
  return page;
}

function preferredDashboardView() {
  if (state.user?.role === "reseller") return "reseller-hold";
  for (const [view, config] of Object.entries(VIEW_CONFIG)) {
    if ((config.ownerOnly && canManageUsers()) || (!config.ownerOnly && (config.permissions || [config.permission]).some(hasPermission))) return view;
  }
  return "no-access";
}

function switchDashboardView(view, scroll = true) {
  if (!isAuthenticated) return showLoginScreen();
  let page, title;
  if (view === "reseller-hold") {
    page = ensureMessagePage("dashboard-page-reseller-hold", "Portal de revendedores", "Esta cuenta ya está creada y activa. El futuro portal de revendedores todavía no forma parte del panel Owner, por lo que esta sesión no puede acceder a licencias ni a herramientas administrativas.");
    title = "Portal de revendedores";
  } else if (view === "no-access") {
    page = ensureMessagePage("dashboard-page-no-access", "Sin permisos asignados", "El Owner todavía no ha habilitado secciones para esta cuenta. Solicita que seleccione los permisos que necesitas.");
    title = "Acceso limitado";
  } else {
    const config = VIEW_CONFIG[view];
    if (!config || (config.ownerOnly ? !canManageUsers() : !(config.permissions || [config.permission]).some(hasPermission))) {
      showToast("Tu cuenta no tiene permiso para abrir esta sección.", "error");
      return;
    }
    page = byId(config.id);
    title = config.title;
  }
  if (!page) return;
  document.querySelectorAll("#dashboard .dashboard-page").forEach((node) => node.classList.add("hidden"));
  page.classList.remove("hidden");
  state.activeView = view;
  const titleNode = byId("dashboard-view-title");
  if (titleNode) titleNode.textContent = title;
  document.querySelectorAll("#dashboard-menu [data-view]").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  closeDashboardMenu();
  if (view === "resellers") loadPanelUsers("reseller");
  if (view === "owner-access") loadPanelUsers("owner_delegate");
  if (view === "stats" && !state.stats && hasPermission("stats.view")) refreshDashboardData({ quiet: true });
  if (scroll) byId("dashboard")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function drawBarChart(containerId, rows, categoryKey, series) {
  const container = byId(containerId);
  if (!container) return;
  if (!Array.isArray(rows) || rows.length === 0) {
    container.innerHTML = '<p class="py-10 text-center text-sm text-zinc-500">No hay datos suficientes para graficar.</p>';
    return;
  }
  const width = 900, height = 250, top = 18, bottom = 42, left = 38, right = 10;
  const chartHeight = height - top - bottom, chartWidth = width - left - right;
  const maxValue = Math.max(1, ...rows.flatMap((row) => series.map((item) => Number(row?.[item.key]) || 0)));
  const groupWidth = chartWidth / rows.length;
  const barGap = Math.max(1, Math.min(5, groupWidth * 0.05));
  const barWidth = Math.max(2, Math.min(18, (groupWidth * 0.72 - barGap * (series.length - 1)) / series.length));
  const bars = rows.map((row, index) => series.map((item, seriesIndex) => {
    const value = Math.max(0, Number(row?.[item.key]) || 0);
    const barHeight = chartHeight * value / maxValue;
    const x = left + index * groupWidth + (groupWidth - (series.length * barWidth + (series.length - 1) * barGap)) / 2 + seriesIndex * (barWidth + barGap);
    const y = top + chartHeight - barHeight;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${Math.max(1, barHeight).toFixed(1)}" rx="2" fill="${item.color}"><title>${escapeHtml(row?.[categoryKey] ?? "")} · ${escapeHtml(item.label)}: ${value}</title></rect>`;
  }).join("")).join("");
  const grid = Array.from({ length: 4 }, (_, index) => {
    const y = top + chartHeight * index / 3;
    const value = Math.round(maxValue * (3 - index) / 3);
    return `<line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" stroke="rgba(255,255,255,.09)"/><text x="${left - 7}" y="${y + 4}" fill="#71717a" font-size="10" text-anchor="end">${value}</text>`;
  }).join("");
  const labels = rows.map((row, index) => {
    const raw = String(row?.[categoryKey] ?? "");
    const label = raw.length > 10 ? raw.slice(5) : raw;
    return `<text x="${left + index * groupWidth + groupWidth / 2}" y="${height - 14}" fill="#a1a1aa" font-size="10" text-anchor="middle">${escapeHtml(label)}</text>`;
  }).join("");
  const legend = series.map((item) => `<span class="chart-legend-item"><i style="background:${item.color}"></i>${escapeHtml(item.label)}</span>`).join("");
  container.innerHTML = `<div class="chart-scroll"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Gráfico de barras">${grid}${bars}${labels}</svg></div><div class="chart-legend">${legend}</div>`;
}

function renderCharts() {
  const stats = state.stats || {};
  const activity = toList(stats.daily_activity);
  const products = toList(stats.products);
  const statuses = toList(stats.statuses);
  const activitySeries = [
    { key: "generated", label: "Generadas", color: "#4ade80" },
    { key: "activated", label: "Activadas", color: "#22d3ee" },
    { key: "validated", label: "Validadas", color: "#a78bfa" },
    { key: "resets", label: "Restablecimientos", color: "#fbbf24" },
  ];
  const productSeries = [{ key: "total", label: "Total", color: "#4ade80" }];
  const statusRows = statuses.map((item) => ({ ...item, label: item.status }));
  const statusSeries = [{ key: "count", label: "Claves", color: "#22d3ee" }];
  drawBarChart("chart-overview-activity", activity.slice(-14), "date", activitySeries);
  drawBarChart("chart-daily-activity", activity.slice(-14), "date", activitySeries);
  drawBarChart("chart-overview-products", products, "product", productSeries);
  drawBarChart("chart-products", products, "product", productSeries);
  drawBarChart("chart-statuses", statusRows, "label", statusSeries);
}

async function loadPanelUsers(type) {
  if (!canManageUsers()) return;
  const container = byId(type === "reseller" ? "reseller-users-list" : "owner-users-list");
  if (container) container.innerHTML = '<p class="text-zinc-500 text-sm">Cargando cuentas...</p>';
  try {
    const result = await api(`/api/panel-users?type=${encodeURIComponent(type)}`);
    state.panelUsers[type] = toList(result, "users");
    renderPanelUsers(type);
  } catch (error) {
    if (container) container.innerHTML = `<p class="text-red-400 text-sm">${escapeHtml(error.message)}</p>`;
    if (error.status === 401) { clearTokens(); setAuthenticated(false); showLoginScreen(); }
    else showToast(error.message, "error");
  }
}

function renderPanelUsers(type) {
  const container = byId(type === "reseller" ? "reseller-users-list" : "owner-users-list");
  if (!container) return;
  const users = state.panelUsers[type] || [];
  if (!users.length) {
    container.innerHTML = '<p class="text-zinc-500 text-sm">Todavía no hay cuentas creadas.</p>';
    return;
  }
  container.innerHTML = users.map((user) => {
    const id = escapeHtml(user.id);
    const permissions = new Set(toList(user.permissions));
    const permissionSummary = type === "owner_delegate"
      ? PANEL_PERMISSIONS.filter(([key]) => permissions.has(key)).map(([, label]) => label).join(" · ") || "Sin permisos asignados"
      : "Sin acceso a datos ni herramientas Owner";
    const permissionEditor = type === "owner_delegate" ? `<fieldset class="mt-4"><legend class="mb-2 text-[10px] font-black uppercase tracking-wider text-zinc-400">Permisos concedidos</legend><div class="permission-grid">${PANEL_PERMISSIONS.map(([key, label]) => `<label><input type="checkbox" name="permissions" value="${key}" ${permissions.has(key) ? "checked" : ""}/>${escapeHtml(label)}</label>`).join("")}</div></fieldset>` : "";
    return `<article class="account-card rounded-2xl border border-white/10 bg-black/20 p-4 md:p-5">
      <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div class="min-w-0"><div class="flex flex-wrap items-center gap-2"><h5 class="break-all text-sm font-black text-white">${escapeHtml(user.username)}</h5><span class="rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase ${user.active ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" : "border-red-500/30 bg-red-500/10 text-red-300"}">${user.active ? "Activa" : "Desactivada"}</span></div><p class="mt-2 text-xs leading-5 text-zinc-400">${escapeHtml(permissionSummary)}</p><p class="mt-2 text-[10px] text-zinc-600">Creada: ${escapeHtml(formatDate(user.created_at))}</p></div>
        <div class="flex shrink-0 gap-2"><button type="button" data-user-edit="${id}" class="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-[10px] font-bold text-zinc-200 hover:bg-white/10">Editar</button><button type="button" data-user-toggle="${id}" data-active="${Boolean(user.active)}" class="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-[10px] font-bold text-zinc-200 hover:bg-white/10">${user.active ? "Desactivar" : "Activar"}</button></div>
      </div>
      <form id="user-editor-${id}" data-user-editor="${id}" data-account-type="${type}" class="hidden mt-4 border-t border-white/10 pt-4">
        ${permissionEditor}
        <label class="account-field mt-4">${type === "reseller" ? "Nueva contraseña (obligatoria para cambiar)" : "Nueva contraseña (opcional)"}<input name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" placeholder="Deja vacío para conservar la actual"/></label>
        <button type="submit" class="mt-4 rounded-xl btn-secondary px-4 py-2 text-[10px] font-black uppercase">Guardar cambios</button>
      </form>
    </article>`;
  }).join("");
}

async function createPanelUser(event, accountType) {
  event.preventDefault();
  if (!canManageUsers()) return showToast("Solo el Owner puede crear cuentas.", "error");
  const form = event.currentTarget;
  const errorNode = byId(accountType === "reseller" ? "reseller-form-error" : "owner-form-error");
  if (errorNode) errorNode.textContent = "";
  const permissions = accountType === "owner_delegate"
    ? Array.from(form.querySelectorAll('input[name="permissions"]:checked')).map((input) => input.value)
    : [];
  try {
    await api("/api/panel-users", { method: "POST", body: JSON.stringify({
      username: form.elements.username.value.trim(),
      password: form.elements.password.value,
      accountType,
      permissions,
    }) });
    form.reset();
    await loadPanelUsers(accountType);
    showToast(accountType === "reseller" ? "Cuenta de revendedor creada." : "Acceso Owner creado con los permisos seleccionados.", "success");
  } catch (error) {
    if (errorNode) errorNode.textContent = error.message;
    else showToast(error.message, "error");
  }
}

async function updatePanelUser(id, patch) {
  if (!canManageUsers()) return showToast("Solo el Owner puede modificar cuentas.", "error");
  const user = Object.values(state.panelUsers).flat().find((item) => String(item.id) === String(id));
  if (!user) return showToast("No se encontró esta cuenta. Actualiza el listado.", "error");
  try {
    await api(`/api/panel-users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });
    await loadPanelUsers(user.account_type);
    showToast("Cuenta actualizada.", "success");
  } catch (error) { showToast(error.message, "error"); }
}

async function resetDeviceById(id) {
  if (!isAuthenticated) return showLoginScreen();
  if (!hasPermission("keys.reset_device")) return showToast("No tienes permiso para restablecer dispositivos.", "error");
  const key = state.keys.find((item) => String(item.id) === String(id));
  if (!key) return showToast("Key not found. Refresh the dashboard and try again.", "error");
  if (!window.confirm(`Reset the device binding for ${key.key_code}?`)) return;
  try {
    await api(`/api/keys/${encodeURIComponent(id)}/reset-device`, { method: "POST" });
    await refreshDashboardData({ quiet: true });
    showToast("Device binding reset.", "success");
  } catch (error) { showToast(error.message, "error"); }
}

async function copyKey(value) {
  try {
    await navigator.clipboard.writeText(String(value));
    showToast("Key copied to clipboard.", "success");
  } catch {
    showToast("Clipboard access is unavailable in this browser.", "error");
  }
}

async function generateKeys(event) {
  event.preventDefault();
  if (!isAuthenticated) return showLoginScreen();
  try {
    const result = await api("/api/keys", {
      method: "POST",
      body: JSON.stringify({ product: byId("keygen-product").value, durationDays: Number(byId("keygen-duration").value), quantity: Number(byId("keygen-count").value) }),
    });
    const keys = Array.isArray(result) ? result : Array.isArray(result?.keys) ? result.keys : [result];
    const usable = keys.filter((key) => key?.key_code);
    if (!usable.length) throw new Error("The server did not return any generated keys.");
    await refreshDashboardData({ quiet: true });
    closeModal("modal-keygen");
    openKeyResult(usable);
  } catch (error) { showToast(error.message, "error"); }
}

function openKeyResult(keys) {
  const codes = keys.map((key) => key.key_code).filter(Boolean);
  const modal = document.createElement("div");
  modal.id = "generated-result-modal";
  modal.className = "fixed inset-0 z-[110] flex items-center justify-center bg-black/80 backdrop-blur-md p-4";
  const box = document.createElement("div");
  box.className = "gaming-card w-full max-w-lg p-7 rounded-3xl border border-white/20 relative";
  const title = document.createElement("h3");
  title.className = "text-xl font-black text-white tracking-tight uppercase mb-4";
  title.textContent = `${codes.length} ${codes.length === 1 ? "Key Generated" : "Keys Generated"}`;
  const label = document.createElement("label");
  label.className = "block text-[11px] font-black uppercase tracking-wider text-zinc-400 mb-2";
  label.textContent = "Generated keys";
  const text = document.createElement("textarea");
  text.className = "w-full px-4 py-3 rounded-xl bg-black/60 border border-white/15 text-white font-mono text-xs focus:outline-none";
  text.rows = Math.min(Math.max(codes.length, 3), 12);
  text.readOnly = true;
  text.value = codes.join("\n");
  const actions = document.createElement("div");
  actions.className = "flex justify-end gap-3 mt-5";
  const copy = document.createElement("button");
  copy.type = "button"; copy.className = "px-4 py-2 rounded-xl btn-secondary text-[11px]"; copy.textContent = "Copy all";
  copy.addEventListener("click", () => copyKey(codes.join("\n")));
  const done = document.createElement("button");
  done.type = "button"; done.className = "px-4 py-2 rounded-xl btn-primary text-[11px]"; done.textContent = "Done";
  done.addEventListener("click", () => modal.remove());
  actions.append(copy, done);
  box.append(title, label, text, actions);
  modal.appendChild(box);
  modal.addEventListener("click", (event) => { if (event.target === modal) modal.remove(); });
  document.body.appendChild(modal);
  text.focus();
}

function openKeyEditor(id) {
  if (!isAuthenticated) return showLoginScreen();
  if (!hasPermission("keys.manage")) return showToast("No tienes permiso para modificar licencias.", "error");
  const key = state.keys.find((item) => String(item.id) === String(id));
  if (!key) return showToast("Key not found.", "error");
  const modal = document.createElement("div");
  modal.id = "key-editor-modal";
  modal.className = "fixed inset-0 z-[110] flex items-center justify-center bg-black/80 backdrop-blur-md p-4";
  const current = ["active", "suspended", "revoked"].includes(key.status) ? key.status : "active";
  modal.innerHTML = `<form class="gaming-card w-full max-w-md p-7 rounded-3xl border border-white/20 relative" id="key-editor-form">
    <button type="button" id="close-key-editor" aria-label="Close" class="absolute top-4 right-4 text-zinc-400 hover:text-white">×</button>
    <p class="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-400 mb-2">KEY MANAGEMENT</p>
    <h3 class="text-base font-black text-white tracking-tight mb-5 break-all">${escapeHtml(key.key_code)}</h3>
    <label class="block text-[11px] font-black uppercase tracking-wider text-zinc-400 mb-2" for="edit-key-status">Status</label>
    <select id="edit-key-status" class="w-full px-4 py-3 rounded-xl bg-black/60 border border-white/15 text-white text-sm"><option value="active">Active</option><option value="suspended">Suspended</option><option value="revoked">Revoked</option></select>
    <label class="block text-[11px] font-black uppercase tracking-wider text-zinc-400 mt-4 mb-2" for="edit-key-days">Add days</label>
    <input id="edit-key-days" type="number" min="0" max="3650" value="0" class="w-full px-4 py-3 rounded-xl bg-black/60 border border-white/15 text-white text-sm"/>
    <p id="edit-key-error" class="text-red-400 text-xs mt-3 min-h-4" role="alert"></p>
    <div class="flex justify-end gap-3 mt-4"><button type="button" id="editor-reset-device" class="px-4 py-2 rounded-xl btn-secondary text-[11px] ${hasPermission("keys.reset_device") ? "" : "hidden"}">Reset Device</button><button type="submit" class="px-4 py-2 rounded-xl btn-primary text-[11px]">Save</button></div>
  </form>`;
  document.body.appendChild(modal);
  byId("edit-key-status").value = current;
  const close = () => modal.remove();
  byId("close-key-editor").addEventListener("click", close);
  byId("editor-reset-device").addEventListener("click", () => resetDeviceById(id));
  modal.addEventListener("click", (event) => { if (event.target === modal) close(); });
  byId("key-editor-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api(`/api/keys/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status: byId("edit-key-status").value, extraDays: Number(byId("edit-key-days").value) }) });
      close();
      await refreshDashboardData({ quiet: true });
      showToast("Key updated.", "success");
    } catch (error) { byId("edit-key-error").textContent = error.message; }
  });
}

async function publishVersion(event) {
  event.preventDefault();
  if (!isAuthenticated) return showLoginScreen();
  const errorNode = byId("version-error");
  if (errorNode) errorNode.textContent = "";
  try {
    await api("/api/versions", { method: "POST", body: JSON.stringify({
      version: byId("version-number").value.trim(),
      versionCode: Number(byId("version-code").value),
      minimumSupportedCode: Number(byId("version-minimum").value),
      downloadUrl: byId("version-download").value.trim(),
      updaterUrl: byId("version-updater").value.trim(),
      sha256: byId("version-sha").value.trim(),
      updaterSha256: byId("version-updater-sha").value.trim(),
      notes: byId("version-notes").value,
    }) });
    byId("form-version").reset();
    closeModal("modal-version");
    await refreshDashboardData({ quiet: true });
    showToast("Version published.", "success");
  } catch (error) {
    if (errorNode) errorNode.textContent = error.message;
    else showToast(error.message, "error");
  }
}

async function toggleVersion(id, enabled) {
  if (!isAuthenticated) return showLoginScreen();
  if (!window.confirm(`${enabled ? "Disable" : "Enable"} this version?`)) return;
  try {
    await api(`/api/versions/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ enabled: !enabled }) });
    await refreshDashboardData({ quiet: true });
    showToast(`Version ${enabled ? "disabled" : "enabled"}.`, "success");
  } catch (error) { showToast(error.message, "error"); }
}

function initParticleCanvas() {
  const canvas = byId("particle-canvas");
  const context = canvas?.getContext("2d");
  if (!canvas || !context || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  let particles = [];
  const mouse = { x: -1000, y: -1000, radius: 120 };
  const symbols = ["+", "[]", "-", "01", "00", ">", "//", "*"];
  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const count = Math.min(100, Math.floor((canvas.width * canvas.height) / 28000));
    particles = Array.from({ length: count }, () => ({
      x: Math.random() * canvas.width, y: Math.random() * canvas.height,
      size: Math.random() * 8 + 9, speed: Math.random() * .8 + .3,
      opacity: Math.random() * .2 + .05, symbol: symbols[Math.floor(Math.random() * symbols.length)],
      direction: Math.random() > .5 ? 1 : -1,
    }));
  }
  function animate() {
    context.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of particles) {
      p.y += p.speed * p.direction;
      const dx = mouse.x - p.x, dy = mouse.y - p.y;
      const distance = Math.hypot(dx, dy);
      if (distance > 0 && distance < mouse.radius) {
        const force = (mouse.radius - distance) / mouse.radius;
        p.x -= (dx / distance) * force * 2.4;
        p.y -= (dy / distance) * force * 2.4;
      }
      if (p.direction > 0 && p.y > canvas.height + 18) { p.y = -18; p.x = Math.random() * canvas.width; }
      if (p.direction < 0 && p.y < -18) { p.y = canvas.height + 18; p.x = Math.random() * canvas.width; }
      context.font = `bold ${p.size}px monospace`;
      context.fillStyle = `rgba(255,255,255,${p.opacity})`;
      context.fillText(p.symbol, p.x, p.y);
    }
    window.requestAnimationFrame(animate);
  }
  window.addEventListener("resize", resize, { passive: true });
  window.addEventListener("pointermove", (event) => { mouse.x = event.clientX; mouse.y = event.clientY; }, { passive: true });
  resize();
  animate();
}

boot();
