const state = { dashboard: null, keys: [], events: [], versions: [], activeTab: "tab-licenses" };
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
  byId("dashboard")?.classList.toggle("hidden", !isAuthenticated);
  const loginButton = byId("btn-login-trigger");
  if (loginButton) loginButton.textContent = isAuthenticated ? "SIGN OUT" : "SIGN IN";
  const dashboardButton = byId("btn-open-dashboard");
  if (dashboardButton?.firstElementChild) dashboardButton.firstElementChild.textContent = isAuthenticated ? "OPEN DASHBOARD" : "DASHBOARD";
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
function openLoginModal() {
  if (isAuthenticated) return openDashboard();
  const error = byId("login-error");
  if (error) error.textContent = "";
  openModal("modal-login");
  window.setTimeout(() => byId("login-password")?.focus(), 30);
}
function openDashboard() {
  if (!isAuthenticated) return openLoginModal();
  const dashboard = byId("dashboard");
  dashboard?.classList.remove("hidden");
  dashboard?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function bindUi() {
  document.querySelectorAll('[data-action="open-dashboard"]').forEach((button) => button.addEventListener("click", openDashboard));
  byId("btn-login-trigger")?.addEventListener("click", () => isAuthenticated ? logout() : openLoginModal());
  byId("btn-use-demo")?.addEventListener("click", fillExampleKey);
  byId("btn-new-hwid")?.addEventListener("click", generateRandomFingerprint);
  byId("btn-reset-device")?.addEventListener("click", resetDevicePrompt);
  byId("btn-refresh-dashboard")?.addEventListener("click", () => refreshDashboardData());
  byId("btn-open-keygen")?.addEventListener("click", () => isAuthenticated ? openModal("modal-keygen") : openLoginModal());
  byId("btn-open-version")?.addEventListener("click", () => isAuthenticated ? openModal("modal-version") : openLoginModal());
  byId("form-login")?.addEventListener("submit", login);
  byId("form-keygen")?.addEventListener("submit", generateKeys);
  byId("form-version")?.addEventListener("submit", publishVersion);
  byId("verifier-form")?.addEventListener("submit", verifyKey);
  byId("license-search")?.addEventListener("input", filterKeys);
  document.querySelectorAll("[data-tab]").forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.tab)));
  document.querySelectorAll("[data-sdk-tab]").forEach((button) => button.addEventListener("click", () => switchSdkTab(button.dataset.sdkTab)));
  document.querySelectorAll("[data-close-modal]").forEach((button) => button.addEventListener("click", () => closeModal(button.dataset.closeModal)));
  document.querySelectorAll('a[href="#dashboard"]').forEach((link) => link.addEventListener("click", (event) => {
    if (!isAuthenticated) { event.preventDefault(); openLoginModal(); }
  }));
  ["modal-login", "modal-keygen", "modal-version"].forEach((id) => byId(id)?.addEventListener("click", (event) => {
    if (event.target === byId(id)) closeModal(id);
  }));
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    ["modal-login", "modal-keygen", "modal-version"].forEach((id) => closeModal(id));
  });
  document.addEventListener("click", handleDelegatedClick);
}

function handleDelegatedClick(event) {
  const copyButton = event.target.closest("[data-copy-key]");
  if (copyButton) { copyKey(copyButton.dataset.copyKey); return; }
  const manageButton = event.target.closest("[data-manage-key]");
  if (manageButton) { openKeyEditor(manageButton.dataset.manageKey); return; }
  const resetButton = event.target.closest("[data-reset-key]");
  if (resetButton) { resetDeviceById(resetButton.dataset.resetKey); return; }
  const versionButton = event.target.closest("[data-version-toggle]");
  if (versionButton) toggleVersion(versionButton.dataset.versionToggle, versionButton.dataset.enabled === "true");
}

async function boot() {
  bindUi();
  const year = byId("current-year");
  if (year) year.textContent = String(new Date().getFullYear());
  initParticleCanvas();
  generateRandomFingerprint();
  await checkServerStatus();
  try {
    const session = await api("/api/auth/session");
    setTokens(session);
    setAuthenticated(true);
    await refreshDashboardData({ quiet: true });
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
  try {
    const result = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ password }) });
    setTokens(result);
    if (!sessionToken && !result.csrfToken) throw new Error("The server did not return an authenticated session.");
    if (byId("login-password")) byId("login-password").value = "";
    closeModal("modal-login");
    setAuthenticated(true);
    const loaded = await refreshDashboardData({ quiet: true });
    openDashboard();
    if (loaded === false) showToast("Signed in, but dashboard data could not be loaded.", "error");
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
    byId("overview")?.scrollIntoView({ behavior: "smooth", block: "start" });
    showToast("Signed out.", "info");
  }
}

async function refreshDashboardData({ quiet = false } = {}) {
  if (!isAuthenticated) return;
  try {
    const [dashboard, keys, events, versions] = await Promise.all([
      api("/api/dashboard"),
      api("/api/keys"),
      api("/api/events?limit=100"),
      api("/api/versions"),
    ]);
    state.dashboard = dashboard;
    state.keys = toList(keys, "keys");
    state.events = toList(events, "events");
    state.versions = toList(versions, "versions");
    renderDashboardData();
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      clearTokens();
      setAuthenticated(false);
      if (!quiet) openLoginModal();
    }
    if (!quiet) showToast(error.message, "error");
    return false;
  }
  return true;
}

function renderDashboardData() {
  const data = state.dashboard || {};
  const value = (id, field) => { const node = byId(id); if (node) node.textContent = String(data[field] ?? 0); };
  value("stat-total-keys", "total_keys");
  value("stat-active-keys", "active_keys");
  value("stat-hwid-locked", "bound_devices");
  value("stat-expiring-soon", "expiring_soon");
  renderKeysTable(state.keys);
  renderVersionsTable();
  renderProducts();
  renderActivity();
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
      <td class="py-3.5 px-4 text-right space-x-2"><button type="button" data-reset-key="${id}" class="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[10px] text-zinc-300 font-bold border border-white/10">Reset Device</button><button type="button" data-manage-key="${id}" class="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[10px] font-bold text-zinc-300 border border-white/10">Manage</button></td>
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
      <td class="py-3.5 px-4 text-right"><button type="button" data-version-toggle="${escapeHtml(version.id)}" data-enabled="${enabled}" class="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[10px] font-bold text-zinc-300 border border-white/10">${enabled ? "Disable" : "Enable"}</button></td>
    </tr>`;
  }).join("");
}

function renderProducts() {
  const container = byId("apps-card-container");
  if (!container) return;
  container.innerHTML = PRODUCTS.map((product) => {
    const stats = keyProductStats(product.id);
    return `<article class="gaming-card p-6 rounded-2xl border border-white/10">
      <div class="flex items-center justify-between mb-4"><h4 class="text-base font-black text-white">${escapeHtml(product.label)}</h4><span class="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 text-[10px] font-bold">SUPPORTED</span></div>
      <div class="grid grid-cols-2 gap-3 text-xs font-mono text-zinc-400">
        <div><span class="text-zinc-600">Total keys:</span> ${stats.total}</div><div><span class="text-zinc-600">Active:</span> ${stats.active}</div>
        <div><span class="text-zinc-600">Bound:</span> ${stats.bound}</div><div><span class="text-zinc-600">Expiring ≤72h:</span> ${stats.expiring}</div>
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

function switchTab(tabId) {
  const panel = byId(tabId);
  if (!panel) return;
  state.activeTab = tabId;
  document.querySelectorAll(".tab-content").forEach((node) => node.classList.add("hidden"));
  document.querySelectorAll(".tab-btn").forEach((button) => {
    button.classList.remove("border-white", "text-white");
    button.classList.add("border-transparent", "text-zinc-400");
  });
  panel.classList.remove("hidden");
  const button = byId(tabId.replace("tab-", "tab-btn-"));
  button?.classList.remove("border-transparent", "text-zinc-400");
  button?.classList.add("border-white", "text-white");
}

function switchSdkTab(sdkId) {
  const panel = byId(sdkId);
  if (!panel) return;
  document.querySelectorAll(".sdk-content").forEach((node) => node.classList.add("hidden"));
  document.querySelectorAll("[data-sdk-tab]").forEach((button) => {
    button.classList.remove("border-white", "text-white");
    button.classList.add("border-transparent", "text-zinc-400");
  });
  panel.classList.remove("hidden");
  const button = $(`[data-sdk-tab="${CSS.escape(sdkId)}"]`);
  button?.classList.remove("border-transparent", "text-zinc-400");
  button?.classList.add("border-white", "text-white");
}

function fillExampleKey() {
  byId("verify-input-key").value = "PROXY-000000-000000-000000";
  byId("verify-product").value = "PROXY";
  generateRandomFingerprint();
}
function generateRandomFingerprint() {
  const bytes = new Uint8Array(12);
  if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
  const input = byId("verify-input-hwid");
  if (input) input.value = `DEVICE-${hex}`;
}

async function verifyKey(event) {
  event.preventDefault();
  const keyCode = String(byId("verify-input-key")?.value || "").trim();
  const product = String(byId("verify-product")?.value || "PROXY");
  const deviceFingerprint = String(byId("verify-input-hwid")?.value || "").trim();
  const output = byId("verifier-output-card");
  const badge = byId("verifier-output-badge");
  const json = byId("verifier-output-json");
  const started = performance.now();
  const submit = byId("btn-run-verify");
  if (submit) submit.disabled = true;
  try {
    const response = await fetch(`${apiBase}/api/validate`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ product, keyCode, deviceFingerprint, deviceLabel: "UNKNOWN TEAM public verifier" }),
    });
    const data = await response.json().catch(() => ({}));
    const elapsed = (performance.now() - started).toFixed(1);
    if (output) output.classList.remove("hidden");
    if (json) json.textContent = JSON.stringify(data, null, 2);
    const valid = response.ok && data.valid === true;
    if (badge) {
      badge.className = `px-2 py-0.5 rounded text-[10px] font-bold ${valid ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : "bg-red-500/20 text-red-400 border border-red-500/30"}`;
      badge.textContent = `${response.status} ${valid ? "VALID" : String(data.reason || "INVALID").toUpperCase()} (${elapsed}ms)`;
    }
    showToast(valid ? "Key validated successfully." : `Validation failed: ${data.reason || "invalid key"}.`, valid ? "success" : "error");
    if (isAuthenticated) await refreshDashboardData({ quiet: true });
  } catch (error) {
    if (output) output.classList.remove("hidden");
    if (json) json.textContent = JSON.stringify({ error: error.message }, null, 2);
    if (badge) { badge.className = "px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/30"; badge.textContent = "NETWORK ERROR"; }
    showToast(`Validation request failed: ${error.message}`, "error");
  } finally {
    if (submit) submit.disabled = false;
  }
}

async function resetDevicePrompt() {
  const keyCode = String(byId("verify-input-key")?.value || "").trim().toUpperCase();
  if (!keyCode) return showToast("Enter a key before resetting its device binding.", "error");
  if (!isAuthenticated) return openLoginModal();
  const key = state.keys.find((item) => String(item.key_code || "").toUpperCase() === keyCode);
  if (!key) return showToast("This key is not in the current admin key list.", "error");
  await resetDeviceById(key.id);
}

async function resetDeviceById(id) {
  if (!isAuthenticated) return openLoginModal();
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
  if (!isAuthenticated) return openLoginModal();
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
  if (!isAuthenticated) return openLoginModal();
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
    <div class="flex justify-end gap-3 mt-4"><button type="button" id="editor-reset-device" class="px-4 py-2 rounded-xl btn-secondary text-[11px]">Reset Device</button><button type="submit" class="px-4 py-2 rounded-xl btn-primary text-[11px]">Save</button></div>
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
  if (!isAuthenticated) return openLoginModal();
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
  if (!isAuthenticated) return openLoginModal();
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
