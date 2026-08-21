const state = { keys: [], events: [], dashboard: null };
const $ = (selector) => document.querySelector(selector);
const formatDate = (value) => value ? new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]));

async function api(path, options = {}) {
  const response = await fetch(path, { headers: { "Content-Type": "application/json", ...(options.headers || {}) }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "No se pudo completar la operación.");
  return data;
}

function renderMetrics(data) {
  const metrics = [
    ["Claves activas", data.active_keys ?? 0, "accent"],
    ["Claves emitidas", data.total_keys ?? 0, ""],
    ["Dispositivos vinculados", data.bound_devices ?? 0, ""],
    ["Por vencer (72 h)", data.expiring_soon ?? 0, ""],
  ];
  $("#metrics").innerHTML = metrics.map(([label, value, className]) => `<article class="metric"><p>${label}</p><strong class="${className}">${value}</strong></article>`).join("");
}

function renderEvents(events, target = "#recent-events", max = 6) {
  const content = events.slice(0, max).map((event) => `<div class="event"><span class="event-type">${escapeHtml(event.event_type)}</span><div class="event-copy"><strong>${escapeHtml(event.key_code || "Sistema")}</strong><br />${escapeHtml(event.device_label || event.source || "Operación administrativa")}</div><time>${formatDate(event.created_at)}</time></div>`).join("");
  $(target).innerHTML = content || `<p class="empty">No hay actividad registrada todavía.</p>`;
}

function renderKeys(keys) {
  $("#keys-table").innerHTML = keys.map((key) => `<tr><td><span class="key-code">${escapeHtml(key.key_code)}</span></td><td><span class="status ${escapeHtml(key.status)}">${escapeHtml(key.status)}</span></td><td>${key.duration_days} días</td><td>${escapeHtml(key.device_label || "Sin vincular")}</td><td>${formatDate(key.expires_at)}</td><td><button class="row-action" data-edit="${key.id}">Gestionar</button></td></tr>`).join("") || `<tr><td colspan="6" class="empty">No hay claves emitidas.</td></tr>`;
  document.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", () => openEdit(button.dataset.edit)));
}

async function refreshAll() {
  const [dashboard, keys, events] = await Promise.all([api("/api/dashboard"), api("/api/keys"), api("/api/events")]);
  state.dashboard = dashboard; state.keys = keys; state.events = events;
  renderMetrics(dashboard); renderKeys(keys); renderEvents(events); renderEvents(events, "#events-table", 250);
}

function openEdit(id) {
  const key = state.keys.find((item) => item.id === id); if (!key) return;
  $("#edit-id").value = key.id; $("#edit-key-code").textContent = key.key_code; $("#edit-status").value = key.status === "expired" ? "active" : key.status; $("#edit-days").value = 0; $("#edit-notes").value = key.notes || ""; $("#edit-error").textContent = ""; $("#edit-modal").showModal();
}

function showDashboard() { $("#login-view").classList.add("hidden"); $("#dashboard-view").classList.remove("hidden"); refreshAll().catch(handleAuthError); }
function handleAuthError(error) { if (String(error.message).includes("Sesión")) { $("#dashboard-view").classList.add("hidden"); $("#login-view").classList.remove("hidden"); } else { alert(error.message); } }
function openKeyModal() { $("#key-form").reset(); $("#key-error").textContent = ""; $("#key-modal").showModal(); }
function goToSection(section) { const button = document.querySelector(`.nav-item[data-section="${section}"]`); if (button) button.click(); }
async function logout() { await api("/api/auth/logout", { method: "POST" }); location.reload(); }

$("#login-form").addEventListener("submit", async (event) => { event.preventDefault(); $("#login-error").textContent = ""; try { await api("/api/auth/login", { method: "POST", body: JSON.stringify({ password: $("#password").value }) }); $("#password").value = ""; showDashboard(); } catch (error) { $("#login-error").textContent = error.message; } });
$("#logout").addEventListener("click", logout);
$("#logout-top").addEventListener("click", logout);
$("#new-key").addEventListener("click", openKeyModal);
$("#new-key-inline").addEventListener("click", openKeyModal);
$("#key-form").addEventListener("submit", async (event) => { event.preventDefault(); try { const created = await api("/api/keys", { method: "POST", body: JSON.stringify({ durationDays: $("#duration").value, prefix: $("#prefix").value, notes: $("#notes").value }) }); $("#key-modal").close(); await refreshAll(); alert(`Clave creada: ${created.key_code}`); } catch (error) { $("#key-error").textContent = error.message; } });
$("#edit-form").addEventListener("submit", async (event) => { event.preventDefault(); try { await api(`/api/keys/${$("#edit-id").value}`, { method: "PATCH", body: JSON.stringify({ status: $("#edit-status").value, extraDays: $("#edit-days").value, notes: $("#edit-notes").value }) }); $("#edit-modal").close(); await refreshAll(); } catch (error) { $("#edit-error").textContent = error.message; } });
$("#reset-device").addEventListener("click", async () => { if (!confirm("¿Liberar esta clave para que pueda activarse en otro teléfono?")) return; try { await api(`/api/keys/${$("#edit-id").value}/reset-device`, { method: "POST" }); $("#edit-modal").close(); await refreshAll(); } catch (error) { $("#edit-error").textContent = error.message; } });
$("#refresh-keys").addEventListener("click", () => refreshAll().catch(handleAuthError)); $("#refresh-events").addEventListener("click", () => refreshAll().catch(handleAuthError));
document.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));
document.querySelectorAll(".nav-item").forEach((button) => button.addEventListener("click", () => { document.querySelectorAll(".nav-item,.page-section").forEach((item) => item.classList.remove("active")); button.classList.add("active"); $(`#${button.dataset.section}`).classList.add("active"); $("#page-title").textContent = button.textContent; }));
document.querySelectorAll("[data-section-shortcut]").forEach((button) => button.addEventListener("click", () => goToSection(button.dataset.sectionShortcut)));
