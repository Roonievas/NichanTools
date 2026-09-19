// Helpers comunes para todas las páginas.

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch { /* respuesta no-JSON */ }
  if (!res.ok) {
    throw new Error((data && data.error) || `Error ${res.status}`);
  }
  return data;
}

const Api = {
  me: () => api('/api/me'),
  login: (username, password) => api('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  logout: () => api('/api/logout', { method: 'POST' }),

  areas: () => api('/api/areas'),
  createArea: (name) => api('/api/areas', { method: 'POST', body: JSON.stringify({ name }) }),
  deleteArea: (id) => api(`/api/areas/${id}`, { method: 'DELETE' }),

  users: () => api('/api/users'),
  createUser: (u) => api('/api/users', { method: 'POST', body: JSON.stringify(u) }),
  updateUser: (id, u) => api(`/api/users/${id}`, { method: 'PATCH', body: JSON.stringify(u) }),

  tasks: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return api(`/api/tasks${qs ? `?${qs}` : ''}`);
  },
  createTask: (t) => api('/api/tasks', { method: 'POST', body: JSON.stringify(t) }),
  updateTask: (id, t) => api(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(t) }),
  deleteTask: (id) => api(`/api/tasks/${id}`, { method: 'DELETE' }),

  objectives: () => api('/api/objectives'),
  createObjective: (o) => api('/api/objectives', { method: 'POST', body: JSON.stringify(o) }),
  updateObjective: (id, o) => api(`/api/objectives/${id}`, { method: 'PATCH', body: JSON.stringify(o) }),
  addSubObjective: (objId, s) => api(`/api/objectives/${objId}/sub`, { method: 'POST', body: JSON.stringify(s) }),
  updateSubObjective: (id, s) => api(`/api/sub_objectives/${id}`, { method: 'PATCH', body: JSON.stringify(s) }),

  evaluations: () => api('/api/evaluations'),
  createEvaluation: (e) => api('/api/evaluations', { method: 'POST', body: JSON.stringify(e) }),
};

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);
  if (isNaN(d)) return iso;
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function isOverdue(iso) {
  if (!iso) return false;
  const d = new Date(iso.length <= 10 ? `${iso}T23:59:59` : iso);
  return d < new Date() && d.toDateString() !== new Date().toDateString();
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Redirige a /login.html si no hay sesión. Devuelve el usuario logueado.
async function requireSession() {
  try {
    return await Api.me();
  } catch {
    window.location.href = '/login.html';
    return null;
  }
}

function renderTopbar(user, activePage) {
  const links = [
    { href: '/board.html', label: 'Tableros', roles: ['gerente', 'supervisor', 'staff'] },
    { href: '/calendario.html', label: 'Calendario', roles: ['gerente', 'supervisor', 'staff'] },
    { href: '/objetivos.html', label: 'Objetivos', roles: ['gerente', 'supervisor', 'staff'] },
    { href: '/admin.html', label: 'Administración', roles: ['gerente'] },
  ].filter((l) => l.roles.includes(user.role));

  const nav = links.map((l) => `<a href="${l.href}" class="${activePage === l.href ? 'active' : ''}">${l.label}</a>`).join('');

  document.getElementById('topbar').innerHTML = `
    <div class="brand">🎬 Cine Gestión</div>
    <nav>${nav}</nav>
    <div class="who">
      <span>${escapeHtml(user.name)} · <span class="pill">${user.role}</span></span>
      <button class="btn secondary small" id="logoutBtn">Salir</button>
    </div>
  `;
  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await Api.logout();
    window.location.href = '/login.html';
  });
}
