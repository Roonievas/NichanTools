// Helpers comunes para todas las páginas.

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch { /* respuesta no-JSON */ }
  // Sección 17: si el backend ya cerró la sesión (por inactividad o
  // cualquier otro motivo), ninguna pantalla protegida puede seguir
  // mostrándose como si la sesión siguiera activa — se redirige a Login
  // apenas se detecta, en vez de dejar al usuario "adentro" con requests
  // que van a seguir fallando. Se excluye /api/login (ahí un 401 es
  // "usuario o contraseña incorrectos", un error normal del formulario,
  // no una sesión vencida) y la propia login.html.
  if (res.status === 401 && path !== '/api/login' && !/\/login\.html/.test(window.location.pathname)) {
    stopSessionWatch();
    window.location.href = '/login.html?motivo=sesion';
    throw new Error((data && data.error) || 'Sesión expirada');
  }
  if (!res.ok) {
    throw new Error((data && data.error) || `Error ${res.status}`);
  }
  return data;
}

const Api = {
  me: () => api('/api/me'),
  login: (username, password) => api('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  logout: () => api('/api/logout', { method: 'POST' }),
  touch: () => api('/api/auth/touch', { method: 'POST' }),
  changeMyPassword: (current_password, new_password) => api('/api/me/password', { method: 'PATCH', body: JSON.stringify({ current_password, new_password }) }),
  // Ronda 15, punto 5: registro de auditoría (solo admin_general en el
  // backend; ver src/routes/audit.js — acá no se repite ningún chequeo de
  // rol, la pantalla ya lo gatea antes de llamar a esto).
  auditLog: (params = {}) => api(`/api/audit-log?${new URLSearchParams(params).toString()}`),

  areas: () => api('/api/areas'),
  createArea: (name) => api('/api/areas', { method: 'POST', body: JSON.stringify({ name }) }),
  deleteArea: (id) => api(`/api/areas/${id}`, { method: 'DELETE' }),

  sucursales: () => api('/api/sucursales'),
  createSucursal: (name) => api('/api/sucursales', { method: 'POST', body: JSON.stringify({ name }) }),
  deleteSucursal: (id) => api(`/api/sucursales/${id}`, { method: 'DELETE' }),

  users: () => api('/api/users'),
  createUser: (u) => api('/api/users', { method: 'POST', body: JSON.stringify(u) }),
  updateUser: (id, u) => api(`/api/users/${id}`, { method: 'PATCH', body: JSON.stringify(u) }),
  deleteUser: (id) => api(`/api/users/${id}`, { method: 'DELETE' }),
  userDeletionImpact: (id) => api(`/api/users/${id}/deletion-impact`),

  tasks: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return api(`/api/tasks${qs ? `?${qs}` : ''}`);
  },
  task: (id) => api(`/api/tasks/${id}`),
  createTask: (t) => api('/api/tasks', { method: 'POST', body: JSON.stringify(t) }),
  updateTask: (id, t) => api(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(t) }),
  // Ronda 13, punto 3: scope ('occurrence' | 'series') solo aplica a tareas
  // que son parte de una serie recurrente -- ver DELETE /api/tasks/:id.
  deleteTask: (id, scope) => api(`/api/tasks/${id}${scope ? `?scope=${scope}` : ''}`, { method: 'DELETE' }),

  // Sección 10 (ronda 6): assigned_to opcional — delegación a un Staff de
  // Operaciones propio al crear la subtarea (el backend valida a quién se
  // puede delegar, ver validateSubtaskDelegate en src/routes/tasks.js).
  addSubtask: (taskId, title, assigned_to) => api(`/api/tasks/${taskId}/subtasks`, { method: 'POST', body: JSON.stringify({ title, assigned_to }) }),
  updateSubtask: (id, s) => api(`/api/subtasks/${id}`, { method: 'PATCH', body: JSON.stringify(s) }),
  deleteSubtask: (id) => api(`/api/subtasks/${id}`, { method: 'DELETE' }),

  addImage: (taskId, dataUrl) => api(`/api/tasks/${taskId}/images`, { method: 'POST', body: JSON.stringify({ data_url: dataUrl }) }),
  deleteImage: (id) => api(`/api/images/${id}`, { method: 'DELETE' }),

  // Ronda 7, punto 9: image_data_url es opcional (foto adjunta al
  // comentario) — se sigue pudiendo llamar como antes, sin ese parámetro,
  // y los comentarios de solo texto no cambian en nada.
  addComment: (taskId, body, imageDataUrl) => api(`/api/tasks/${taskId}/comments`, { method: 'POST', body: JSON.stringify({ body, image_data_url: imageDataUrl || undefined }) }),

  // "Nuevo período" (creación) se eliminó en la ronda 4, sección 9: ya no
  // hay createObjective. GET/PATCH de períodos existentes se conservan
  // porque Reportes todavía los usa (sección 34: no tocar Reportes).
  objectives: () => api('/api/objectives'),
  updateObjective: (id, o) => api(`/api/objectives/${id}`, { method: 'PATCH', body: JSON.stringify(o) }),
  addSubObjective: (objId, s) => api(`/api/objectives/${objId}/sub`, { method: 'POST', body: JSON.stringify(s) }),
  updateSubObjective: (id, s) => api(`/api/sub_objectives/${id}`, { method: 'PATCH', body: JSON.stringify(s) }),

  evaluations: () => api('/api/evaluations'),
  createEvaluation: (e) => api('/api/evaluations', { method: 'POST', body: JSON.stringify(e) }),

  personalObjectives: () => api('/api/personal-objectives'),
  personalObjective: (id) => api(`/api/personal-objectives/${id}`),
  createPersonalObjective: (o) => api('/api/personal-objectives', { method: 'POST', body: JSON.stringify(o) }),
  updatePersonalObjective: (id, o) => api(`/api/personal-objectives/${id}`, { method: 'PATCH', body: JSON.stringify(o) }),
  deletePersonalObjective: (id) => api(`/api/personal-objectives/${id}`, { method: 'DELETE' }),
  addObjectiveSubtask: (objId, title) => api(`/api/personal-objectives/${objId}/subtasks`, { method: 'POST', body: JSON.stringify({ title }) }),
  updateObjectiveSubtask: (id, s) => api(`/api/personal-objective-subtasks/${id}`, { method: 'PATCH', body: JSON.stringify(s) }),
  deleteObjectiveSubtask: (id) => api(`/api/personal-objective-subtasks/${id}`, { method: 'DELETE' }),
  addObjectiveImage: (objId, dataUrl) => api(`/api/personal-objectives/${objId}/images`, { method: 'POST', body: JSON.stringify({ data_url: dataUrl }) }),
  deleteObjectiveImage: (id) => api(`/api/personal-objective-images/${id}`, { method: 'DELETE' }),
  // Ronda 16, punto 2: "value" es el valor numérico del día (obligatorio
  // solo para objetivos 'numeric'; el backend valida eso, acá se manda
  // siempre que venga del formulario).
  addObjectiveCheckin: (objId, note, photoDataUrl, value) => api(`/api/personal-objectives/${objId}/checkins`, { method: 'POST', body: JSON.stringify({ note, photo_data_url: photoDataUrl, value }) }),
  // Sección 16 (ronda 6): evaluar un objetivo ya existente (no una persona).
  addObjectiveReview: (objId, review) => api(`/api/personal-objectives/${objId}/reviews`, { method: 'POST', body: JSON.stringify(review) }),

  // Ronda 16, punto 3: ítems de un objetivo tipo "Lista de ítems".
  addObjectiveItem: (objId, text) => api(`/api/personal-objectives/${objId}/items`, { method: 'POST', body: JSON.stringify({ text }) }),
  updateObjectiveItem: (id, i) => api(`/api/personal-objective-items/${id}`, { method: 'PATCH', body: JSON.stringify(i) }),
  deleteObjectiveItem: (id) => api(`/api/personal-objective-items/${id}`, { method: 'DELETE' }),
  // Ronda 16, punto 4: pantalla de Tendencia (acumulado vs meta progresiva +
  // desglose por supervisor), filtrada por mes (YYYY-MM).
  objectivesTendencia: (month) => api(`/api/personal-objectives/tendencia?month=${encodeURIComponent(month)}`),

  // Ronda 20, punto 1: valores diarios de un objetivo "Promedio diario"
  // (percápita) -- un valor por día, siempre reemplaza al de ese mismo día.
  addObjectiveDailyValue: (objId, value, value_date) => api(`/api/personal-objectives/${objId}/daily-values`, { method: 'POST', body: JSON.stringify({ value, value_date }) }),
  updateObjectiveDailyValue: (id, d) => api(`/api/personal-objective-daily-values/${id}`, { method: 'PATCH', body: JSON.stringify(d) }),
  deleteObjectiveDailyValue: (id) => api(`/api/personal-objective-daily-values/${id}`, { method: 'DELETE' }),

  // Ronda 20, punto 4: comentarios en objetivos -- "Responder" a una carga
  // puntual (checkin_id o daily_value_id) o "Conversación del objetivo"
  // general (ninguno de los dos).
  addObjectiveComment: (objId, body, extra = {}) => api(`/api/personal-objectives/${objId}/comments`, { method: 'POST', body: JSON.stringify({ body, ...extra }) }),
  updateObjectiveComment: (id, body) => api(`/api/personal-objective-comments/${id}`, { method: 'PATCH', body: JSON.stringify({ body }) }),
  deleteObjectiveComment: (id) => api(`/api/personal-objective-comments/${id}`, { method: 'DELETE' }),

  // Ronda 17, punto 1: Ranking Mensual.
  // Ronda 18, punto 2: addRankingMovement manda SIEMPRE una clave de
  // idempotencia generada en el momento del clic (ver genIdempotencyKey
  // más abajo) -- si el pedido se reintenta solo (ej. se cortó la
  // respuesta pero el servidor ya lo había guardado) o llega dos veces
  // por cualquier motivo, el backend devuelve el resultado ya existente
  // en vez de cargarlo de nuevo.
  ranking: (month, sucursalId) => api(`/api/ranking?month=${encodeURIComponent(month)}${sucursalId !== undefined && sucursalId !== null ? `&sucursal_id=${encodeURIComponent(sucursalId)}` : ''}`),
  updateRankingSettings: (initial_points) => api('/api/ranking/settings', { method: 'PATCH', body: JSON.stringify({ initial_points }) }),
  addRankingMovement: (user_id, month, delta, reason, idempotency_key, sucursal_id) => api('/api/ranking/movements', { method: 'POST', body: JSON.stringify({ user_id, month, delta, reason, idempotency_key, sucursal_id }) }),
  voidRankingMovement: (movementId, reason) => api(`/api/ranking/movements/${encodeURIComponent(movementId)}/void`, { method: 'POST', body: JSON.stringify({ reason }) }),
  rankingMovements: (user_id, month) => api(`/api/ranking/movements?user_id=${encodeURIComponent(user_id)}&month=${encodeURIComponent(month)}`),

  // Ronda 19: catálogo de ítems de evaluación (checklist) + evaluaciones.
  rankingCatalog: () => api('/api/ranking/catalog'),
  rankingItemsAdmin: () => api('/api/ranking/items'),
  createRankingCategory: (c) => api('/api/ranking/categories', { method: 'POST', body: JSON.stringify(c) }),
  updateRankingCategory: (id, c) => api(`/api/ranking/categories/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(c) }),
  createRankingItem: (i) => api('/api/ranking/items', { method: 'POST', body: JSON.stringify(i) }),
  updateRankingItem: (id, i) => api(`/api/ranking/items/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(i) }),
  createRankingEvaluation: (e) => api('/api/ranking/evaluations', { method: 'POST', body: JSON.stringify(e) }),
  rankingEvaluation: (id) => api(`/api/ranking/evaluations/${encodeURIComponent(id)}`),
  voidRankingEvaluation: (id, reason) => api(`/api/ranking/evaluations/${encodeURIComponent(id)}/void`, { method: 'POST', body: JSON.stringify({ reason }) }),
  voidRankingEvaluationItem: (evaluationId, itemRowId, reason) => api(`/api/ranking/evaluations/${encodeURIComponent(evaluationId)}/items/${encodeURIComponent(itemRowId)}/void`, { method: 'POST', body: JSON.stringify({ reason }) }),
  rankingReportes: (params = {}) => api(`/api/ranking/reportes?${new URLSearchParams(params).toString()}`),

  staffEvaluations: () => api('/api/staff-evaluations'),
  createStaffEvaluation: (e) => api('/api/staff-evaluations', { method: 'POST', body: JSON.stringify(e) }),

  // Evaluación unificada Rol -> Usuario (ronda 4, sección 13).
  objectiveEvaluations: () => api('/api/objective-evaluations'),
  createObjectiveEvaluation: (e) => api('/api/objective-evaluations', { method: 'POST', body: JSON.stringify(e) }),

  // Evaluaciones de Mantenimiento (ronda 4, secciones 29-33).
  maintenanceEvaluations: () => api('/api/maintenance-evaluations'),
  createMaintenanceEvaluation: (e) => api('/api/maintenance-evaluations', { method: 'POST', body: JSON.stringify(e) }),
  maintenanceEvalAreas: () => api('/api/maintenance/eval-areas'),

  reportData: (params) => api(`/api/reports/data?${new URLSearchParams(params).toString()}`),
  reportExportUrl: (params) => `/api/reports/export?${new URLSearchParams(params).toString()}`,

  // Ronda 8, parte B: módulo Rutinas.
  rutinaTemplates: (sucursalId) => api(`/api/rutinas/templates${sucursalId ? `?sucursal_id=${sucursalId}` : ''}`),
  rutinaTemplate: (id) => api(`/api/rutinas/templates/${id}`),
  createRutinaTemplate: (t) => api('/api/rutinas/templates', { method: 'POST', body: JSON.stringify(t) }),
  updateRutinaTemplate: (id, t) => api(`/api/rutinas/templates/${id}`, { method: 'PATCH', body: JSON.stringify(t) }),
  deleteRutinaTemplate: (id) => api(`/api/rutinas/templates/${id}`, { method: 'DELETE' }),
  // Ronda 11, punto 1: cuántas instancias futuras (sin terminar/validar) y
  // tareas vinculadas se van a borrar, para avisar ANTES de confirmar.
  rutinaTemplateDeletionImpact: (id) => api(`/api/rutinas/templates/${id}/deletion-impact`),
  // Ronda 10, punto 2: admin_general "toma" como propia una rutina que
  // quedó mal atribuida por la migración de la Ronda 9.
  rutinaTomarPlantilla: (id) => api(`/api/rutinas/templates/${id}/tomar`, { method: 'PATCH' }),

  rutinaInstances: (params = {}) => api(`/api/rutinas/instances?${new URLSearchParams(params).toString()}`),
  rutinaToday: (params = {}) => api(`/api/rutinas/today?${new URLSearchParams(params).toString()}`),
  rutinaInstance: (id) => api(`/api/rutinas/instances/${id}`),
  rutinaAsignar: (id, assignedTo) => api(`/api/rutinas/instances/${id}/asignar`, { method: 'PATCH', body: JSON.stringify({ assigned_to: assignedTo }) }),
  rutinaIniciar: (id) => api(`/api/rutinas/instances/${id}/iniciar`, { method: 'PATCH' }),
  // Ronda 14, punto 4: `comment` es obligatorio solo si el checklist quedó
  // incompleto (el backend lo valida); si no hace falta, se manda vacío.
  rutinaTerminar: (id, photoDataUrl, comment) => api(`/api/rutinas/instances/${id}/terminar`, { method: 'PATCH', body: JSON.stringify({ photo_data_url: photoDataUrl || undefined, comment: comment || undefined }) }),
  rutinaValidar: (id) => api(`/api/rutinas/instances/${id}/validar`, { method: 'PATCH' }),
  rutinaRehacer: (id, note) => api(`/api/rutinas/instances/${id}/rehacer`, { method: 'PATCH', body: JSON.stringify({ note }) }),
  rutinaParcial: (id, note) => api(`/api/rutinas/instances/${id}/parcial`, { method: 'PATCH', body: JSON.stringify({ note }) }),
  rutinaReprogramar: (id, newDate, note) => api(`/api/rutinas/instances/${id}/reprogramar`, { method: 'PATCH', body: JSON.stringify({ new_date: newDate, note }) }),
  toggleRutinaItem: (id, completed) => api(`/api/rutinas/instance-items/${id}`, { method: 'PATCH', body: JSON.stringify({ completed }) }),
  rutinaExportUrl: (params) => `/api/rutinas/export?${new URLSearchParams(params).toString()}`,
  // Ronda 14, punto 1: "supervisor a cargo" — separado de rutinaAsignar
  // (que sigue siendo "quién de Staff hace el trabajo").
  rutinaAsignarSupervisor: (id, supervisorId) => api(`/api/rutinas/instances/${id}/supervisor`, { method: 'PATCH', body: JSON.stringify({ supervisor_id: supervisorId || null }) }),
  rutinaBulkAsignarSupervisor: (ids, supervisorId) => api('/api/rutinas/instances/bulk-supervisor', { method: 'PATCH', body: JSON.stringify({ ids, supervisor_id: supervisorId || null }) }),
  rutinaTomarInstancia: (id) => api(`/api/rutinas/instances/${id}/tomar`, { method: 'PATCH' }),
  // Ronda 14, punto 3: comentarios de una instancia (la lista viaja incluida
  // en GET /api/rutinas/instances/:id, como inst.comments — esto solo manda
  // uno nuevo).
  addRutinaComment: (id, body, imageDataUrl) => api(`/api/rutinas/instances/${id}/comments`, { method: 'POST', body: JSON.stringify({ body, image_data_url: imageDataUrl || undefined }) }),

  // Ronda 10, punto 6: módulo Devoluciones.
  devolucionesPeople: (params = {}) => api(`/api/devoluciones/people?${new URLSearchParams(params).toString()}`),
  devolucionesPersonDetail: (id, params = {}) => api(`/api/devoluciones/people/${id}?${new URLSearchParams(params).toString()}`),
  createDevolucionesPersona: (p) => api('/api/devoluciones/people', { method: 'POST', body: JSON.stringify(p) }),
  updateDevolucionesPersona: (id, p) => api(`/api/devoluciones/people/${id}`, { method: 'PATCH', body: JSON.stringify(p) }),
  createDevolucionesEntry: (personId, e) => api(`/api/devoluciones/people/${personId}/entries`, { method: 'POST', body: JSON.stringify(e) }),
  updateDevolucionesEntry: (id, e) => api(`/api/devoluciones/entries/${id}`, { method: 'PATCH', body: JSON.stringify(e) }),
  deleteDevolucionesEntry: (id) => api(`/api/devoluciones/entries/${id}`, { method: 'DELETE' }),
  ocultarDevolucionesEntry: (id, motivo) => api(`/api/devoluciones/entries/${id}/ocultar`, { method: 'PATCH', body: JSON.stringify({ motivo }) }),
  mostrarDevolucionesEntry: (id) => api(`/api/devoluciones/entries/${id}/mostrar`, { method: 'PATCH' }),
  devolucionesCategorias: () => api('/api/devoluciones/categorias'),
  devolucionesExportUrl: (params = {}) => `/api/devoluciones/export?${new URLSearchParams(params).toString()}`,

  notifications: () => api('/api/notifications'),
  markNotificationRead: (id) => api(`/api/notifications/${id}/read`, { method: 'POST' }),
  sentNotifications: () => api('/api/notifications/sent'),
  notificationRecipientOptions: () => api('/api/notifications/recipients-options'),
  sendNotification: (n) => api('/api/notifications', { method: 'POST', body: JSON.stringify(n) }),
  reactToNotification: (id, reaction) => api(`/api/notifications/${id}/reaction`, { method: 'POST', body: JSON.stringify({ reaction }) }),
  notificationReplies: (id) => api(`/api/notifications/${id}/replies`),
  replyToNotification: (id, body) => api(`/api/notifications/${id}/replies`, { method: 'POST', body: JSON.stringify({ body }) }),

  settings: () => api('/api/settings'),
  updateSettings: (s) => api('/api/settings', { method: 'PATCH', body: JSON.stringify(s) }),

  calendarEvents: (year, month) => api(`/api/calendar-events?year=${year}&month=${month}`),
  calendarEvent: (id) => api(`/api/calendar-events/${id}`),
  createCalendarEvent: (e) => api('/api/calendar-events', { method: 'POST', body: JSON.stringify(e) }),
  updateCalendarEvent: (id, e) => api(`/api/calendar-events/${id}`, { method: 'PATCH', body: JSON.stringify(e) }),
  deleteCalendarEvent: (id) => api(`/api/calendar-events/${id}`, { method: 'DELETE' }),

  maintenanceAreas: () => api('/api/maintenance/areas'),
  maintenanceReports: () => api('/api/maintenance'),
  maintenanceReport: (id) => api(`/api/maintenance/${id}`),
  createMaintenanceReport: (m) => api('/api/maintenance', { method: 'POST', body: JSON.stringify(m) }),
  updateMaintenanceReport: (id, m) => api(`/api/maintenance/${id}`, { method: 'PATCH', body: JSON.stringify(m) }),
  deleteMaintenanceReport: (id) => api(`/api/maintenance/${id}`, { method: 'DELETE' }),
  addMaintenancePhotos: (id, photos) => api(`/api/maintenance/${id}/photos`, { method: 'POST', body: JSON.stringify({ photos }) }),
  // staff_notes y photos van en un objeto para no romper a quien ya llamaba
  // completeMaintenanceReport(id, notas) con un string suelto (sigue andando).
  completeMaintenanceReport: (id, staffNotesOrOpts, maybePhotos) => {
    const opts = (staffNotesOrOpts && typeof staffNotesOrOpts === 'object')
      ? staffNotesOrOpts
      : { staff_notes: staffNotesOrOpts, photos: maybePhotos };
    return api(`/api/maintenance/${id}/complete`, { method: 'POST', body: JSON.stringify(opts) });
  },
  selfReportMaintenance: (m) => api('/api/maintenance/self-report', { method: 'POST', body: JSON.stringify(m) }),
};

// Las columnas de fecha/hora llegan distinto según el motor: en SQLite
// siempre son texto ("2026-09-20" o "2026-09-20 15:26:52"); en Postgres,
// las columnas TIMESTAMP llegan ya convertidas a objetos Date de JS. Esta
// función normaliza cualquiera de los dos casos.
function toJsDate(value) {
  if (value instanceof Date) return value;
  if (typeof value === 'string') {
    // Fecha sola ("2026-10-27", sin hora): medianoche LOCAL a propósito, no
    // UTC — así un due_date no se corre de día por el huso horario de quien
    // mira.
    if (value.length <= 10) return new Date(`${value}T00:00:00`);
    // Fecha+hora: nuestro formato interno (ver nowSqlTimestamp() en
    // routes/tasks.js, y datetime('now') de SQLite) es "YYYY-MM-DD
    // HH:MM:SS" EN UTC, sin indicar zona. Ronda 9, punto 1: si a este texto
    // sin zona solo se le cambiaba el espacio por "T" (como se hacía
    // antes), el motor de JS lo toma como si ya fuera hora LOCAL (así es
    // el estándar para un string de fecha+hora sin zona) en vez de UTC —
    // el resultado se veía 3 horas adelantado para alguien en Argentina
    // (UTC-3). Si el valor YA trae zona (termina en "Z" o un offset
    // +hh:mm/-hh:mm — p. ej. lo que llega de una columna TIMESTAMP de
    // Postgres), se deja tal cual; si no, se le agrega la "Z" para que se
    // interprete como UTC y se muestre convertido a la hora de quien mira.
    const iso = value.replace(' ', 'T');
    const hasZone = /[Zz]$|[+-]\d{2}:?\d{2}$/.test(iso);
    return new Date(hasZone ? iso : `${iso}Z`);
  }
  return new Date(value);
}

function fmtDate(value) {
  if (!value) return '';
  const d = toJsDate(value);
  if (isNaN(d)) return String(value);
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// Igual que fmtDate pero agrega la hora (para comentarios, notificaciones,
// leído, historial de Rutinas, etc). Ronda 9, punto 1: se fija la zona de
// Argentina explícitamente (en vez de confiar en el reloj/huso del
// dispositivo de quien mira), para que la hora mostrada sea siempre la de
// Argentina (UTC-3) sin depender de que cada celular/PC esté bien
// configurado.
function fmtDateTime(value) {
  if (!value) return '';
  const d = toJsDate(value);
  if (isNaN(d)) return String(value);
  return d.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' });
}

function isOverdue(iso) {
  if (!iso) return false;
  const d = new Date(iso.length <= 10 ? `${iso}T23:59:59` : iso);
  return d < new Date() && d.toDateString() !== new Date().toDateString();
}

// ¿Vence en las próximas 48hs (o ya venció) y no está completada? Se usa
// para las alertas de prioridad al entrar a la app.
function isDueSoon(iso, hoursAhead = 48) {
  if (!iso) return false;
  const d = new Date(`${iso}T23:59:59`);
  const limit = new Date(Date.now() + hoursAhead * 60 * 60 * 1000);
  return d <= limit;
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------------------------------------------------------------------
// Ronda 18, punto 2: causa real del doble cargado de puntos en Ranking
// (ver INFORME_RONDA_18.md) -- el botón "Guardar" no se deshabilitaba
// mientras se enviaba el pedido, así que un doble clic, un doble toque en
// el celular, o simplemente una conexión lenta con alguien impaciente,
// mandaban DOS pedidos al servidor. El pedido fue explícito en aplicar
// esto a TODOS los botones de guardar/enviar de la app, "idealmente con
// una función común" -- esta es esa función común, para no repetir la
// misma lógica de deshabilitar/reactivar en cada pantalla por separado.
//
// Uso (reemplaza un addEventListener('click', async () => {...}) común):
//   btn.addEventListener('click', withButtonLoading(btn, 'Guardando...', async () => {
//     ...el mismo código async que ya tenía el handler...
//   }));
//
// Mientras el handler está corriendo, el botón queda disabled y muestra
// loadingText; al terminar (ya sea que el handler haya tirado una
// excepción o no) se reactiva y vuelve a mostrar su texto original.  Si
// por algún motivo llega un segundo clic mientras el primero sigue en
// vuelo (ej. un toque doble que dispara dos eventos "click" casi
// juntos, antes de que el navegador llegue a pintar el estado disabled),
// ese segundo clic se ignora directamente acá, sin ni siquiera llamar al
// handler -- un resguardo extra además del disabled del DOM, no un
// reemplazo de la protección del backend (que sigue siendo la que
// importa de verdad: esta función es para que el pedido de más nunca
// llegue a mandarse, pero el servidor tiene que poder defenderse solo
// igual, por si alguna pantalla se queda vieja en el navegador de
// alguien o por cualquier otro motivo).
function withButtonLoading(btn, loadingText, handler) {
  return async (...args) => {
    if (btn.disabled) return;
    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = loadingText;
    try {
      await handler(...args);
    } finally {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  };
}

// Clave de idempotencia para un envío puntual -- un string distinto cada
// vez que se arma un pedido "nuevo" (por ejemplo, al abrir un formulario),
// NO cada vez que se hace clic en Guardar, para que reintentar el MISMO
// envío (por un error de red, por ejemplo) mande la MISMA clave y el
// backend lo pueda identificar como "esto ya lo intenté" en vez de como un
// envío distinto. randomUUID existe en todos los navegadores modernos
// (Chrome/Edge/Firefox/Safari recientes); el fallback de abajo es solo por
// las dudas de un navegador viejo sin esa función.
function genIdempotencyKey() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
  return `idk-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Sección 11.1: los links dentro de una descripción deben verse como
// hyperlinks clickeables, no como texto plano. Escapa primero (igual que
// escapeHtml, para que no se pueda inyectar HTML) y recién después envuelve
// las URLs (http/https/www.) en <a target=_blank>, así nunca se interpreta
// como markup lo que el usuario escribió.
function linkifyHtml(str) {
  const escaped = escapeHtml(str);
  const urlPattern = /((https?:\/\/|www\.)[^\s<]+)/gi;
  return escaped.replace(urlPattern, (match) => {
    const href = match.startsWith('http') ? match : `https://${match}`;
    return `<a href="${href}" target="_blank" rel="noopener">${match}</a>`;
  });
}

const PRIORITIES = ['baja', 'media', 'alta', 'urgente'];
const PRIORITY_LABEL = { baja: 'Baja', media: 'Media', alta: 'Alta', urgente: 'Urgente' };
const SHIFTS = ['mañana', 'tarde', 'noche'];
const SHIFT_LABEL = { 'mañana': 'Mañana', tarde: 'Tarde', noche: 'Noche' };
// Ronda 8, punto A4: se agrega 'quincenal' (cada 2 semanas, en los mismos
// días elegidos) entre 'semanal' y 'mensual'.
const RECURRENCE_FREQS = ['diaria', 'semanal', 'quincenal', 'mensual', 'anual'];
const RECURRENCE_LABEL = { diaria: 'Diaria', semanal: 'Semanal', quincenal: 'Quincenal', mensual: 'Mensual', anual: 'Anual' };
const WEEKDAY_LABEL = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
// Ronda 8, punto A4: para el modo mensual "primer/último X del mes"
// (recurrence_month_mode = 'nth_weekday'). -1 = "última", igual que valida
// el backend (validateRecurrence en tasks.js).
const WEEK_ORDINAL_LABEL = { 1: 'Primer', 2: 'Segundo', 3: 'Tercer', 4: 'Cuarto', '-1': 'Último' };
const WEEK_ORDINALS = [1, 2, 3, 4, -1];

// Ronda 8, parte B: Rutinas — espejo manual de las constantes de
// src/schema.js (igual criterio que PRIORITIES/SHIFTS arriba: el frontend
// no puede "require" un archivo del servidor, así que se duplican a mano).
const RUTINA_SECTORS = ['salas', 'banos', 'candy', 'hall', 'deposito', 'staff', 'administracion', 'otro'];
const RUTINA_SECTOR_LABEL = {
  salas: 'Salas', banos: 'Baños', candy: 'Candy', hall: 'Hall', deposito: 'Depósito',
  staff: 'Staff', administracion: 'Administración', otro: 'Otro',
};
const RUTINA_RESPONSIBLE_TYPES = ['staff', 'supervisor'];
const RUTINA_RESPONSIBLE_LABEL = { staff: 'Staff', supervisor: 'Supervisor' };
const RUTINA_FREQUENCIES = ['semanal', 'quincenal', 'mensual'];
const RUTINA_FREQUENCY_LABEL = { semanal: 'Semanal', quincenal: 'Quincenal (A/B)', mensual: 'Mensual' };
const RUTINA_MOMENTS = ['apertura', 'durante_dia', 'cierre'];
const RUTINA_MOMENT_LABEL = { apertura: 'Apertura', durante_dia: 'Durante el día', cierre: 'Cierre' };
const RUTINA_INSTANCE_STATUSES = ['pendiente', 'asignada', 'en_curso', 'terminada', 'validada', 'rehacer', 'parcial', 'reprogramada', 'no_hecha'];
// Ronda 14, punto 4: "terminada" pasa a mostrarse como "Realizada (falta
// validar)" (pedido explícito de rótulos) — es el mismo estado de siempre
// (Staff completó su tarea vinculada, pendiente de que un Supervisor/
// Gerencia valide), solo cambia el texto. El resto no cambia.
const RUTINA_STATUS_LABEL = {
  pendiente: 'Pendiente', asignada: 'Asignada', en_curso: 'En curso', terminada: 'Realizada (falta validar)',
  validada: 'Validada', rehacer: 'Rehacer', parcial: 'Parcial', reprogramada: 'Reprogramada', no_hecha: 'No hecha',
};
// Colores por estado, para las tarjetas del calendario semanal.
const RUTINA_STATUS_COLOR = {
  pendiente: 'muted', asignada: 'blue', en_curso: 'yellow', terminada: 'orange',
  validada: 'green', rehacer: 'danger', parcial: 'orange', reprogramada: 'blue', no_hecha: 'danger',
};

function progressColor(pct) {
  if (pct >= 100) return 'green';
  if (pct >= 50) return 'yellow';
  if (pct >= 1) return 'orange';
  return 'red';
}

// Redimensiona y comprime una foto en el navegador antes de subirla, para
// no llenar la base de datos con fotos pesadas de celular. Devuelve un
// data URL (base64) listo para mandar a la API.
//
// opts.preserveAlpha: si el archivo de origen es un PNG, exporta también a
// PNG (en vez del JPEG por defecto) para conservar el canal alfa. Un PNG
// convertido a JPEG pierde la transparencia y el navegador le agrega un
// fondo negro o blanco según su propio criterio de compositing (visible,
// por ejemplo, en el logo/marca de agua sobre el diseño del login). Las
// fotos normales (tareas, mantenimiento) no pasan esta opción y se siguen
// comprimiendo a JPEG como antes.
function compressImage(file, maxWidth = 1000, quality = 0.6, opts = {}) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Archivo de imagen inválido'));
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const keepPng = opts.preserveAlpha && /image\/png/i.test(file.type || '');
        resolve(keepPng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// Redirige a /login.html si no hay sesión. Devuelve el usuario logueado.
// Ronda 9, punto 7 (corrección encontrada en la auditoría final): también
// redirige a cambiar-password.html si la cuenta todavía tiene pendiente el
// cambio de contraseña obligatorio. Antes, esto SOLO se chequeaba en
// login.html (al loguearse, o al entrar ahí con una sesión ya activa) —
// cualquier otra pantalla protegida (Tablero, Rutinas, etc.) no lo hacía,
// así que una sesión que quedó a mitad de camino (se logueó, el backend le
// devolvió must_change_password:true, pero la persona cerró la pestaña sin
// cambiarla ni desloguearse) podía volver más tarde a cualquier pantalla
// con un bookmark y entrar directo, sin que se le exigiera el cambio.
// requireSession() corre en TODAS las pantallas protegidas (ver arriba),
// así que ponerlo acá cierra ese hueco en un solo lugar.
async function requireSession() {
  try {
    const user = await Api.me();
    if (user.must_change_password && window.location.pathname !== '/cambiar-password.html') {
      window.location.href = '/cambiar-password.html?forzado=1';
      return null;
    }
    startSessionWatch();
    return user;
  } catch {
    window.location.href = '/login.html';
    return null;
  }
}

// ---------------------------------------------------------------------
// Cierre automático de sesión por inactividad (ronda 5, secciones 16-17).
// Se arranca una sola vez por página, justo después de confirmar que hay
// sesión (requireSession, arriba) — así corre en TODAS las pantallas
// protegidas sin tener que agregar nada en cada HTML.
//
// "Actividad" = clicks, teclado, movimiento de mouse/touch relevante,
// scroll y navegación (cualquier llamada a la API). El backend es quien
// de verdad hace cumplir el límite (ver src/auth.js e isSessionActive en el
// middleware; ronda 7, punto 12: 120 minutos = 2 horas): esto de acá es la
// parte visible (avisar y mandar a Login apenas se cumple el plazo, en vez
// de esperar a que falle la próxima request) + mantener la sesión viva en
// el backend mientras haya actividad real, llamando a /api/auth/touch.
// ---------------------------------------------------------------------
const SESSION_IDLE_LIMIT_MS = 120 * 60 * 1000; // 120 minutos (2 horas)
const SESSION_TOUCH_MIN_INTERVAL_MS = 60 * 1000; // no más de 1 ping/minuto
let _sessionWatchStarted = false;
let _sessionLastActivity = Date.now();
let _sessionLastTouch = 0;
let _sessionIdleInterval = null;
const SESSION_ACTIVITY_EVENTS = ['click', 'keydown', 'mousemove', 'wheel', 'scroll', 'touchstart'];

function _onSessionActivity() {
  _sessionLastActivity = Date.now();
  if (_sessionLastActivity - _sessionLastTouch >= SESSION_TOUCH_MIN_INTERVAL_MS) {
    _sessionLastTouch = _sessionLastActivity;
    Api.touch().catch(() => { /* si falla, el chequeo de abajo o la próxima request ya lo detectan */ });
  }
}

async function _onSessionIdleTimeout() {
  stopSessionWatch();
  try { await Api.logout(); } catch { /* igual redirigimos */ }
  window.location.href = '/login.html?motivo=inactividad';
}

function startSessionWatch() {
  if (_sessionWatchStarted) return;
  _sessionWatchStarted = true;
  _sessionLastActivity = Date.now();
  SESSION_ACTIVITY_EVENTS.forEach((evt) => document.addEventListener(evt, _onSessionActivity, { passive: true }));
  _sessionIdleInterval = setInterval(() => {
    if (Date.now() - _sessionLastActivity >= SESSION_IDLE_LIMIT_MS) _onSessionIdleTimeout();
  }, 15 * 1000);
}

function stopSessionWatch() {
  if (!_sessionWatchStarted) return;
  _sessionWatchStarted = false;
  SESSION_ACTIVITY_EVENTS.forEach((evt) => document.removeEventListener(evt, _onSessionActivity));
  if (_sessionIdleInterval) { clearInterval(_sessionIdleInterval); _sessionIdleInterval = null; }
}

// ---------------------------------------------------------------------
// Selector múltiple tipo "lista desplegable" (para asignar personas a una
// tarea, destinatarios de notificaciones, etc). Cada persona/opción tiene
// un color fijo (según su id); lo elegido se muestra como tags de colores
// que se pueden sacar con la X sin abrir el panel, y el panel de abajo es
// compacto, con un puntito de color por fila en vez de espacios sueltos.
// ---------------------------------------------------------------------
const MULTISELECT_PALETTE = [
  '#2563eb', '#dc2626', '#16a34a', '#d97706', '#7c3aed',
  '#0891b2', '#db2777', '#65a30d', '#ea580c', '#4f46e5',
];
function multiselectColor(id) {
  const n = Math.abs(Number(id)) || 0;
  return MULTISELECT_PALETTE[n % MULTISELECT_PALETTE.length];
}

// Ronda 7, punto 3: cuando los ítems traen ".role" (los selectores de
// asignación de TAREAS, no el de objetivos, que sigue mandando nombres con
// el rol ya escrito adentro y no pasa "groupByRole") y se pide
// opts.groupByRole, el panel se arma en dos pasos: primero se elige el TIPO
// de usuario (rol) y recién ahí aparece la lista de personas de ese rol,
// con un buscador por nombre (sin distinguir mayúsculas/minúsculas) para no
// tener que desplazarse por una lista larga. La jerarquía en sí (quién
// puede ver a quién) NO se decide acá — eso sigue viniendo de afuera, en la
// lista "items" que ya llega filtrada (ver board.html/task-detail.js) — este
// componente solo agrupa y busca sobre lo que ya le pasaron.
function renderMultiSelect(container, items, selectedIds, opts = {}) {
  const placeholder = opts.placeholder || 'Elegí una o más personas';
  const groupByRole = !!opts.groupByRole;
  let selected = new Set((selectedIds || []).map(Number));
  let activeRole = '';
  let searchText = '';

  const rolesPresent = groupByRole
    ? [...new Set(items.map((it) => it.role).filter(Boolean))]
      .sort((a, b) => (typeof ROLES !== 'undefined' ? ROLES.indexOf(a) - ROLES.indexOf(b) : 0))
    : [];

  function roleLabel(role) {
    return (typeof ROLE_LABEL !== 'undefined' && ROLE_LABEL[role]) || role;
  }

  function renderOptionRow(it) {
    return `
      <label>
        <input type="checkbox" value="${it.id}" ${selected.has(Number(it.id)) ? 'checked' : ''}/>
        <span class="ms-dot" style="background:${multiselectColor(it.id)}"></span>
        <span class="ms-name">${escapeHtml(it.name)}</span>
      </label>
    `;
  }

  function visibleItems() {
    let list = items;
    if (groupByRole) list = activeRole ? list.filter((it) => it.role === activeRole) : [];
    if (searchText) {
      const q = searchText.trim().toLocaleLowerCase();
      if (q) list = list.filter((it) => it.name.toLocaleLowerCase().includes(q));
    }
    return list;
  }

  // Ronda 15, punto 6: fila "Seleccionar todos" — tilda/destilda TODO lo
  // que esté visible en ese momento (respeta el filtro de rol y el
  // buscador activos, nunca lo que no se está mostrando), con estado
  // intermedio cuando hay una mezcla, y un contador al lado. Reusa
  // visibleItems(), la MISMA lista que ya decide qué checkboxes se
  // dibujan — así "todos" siempre significa "todos los que se ven".
  function selectAllRowHtml(visible) {
    if (visible.length === 0) return '';
    const selectedCount = visible.filter((it) => selected.has(Number(it.id))).length;
    return `
      <label class="ms-select-all">
        <input type="checkbox" class="ms-select-all-cb" />
        <span>Seleccionar todos</span>
        <span class="ms-select-all-count">${selectedCount} de ${visible.length} seleccionados</span>
      </label>
    `;
  }

  // Ronda 15, punto 6: atajos por grupo para listas de personas agrupadas
  // por rol (pedido explícito: "Todos los supervisores" y "Todo el
  // staff") — un clic elige ese rol Y tilda a todos sus integrantes de
  // una vez, sin pisar lo que ya estuviera tildado de otros roles.
  const ROLE_SHORTCUT_LABEL = { supervisor: 'Todos los supervisores', staff_operaciones: 'Todo el staff' };
  function roleShortcutsHtml() {
    if (rolesPresent.length < 2) return '';
    return `
      <div class="ms-role-shortcuts">
        ${rolesPresent.map((r) => `<button type="button" class="btn secondary small ms-role-shortcut" data-role="${escapeHtml(r)}">${escapeHtml(ROLE_SHORTCUT_LABEL[r] || `Todos: ${roleLabel(r)}`)}</button>`).join('')}
      </div>
    `;
  }

  function panelBodyHtml() {
    if (!groupByRole) {
      const visible = visibleItems();
      return selectAllRowHtml(visible) + (visible.map(renderOptionRow).join('') || '<div class="empty-state" style="padding:8px 4px;">Sin opciones</div>');
    }
    const roleStep = `
      ${roleShortcutsHtml()}
      <div class="field" style="margin:0 0 8px;">
        <select class="ms-role-filter">
          <option value="">Elegí un tipo de usuario...</option>
          ${rolesPresent.map((r) => `<option value="${escapeHtml(r)}" ${activeRole === r ? 'selected' : ''}>${escapeHtml(roleLabel(r))}</option>`).join('')}
        </select>
      </div>
    `;
    if (!activeRole) {
      return roleStep + '<div class="empty-state" style="padding:8px 4px;">Elegí primero un tipo de usuario para ver a las personas.</div>';
    }
    const searchStep = `<input type="text" class="ms-search" placeholder="Buscar por nombre..." value="${escapeHtml(searchText)}" />`;
    const rows = visibleItems();
    const rowsHtml = selectAllRowHtml(rows) + (rows.map(renderOptionRow).join('') || '<div class="empty-state" style="padding:8px 4px;">Nadie con ese nombre.</div>');
    return roleStep + searchStep + rowsHtml;
  }

  container.innerHTML = `
    <div class="multiselect">
      <div class="multiselect-tags"></div>
      <button type="button" class="multiselect-toggle">+ ${escapeHtml(placeholder)}</button>
      <div class="multiselect-panel">${panelBodyHtml()}</div>
    </div>
  `;
  const root = container.querySelector('.multiselect');
  const tagsWrap = root.querySelector('.multiselect-tags');
  const toggle = root.querySelector('.multiselect-toggle');
  const panel = root.querySelector('.multiselect-panel');

  function wirePanelInputs() {
    panel.querySelectorAll('input[type=checkbox]:not(.ms-select-all-cb)').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = Number(cb.value);
        if (cb.checked) selected.add(id); else selected.delete(id);
        renderTags();
        syncSelectAllCheckbox();
      });
    });
    // Ronda 15, punto 6: "Seleccionar todos" opera SOLO sobre visibleItems()
    // (lo que el buscador/filtro de rol está mostrando en este momento),
    // nunca sobre la lista completa sin filtrar -- tildar todo no debe
    // agregar gente que ni siquiera se está viendo. Destildar uno después
    // sigue funcionando normal (es el mismo checkbox de siempre).
    const selectAllCb = panel.querySelector('.ms-select-all-cb');
    if (selectAllCb) {
      selectAllCb.addEventListener('change', () => {
        const visible = visibleItems();
        if (selectAllCb.checked) {
          visible.forEach((it) => selected.add(Number(it.id)));
        } else {
          visible.forEach((it) => selected.delete(Number(it.id)));
        }
        panel.querySelectorAll('input[type=checkbox]:not(.ms-select-all-cb)').forEach((cb) => {
          cb.checked = selected.has(Number(cb.value));
        });
        renderTags();
        syncSelectAllCheckbox();
      });
    }
    panel.querySelectorAll('.ms-role-shortcut').forEach((btn) => {
      btn.addEventListener('click', () => {
        const role = btn.dataset.role;
        items.filter((it) => it.role === role).forEach((it) => selected.add(Number(it.id)));
        activeRole = role;
        searchText = '';
        renderTags();
        renderPanelBody();
      });
    });
    const roleSel = panel.querySelector('.ms-role-filter');
    if (roleSel) {
      roleSel.addEventListener('change', () => {
        activeRole = roleSel.value;
        searchText = '';
        renderPanelBody();
      });
    }
    const searchInput = panel.querySelector('.ms-search');
    if (searchInput) {
      searchInput.addEventListener('click', (e) => e.stopPropagation());
      searchInput.addEventListener('input', () => {
        searchText = searchInput.value;
        renderPanelBody();
        panel.querySelector('.ms-search').focus();
      });
    }
    syncSelectAllCheckbox();
  }

  // Estado del checkbox "Seleccionar todos": tildado si TODO lo visible
  // está elegido, indeterminado (el guioncito de "algunos sí, algunos no")
  // si hay una mezcla, vacío si no hay ninguno -- y el contador al lado se
  // actualiza junto con eso, siempre en base a lo visible, no al total.
  function syncSelectAllCheckbox() {
    const selectAllCb = panel.querySelector('.ms-select-all-cb');
    if (!selectAllCb) return;
    const visible = visibleItems();
    const selectedCount = visible.filter((it) => selected.has(Number(it.id))).length;
    selectAllCb.checked = visible.length > 0 && selectedCount === visible.length;
    selectAllCb.indeterminate = selectedCount > 0 && selectedCount < visible.length;
    const countEl = panel.querySelector('.ms-select-all-count');
    if (countEl) countEl.textContent = `${selectedCount} de ${visible.length} seleccionados`;
  }

  function renderPanelBody() {
    panel.innerHTML = panelBodyHtml();
    wirePanelInputs();
    // Si quedó un buscador con texto, el foco se pierde al rearmar el HTML —
    // se lo devuelve, con el cursor al final, para poder seguir escribiendo.
    const searchInput = panel.querySelector('.ms-search');
    if (searchInput && document.activeElement !== searchInput && searchText) {
      searchInput.focus();
      searchInput.setSelectionRange(searchInput.value.length, searchInput.value.length);
    }
  }

  function renderTags() {
    const chosen = items.filter((it) => selected.has(Number(it.id)));
    tagsWrap.innerHTML = chosen.map((it) => `
      <span class="ms-tag" style="background:${multiselectColor(it.id)}22; color:${multiselectColor(it.id)}; border-color:${multiselectColor(it.id)}55;" data-id="${it.id}">
        ${escapeHtml(it.name)}
        <button type="button" class="ms-tag-remove" data-id="${it.id}" title="Quitar">&times;</button>
      </span>
    `).join('');
    tagsWrap.style.display = chosen.length ? 'flex' : 'none';
    toggle.textContent = chosen.length ? `+ Agregar más` : `+ ${placeholder}`;
    tagsWrap.querySelectorAll('.ms-tag-remove').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.id);
        selected.delete(id);
        const cb = panel.querySelector(`input[value="${id}"]`);
        if (cb) cb.checked = false;
        renderTags();
      });
    });
  }
  renderTags();
  wirePanelInputs();

  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelectorAll('.multiselect-panel.open').forEach((p) => { if (p !== panel) p.classList.remove('open'); });
    panel.classList.toggle('open');
  });
  panel.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => panel.classList.remove('open'));

  return {
    getSelected: () => [...selected],
    setSelected: (ids) => {
      selected = new Set((ids || []).map(Number));
      panel.querySelectorAll('input[type=checkbox]').forEach((cb) => { cb.checked = selected.has(Number(cb.value)); });
      renderTags();
    },
  };
}

// Ronda 15, punto 6: "Seleccionar todos" para una lista simple de
// checkboxes ya renderizada (p.ej. Áreas/Sucursales al crear o editar un
// usuario en admin.html) — a diferencia de renderMultiSelect (que arma TODO
// el panel desde cero), acá los checkboxes YA existen en el DOM, armados a
// mano por cada pantalla con su propio innerHTML; esta función solo les
// agrega la fila de control arriba, sin tocar cómo se dibuja cada opción.
// Se llama DESPUÉS de poner el innerHTML con las opciones (y de nuevo cada
// vez que esa lista se vuelve a dibujar, p.ej. al reabrir el modal).
function attachSelectAllToCheckboxList(container) {
  if (!container) return;
  // :not(.ms-select-all-cb) es imprescindible: el propio checkbox de
  // "Seleccionar todos" también es un input[type=checkbox] DENTRO del
  // mismo container una vez insertado, así que sin excluirlo se contaría
  // a sí mismo en el total (bug encontrado en la prueba visual: contaba
  // 6 de 6 con solo 5 opciones reales).
  const checkboxes = () => [...container.querySelectorAll('input[type=checkbox]:not(.ms-select-all-cb)')];
  const boxes = checkboxes();
  if (boxes.length === 0) return;
  // Si ya se había llamado antes sobre este mismo container (p.ej. un
  // segundo loadAreas()), se saca la fila vieja para no duplicarla.
  const existing = container.querySelector('.ms-select-all');
  if (existing) existing.remove();

  const row = document.createElement('label');
  row.className = 'ms-select-all';
  row.innerHTML = `<input type="checkbox" class="ms-select-all-cb" /><span>Seleccionar todos</span><span class="ms-select-all-count"></span>`;
  container.insertBefore(row, container.firstChild);
  const selectAllCb = row.querySelector('.ms-select-all-cb');
  const countEl = row.querySelector('.ms-select-all-count');

  function sync() {
    const boxesNow = checkboxes();
    const checkedCount = boxesNow.filter((cb) => cb.checked).length;
    selectAllCb.checked = boxesNow.length > 0 && checkedCount === boxesNow.length;
    selectAllCb.indeterminate = checkedCount > 0 && checkedCount < boxesNow.length;
    countEl.textContent = `${checkedCount} de ${boxesNow.length} seleccionados`;
  }
  boxes.forEach((cb) => cb.addEventListener('change', sync));
  selectAllCb.addEventListener('change', () => {
    checkboxes().forEach((cb) => { cb.checked = selectAllCb.checked; });
    sync();
  });
  sync();
}

// ---------------------------------------------------------------------
// Barra superior, común a todas las páginas. Incluye el logo (si el
// gerente configuró uno) y la campanita de notificaciones.
// ---------------------------------------------------------------------
function renderTopbar(user, activePage) {
  // OPERACIONES: solo los tableros de Operaciones (nunca Mantenimiento ni
  // Administración, que tienen su propia sección de navegación).
  const links = [
    { href: '/board.html', label: 'Operaciones', roles: OPS_NAV_ROLES },
    // Ronda 8, parte B: Rutinas es un módulo separado de Tareas/Tablero —
    // Gerencia (sin restricción) y Supervisor (acotado a sus sucursales)
    // ven el calendario semanal y validan; Staff no tiene este link (sus
    // rutinas de hoy están dentro de "Mi Tablero").
    { href: '/rutinas.html', label: 'Rutinas', roles: RUTINAS_NAV_ROLES },
    // Ronda 8, punto B3c: Staff de Operaciones ahora también entra a "Mi
    // Tablero" (MI_TABLERO_ACCESS_ROLES = PERSONAL_TASK_ROLES + staff_operaciones)
    // pero solo ve ahí la sección "Mis rutinas de hoy" — nunca tareas
    // personales ni "Asignadas a mí" (ver mi-tablero.html).
    { href: '/mi-tablero.html', label: 'Mi Tablero', roles: MI_TABLERO_ACCESS_ROLES },
    { href: '/calendario.html', label: 'Calendario', roles: CALENDAR_VIEW_ROLES },
    { href: '/objetivos.html', label: 'Objetivos', roles: OPS_NAV_ROLES },
    // Ronda 17, punto 1: Ranking Mensual — mismo alcance que Objetivos
    // (circuito de Operaciones), Staff incluido (lo pide ver el pedido).
    { href: '/ranking.html', label: 'Ranking', roles: RANKING_VIEW_ROLES },
    // Ronda 10, punto 6: Devoluciones es un módulo nuevo, separado de
    // Objetivos (que tiene puntaje) — Gerencia sin restricción + Supervisor
    // acotado a su sucursal; Staff NUNCA (ni este link ni el acceso por
    // API, ver src/routes/devoluciones.js).
    { href: '/devoluciones.html', label: 'Devoluciones', roles: DEVOLUCIONES_NAV_ROLES },
    { href: '/mantenimiento.html', label: 'Mantenimiento', roles: MAINT_NAV_ROLES },
    { href: '/reportes.html', label: 'Reportes', roles: REPORTS_NAV_ROLES },
    { href: '/notificaciones.html', label: 'Notificaciones', roles: ROLES },
    { href: '/admin.html', label: 'Administración', roles: ADMIN_NAV_ROLES },
  ].filter((l) => l.roles.includes(user.role));

  // Ronda 15, punto 3: cada link guarda su propio <a> ya armado, para poder
  // repartirlos después entre "visibles en la barra" y "adentro de Más ▾"
  // sin tener que volver a generar el HTML.
  const navItemsHtml = links.map((l) => `<a href="${l.href}" class="${activePage === l.href ? 'active' : ''}" data-href="${l.href}">${l.label}${l.href === '/notificaciones.html' ? '<span class="notif-badge" id="notifBadge" style="display:none"></span>' : ''}</a>`);

  // Iniciales para el ícono del usuario (1 o 2 letras, de la primera y
  // segunda palabra del nombre) — ej. "Rocío Nievas" -> "RN".
  const initials = (user.name || '')
    .trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

  // Logo: se cachea en localStorage para poder mostrarlo de entrada, sin
  // esperar el fetch de /api/settings. Así se evita que en cada navegación
  // entre páginas (esta app no es una SPA: cada link recarga la página)
  // aparezca primero el texto "🎬 Cine Gestión" y recién después el logo
  // configurado, generando un parpadeo. La primera vez que se abre la app
  // (sin nada todavía en caché) se muestra un espacio neutro en vez de
  // texto, hasta que se sepa si hay logo o no.
  document.getElementById('topbar').innerHTML = `
    <div class="brand" id="brandLogo">${brandLogoInitialHtml()}</div>
    <nav id="topbarNav">
      ${navItemsHtml.join('')}
      <div class="nav-more-wrap" id="navMoreWrap" style="display:none;">
        <button class="nav-more-btn" id="navMoreBtn" type="button" aria-haspopup="true">Más <span aria-hidden="true">▾</span></button>
        <div class="nav-more-menu" id="navMoreMenu"></div>
      </div>
    </nav>
    <button class="topbar-hamburger" id="topbarHamburgerBtn" title="Menú" aria-label="Abrir menú">☰</button>
    <div class="user-menu" id="userMenuWrap">
      <button class="user-menu-btn" id="userMenuBtn" type="button" aria-haspopup="true" title="${escapeHtml(user.name)} · ${escapeHtml(ROLE_LABEL[user.role] || user.role)}">
        <span class="user-avatar">${escapeHtml(initials)}</span>
      </button>
      <div class="user-menu-dropdown" id="userMenuDropdown">
        <div class="user-menu-name">${escapeHtml(user.name)}</div>
        <div class="pill">${escapeHtml(ROLE_LABEL[user.role] || user.role)}</div>
        <button class="btn secondary small" id="logoutBtn" style="margin-top:8px; width:100%;">Salir</button>
      </div>
    </div>
  `;
  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await Api.logout();
    window.location.href = '/login.html';
  });

  // Menú hamburguesa (solo visible en pantallas chicas, vía CSS): abre/cierra
  // la navegación como un panel desplegable con las mismas opciones ya
  // filtradas por rol de arriba. Se cierra al elegir una opción, al hacer
  // click afuera, o al agrandar la ventana.
  const hamburgerBtn = document.getElementById('topbarHamburgerBtn');
  const topbarNav = document.getElementById('topbarNav');
  hamburgerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    topbarNav.classList.toggle('open');
  });
  topbarNav.addEventListener('click', (e) => e.stopPropagation());

  // Menú "Más ▾" (desktop): los links que no entran en la fila se mueven
  // acá — ver fitTopbarNav() más abajo.
  const navMoreWrap = document.getElementById('navMoreWrap');
  const navMoreBtn = document.getElementById('navMoreBtn');
  navMoreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    navMoreWrap.classList.toggle('open');
  });

  // Menú de usuario (nombre/rol/Salir), siempre como desplegable desde el
  // ícono de iniciales — así la barra nunca necesita una segunda línea por
  // un nombre largo, sin importar el ancho de pantalla.
  const userMenuWrap = document.getElementById('userMenuWrap');
  const userMenuBtn = document.getElementById('userMenuBtn');
  userMenuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    userMenuWrap.classList.toggle('open');
  });

  document.addEventListener('click', () => {
    topbarNav.classList.remove('open');
    navMoreWrap.classList.remove('open');
    userMenuWrap.classList.remove('open');
  });

  fitTopbarNav();
  // Ronda 15, punto 3: recalcular qué entra en la fila cada vez que cambia
  // el ancho de la ventana (pasar de notebook a proyector, girar una
  // tablet, etc.) — no solo una vez al cargar la página.
  window.addEventListener('resize', debounce(fitTopbarNav, 150));

  applyBrandLogo();
  refreshNotifBadge();
}

// Sección reusable: evita disparar el recálculo en cada pixel durante un
// resize (podría ser costoso si hay muchos links) — espera a que el ancho
// se "asiente" un rato antes de recalcular.
function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// Ronda 15, punto 3: la barra de navegación nunca pasa a una segunda línea
// ni queda con scroll horizontal — si no entran todos los links en el
// ancho disponible, los que sobran (de atrás para adelante) se mueven
// adentro del menú "Más ▾". Por debajo de 900px esto no aplica: el CSS ya
// oculta <nav> y lo reemplaza por el panel del menú hamburguesa (que
// siempre muestra TODOS los links, sin recorte), así que ahí no hace falta
// medir nada.
function fitTopbarNav() {
  const nav = document.getElementById('topbarNav');
  const moreWrap = document.getElementById('navMoreWrap');
  const moreMenu = document.getElementById('navMoreMenu');
  if (!nav || !moreWrap) return;
  if (window.innerWidth <= 900) {
    // Modo hamburguesa: se devuelven todos los links "Más" a la barra (en
    // ese panel entran todos, no hace falta recortar) y se esconde "Más".
    while (moreMenu.firstChild) nav.insertBefore(moreMenu.firstChild, moreWrap);
    moreWrap.style.display = 'none';
    return;
  }
  // Se devuelven primero todos los links que estaban en "Más" a la barra
  // principal, para volver a medir desde cero (si la ventana se agrandó,
  // puede que ahora entren todos).
  while (moreMenu.firstChild) nav.insertBefore(moreMenu.firstChild, moreWrap);
  moreWrap.style.display = 'none';

  // ":scope > a" (no descendientes): los <a> que ya están adentro de
  // #navMoreMenu NO cuentan como "visibles en la barra".
  const links = () => [...nav.querySelectorAll(':scope > a[data-href]')];
  let guard = 0; // nunca debería hacer falta más vueltas que links hay, pero por si acaso no queda colgado
  while (nav.scrollWidth > nav.clientWidth + 1 && links().length > 0 && guard < 50) {
    guard++;
    moreWrap.style.display = 'inline-flex';
    const visible = links();
    const last = visible[visible.length - 1];
    moreMenu.insertBefore(last, moreMenu.firstChild);
  }
}

const BRAND_LOGO_CACHE_KEY = 'cg_logo_cache_v1';
function brandLogoInitialHtml() {
  let cached = null;
  try { cached = localStorage.getItem(BRAND_LOGO_CACHE_KEY); } catch { /* localStorage no disponible */ }
  if (cached === 'none') return '🎬 Cine Gestión';
  if (cached) return `<img src="${cached}" alt="Logo" class="brand-logo-img" />`;
  // Todavía no sabemos si hay logo configurado: ni texto ni imagen, para no
  // mostrar algo que después haya que reemplazar (eso es justamente el
  // parpadeo que se busca eliminar). Un espacio en blanco del mismo alto es
  // imperceptible y dura, como máximo, un solo primer load.
  return '<span class="brand-placeholder">&nbsp;</span>';
}

async function applyBrandLogo() {
  try {
    const { logo_data_url } = await Api.settings();
    try { localStorage.setItem(BRAND_LOGO_CACHE_KEY, logo_data_url || 'none'); } catch { /* localStorage no disponible */ }
    const brand = document.getElementById('brandLogo');
    if (!brand) return;
    if (logo_data_url) {
      // Evita re-pintar si ya se había mostrado el mismo logo desde caché.
      const currentImg = brand.querySelector('img.brand-logo-img');
      if (!currentImg || currentImg.src !== logo_data_url) {
        brand.innerHTML = `<img src="${logo_data_url}" alt="Logo" class="brand-logo-img" />`;
      }
    } else if (!brand.querySelector('img.brand-logo-img')) {
      brand.textContent = '🎬 Cine Gestión';
    }
  } catch { /* si falla, se queda con lo que ya se mostró desde la caché */ }
}

async function refreshNotifBadge() {
  const badge = document.getElementById('notifBadge');
  if (!badge) return;
  try {
    const list = await Api.notifications();
    const unread = list.filter((n) => !n.read_at).length;
    if (unread > 0) {
      badge.textContent = unread > 9 ? '9+' : String(unread);
      badge.style.display = 'inline-flex';
    } else {
      badge.style.display = 'none';
    }
  } catch { /* silencioso */ }
}
