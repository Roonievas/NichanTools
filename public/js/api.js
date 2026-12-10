// Helpers comunes para todas las páginas.

// Chequeo de rendimiento: varias partes de una misma pantalla (la barra de
// arriba, el aviso de notificaciones, la pantalla en sí) pedían lo mismo al
// mismo tiempo. Si ya hay una lectura (GET) idéntica en curso, se comparte
// esa respuesta en vez de pedirla otra vez. Solo mientras está en curso: no
// se guarda nada, así que los datos son siempre los del momento. Cada quien
// recibe su propia copia (el texto se interpreta por separado).
const apiInFlight = new Map();
function apiFetchText(path, options) {
  const send = () => fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    credentials: 'same-origin',
  }).then(async (res) => ({ status: res.status, ok: res.ok, text: await res.text() }));
  const esLectura = !options.method || String(options.method).toUpperCase() === 'GET';
  if (!esLectura || options.body || options.headers || options.signal) return send();
  if (apiInFlight.has(path)) return apiInFlight.get(path);
  const p = send().finally(() => apiInFlight.delete(path));
  apiInFlight.set(path, p);
  return p;
}

async function api(path, options = {}) {
  const res = await apiFetchText(path, options);
  let data = null;
  try { data = JSON.parse(res.text); } catch { /* respuesta no-JSON */ }
  // Sección 17: si el backend ya cerró la sesión (por inactividad o
  // cualquier otro motivo), ninguna pantalla protegida puede seguir
  // mostrándose como si la sesión siguiera activa — se redirige a Login
  // apenas se detecta, en vez de dejar al usuario "adentro" con requests
  // que van a seguir fallando. Se excluye /api/login (ahí un 401 es
  // "usuario o contraseña incorrectos", un error normal del formulario,
  // no una sesión vencida) y la propia login.html.
  if (res.status === 401 && path !== '/api/login' && !/\/login\.html/.test(window.location.pathname)) {
    stopSessionWatch();
    clearNavSessionState();
    window.location.href = '/login.html?motivo=sesion';
    throw new Error((data && data.error) || 'Sesión expirada');
  }
  if (!res.ok) {
    // El error lleva el estado y el cuerpo, para los casos en que el servidor
    // manda datos junto con el mensaje (p. ej. qué falta confirmar).
    const err = new Error((data && data.error) || `Error ${res.status}`);
    err.status = res.status; err.data = data;
    throw err;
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
  auditLogOptions: () => api('/api/audit-log/options'),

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

  reportModules: () => api('/api/reports/modules'),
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


  // Ronda 21, punto 6.1: vista = 'pendientes' | 'leidas' (sin parámetro: todas).
  notifications: (params = {}) => api(`/api/notifications${params.vista ? `?vista=${encodeURIComponent(params.vista)}` : ''}`),
  markNotificationRead: (id) => api(`/api/notifications/${id}/read`, { method: 'POST' }),
  sentNotifications: () => api('/api/notifications/sent'),
  notificationRecipientOptions: () => api('/api/notifications/recipients-options'),
  sendNotification: (n) => api('/api/notifications', { method: 'POST', body: JSON.stringify(n) }),
  reactToNotification: (id, reaction) => api(`/api/notifications/${id}/reaction`, { method: 'POST', body: JSON.stringify({ reaction }) }),
  notificationReplies: (id, threadUserId) => api(`/api/notifications/${id}/replies${threadUserId ? `?thread_user_id=${threadUserId}` : ''}`),
  // Ronda 22, punto 6: threadUserId solo lo usa el remitente (a qué destinatario responde).
  replyToNotification: (id, body, threadUserId) => api(`/api/notifications/${id}/replies`, { method: 'POST', body: JSON.stringify({ body, thread_user_id: threadUserId || undefined }) }),

  // La configuración (trae el logo) se pide desde varios lugares al abrir una
  // pantalla: se reutiliza la misma respuesta durante unos segundos. Al
  // guardar cambios se descarta.
  settings: () => {
    const c = Api._settingsCache;
    if (c && Date.now() - c.at < 10000) return c.promise.then((d) => JSON.parse(JSON.stringify(d)));
    const promise = api('/api/settings');
    Api._settingsCache = { at: Date.now(), promise };
    promise.catch(() => { if (Api._settingsCache && Api._settingsCache.promise === promise) Api._settingsCache = null; });
    return promise.then((d) => JSON.parse(JSON.stringify(d)));
  },
  updateSettings: (s) => { Api._settingsCache = null; return api('/api/settings', { method: 'PATCH', body: JSON.stringify(s) }).finally(() => { Api._settingsCache = null; }); },

  calendarEvents: (year, month) => api(`/api/calendar-events?year=${year}&month=${month}`),
  calendarEvent: (id) => api(`/api/calendar-events/${id}`),
  createCalendarEvent: (e) => api('/api/calendar-events', { method: 'POST', body: JSON.stringify(e) }),
  updateCalendarEvent: (id, e) => api(`/api/calendar-events/${id}`, { method: 'PATCH', body: JSON.stringify(e) }),
  deleteCalendarEvent: (id) => api(`/api/calendar-events/${id}`, { method: 'DELETE' }),

  maintenanceAreas: () => api('/api/maintenance/areas'),
  // Ronda 21, punto 1.2: estado = 'activas' | 'archivadas' (sin parámetro: todas).
  maintenanceReports: (estado, sucursalId) => {
    const q = new URLSearchParams();
    if (estado) q.set('estado', estado);
    if (sucursalId) q.set('sucursal_id', String(sucursalId));
    const qs = q.toString();
    return api(`/api/maintenance${qs ? `?${qs}` : ''}`);
  },
  // Ronda 22, punto 4.5: solo Gerente de Mantenimiento (validado en backend).
  // Ronda 23, punto 1.2: corregir datos de una observación (Gerente de Mantenimiento / Admin General).
  updateMaintenanceData: (id, data) => api(`/api/maintenance/${id}/datos`, { method: 'PATCH', body: JSON.stringify(data) }),
  setMaintenanceRead: (id, isRead) => api(`/api/maintenance/${id}/read`, { method: 'PATCH', body: JSON.stringify({ is_read: !!isRead }) }),
  setMaintenanceStatus: (id, status, note) => api(`/api/maintenance/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status, note }) }),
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

  // Ronda 21, punto 2: Controles periódicos.
  controlesMeta: () => api('/api/controles/meta'),
  addControlCatalogValue: (c) => api('/api/controles/catalog', { method: 'POST', body: JSON.stringify(c) }),
  setControlCatalogActive: (id, active) => api(`/api/controles/catalog/${id}`, { method: 'PATCH', body: JSON.stringify({ active }) }),
  setLucesSistema: (sucursalId, luces_sistema) => api(`/api/controles/luces-config/${sucursalId}`, { method: 'PATCH', body: JSON.stringify({ luces_sistema }) }),
  controlList: (kind, params = {}) => api(`/api/controles/${kind}?${new URLSearchParams(params).toString()}`),
  controlGet: (kind, id) => api(`/api/controles/${kind}/${id}`),
  controlCreate: (kind, body) => api(`/api/controles/${kind}`, { method: 'POST', body: JSON.stringify(body) }),
  controlUpdate: (kind, id, body) => api(`/api/controles/${kind}/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  controlDelete: (kind, id) => api(`/api/controles/${kind}/${id}`, { method: 'DELETE' }),
  controlRondaBase: (kind, sucursalId) => api(`/api/controles/${kind}/ronda-base?sucursal_id=${encodeURIComponent(sucursalId)}`),
  controlRonda: (kind, body) => api(`/api/controles/${kind}/ronda`, { method: 'POST', body: JSON.stringify(body) }),

  // Ronda 21, punto 3: Procedimientos.
  procedures: () => api('/api/procedures'),
  createProcedure: (p) => api('/api/procedures', { method: 'POST', body: JSON.stringify(p) }),
  updateProcedure: (id, p) => api(`/api/procedures/${id}`, { method: 'PATCH', body: JSON.stringify(p) }),
  deleteProcedure: (id) => api(`/api/procedures/${id}`, { method: 'DELETE' }),
  procedureFileUrl: (id, download) => `/api/procedures/${id}/file${download ? '?download=1' : ''}`,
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
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = loadingText;
    try {
      await handler(...args);
    } finally {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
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
  // Ronda 23, punto 4.1: en las pantallas que cargan ui-kit.js, las fotos
  // pasan por prepareImageForUpload (decodifica sin base64, respeta la
  // orientación, siempre JPEG y avisa con un mensaje claro si falla). Los
  // PNG que tienen que conservar transparencia (logo) siguen por el camino
  // de siempre.
  if (typeof prepareImageForUpload === 'function' && !opts.preserveAlpha) {
    return prepareImageForUpload(file, { maxSide: Math.max(1000, maxWidth) }).then((r) => r.dataUrl);
  }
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
// Ronda 22, punto 1.2: la última actividad se comparte entre TODAS las
// pestañas abiertas (localStorage). Antes cada pestaña tenía su propio
// reloj: una pestaña olvidada en segundo plano llegaba a los 120 minutos y
// llamaba a /api/logout, cerrando la sesión (que es UNA sola, compartida)
// aunque la persona estuviera trabajando en otra pestaña.
const SESSION_SHARED_ACTIVITY_KEY = 'cg_last_activity_v1';
let _sessionWatchStarted = false;
let _sessionLastActivity = Date.now();
let _sessionLastTouch = 0;
let _sessionIdleInterval = null;
let _sessionCheckingIdle = false;
const SESSION_ACTIVITY_EVENTS = ['click', 'keydown', 'mousemove', 'wheel', 'scroll', 'touchstart'];

function _sharedLastActivity() {
  let shared = 0;
  try { shared = Number(localStorage.getItem(SESSION_SHARED_ACTIVITY_KEY)) || 0; } catch { /* no disponible */ }
  return Math.max(shared, _sessionLastActivity);
}

function _onSessionActivity() {
  _sessionLastActivity = Date.now();
  if (_sessionLastActivity - _sessionLastTouch >= SESSION_TOUCH_MIN_INTERVAL_MS) {
    _sessionLastTouch = _sessionLastActivity;
    try { localStorage.setItem(SESSION_SHARED_ACTIVITY_KEY, String(_sessionLastActivity)); } catch { /* no disponible */ }
    Api.touch().catch(() => { /* si falla, el chequeo de abajo o la próxima request ya lo detectan */ });
  }
}

async function _onSessionIdleTimeout() {
  if (_sessionCheckingIdle) return;
  _sessionCheckingIdle = true;
  try {
    // El servidor es quien decide: si la sesión sigue viva (actividad en
    // otra pestaña o dispositivo), NO se cierra; solo se resincroniza el
    // reloj local con lo que le queda realmente.
    let status = null;
    try {
      const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
      if (res.ok) status = await res.json();
    } catch { /* sin conexión: no se cierra por un error de red */ }
    if (!status) return; // error de red/servidor: se reintenta en el próximo chequeo
    if (status.active && status.remaining_ms > 0) {
      _sessionLastActivity = Date.now() - (SESSION_IDLE_LIMIT_MS - status.remaining_ms);
      return;
    }
    stopSessionWatch();
    clearNavSessionState();
    try { await Api.logout(); } catch { /* igual redirigimos */ }
    window.location.href = '/login.html?motivo=inactividad';
  } finally {
    _sessionCheckingIdle = false;
  }
}

function startSessionWatch() {
  if (_sessionWatchStarted) return;
  _sessionWatchStarted = true;
  _sessionLastActivity = Date.now();
  try { localStorage.setItem(SESSION_SHARED_ACTIVITY_KEY, String(_sessionLastActivity)); } catch { /* no disponible */ }
  SESSION_ACTIVITY_EVENTS.forEach((evt) => document.addEventListener(evt, _onSessionActivity, { passive: true }));
  _sessionIdleInterval = setInterval(() => {
    if (Date.now() - _sharedLastActivity() >= SESSION_IDLE_LIMIT_MS) _onSessionIdleTimeout();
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

// Selector de personas (asignados, destinatarios). Se usa en tareas,
// objetivos y notificaciones.
//   items: [{ id, name, role?, sucursales?: [{ id, name }] }]
//   opts:  { placeholder }
// Lo que se ve:
//   - Arriba, las personas elegidas como chips (avatar con iniciales, nombre
//     y "×"); si son muchas, "+N más" las despliega.
//   - Un panel (popover en PC, hoja inferior en el celular) con: buscador,
//     filtro por rol en píldoras con contador, filtro por complejo (solo si
//     la lista trae gente de más de un complejo), la lista agrupada por rol
//     con "Seleccionar todo el grupo", y un pie fijo con el total elegido,
//     "Limpiar" y "Listo".
// Qué personas se pueden elegir NO se decide acá: la lista "items" ya llega
// filtrada por permisos desde cada pantalla (y el backend vuelve a validar).
// La selección vive en el Set "selected" y getSelected() sale de ahí, nunca
// del DOM: ningún control auxiliar ("Seleccionar todo el grupo", filtros)
// puede terminar enviado como si fuera el id de una persona.
const MS_ROLE_PILL = {
  admin_general: 'Administración',
  directora_operaciones: 'Dirección',
  gerente_operaciones: 'Gerencia',
  gerente_mantenimiento: 'Gerencia Mant.',
  supervisor: 'Supervisores',
  staff_operaciones: 'Staff',
  staff_mantenimiento: 'Staff Mant.',
  proyeccionista: 'Proyección',
  staff_inventario: 'Inventario',
};
// Orden de los grupos y de las píldoras: primero a quienes más se les asigna.
const MS_ROLE_ORDER = ['supervisor', 'staff_operaciones', 'proyeccionista', 'staff_inventario', 'staff_mantenimiento', 'gerente_operaciones', 'gerente_mantenimiento', 'directora_operaciones', 'admin_general'];
const MS_CHIPS_MAX = 6;
let msSeq = 0;

function msInitials(name) {
  const words = String(name || '').replace(/[()]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = [...words[0]][0] || '';
  const second = words.length > 1 ? ([...words[words.length - 1]][0] || '') : '';
  return (first + second).toLocaleUpperCase();
}
function msNorm(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase().trim();
}

function renderMultiSelect(container, items, selectedIds, opts = {}) {
  const placeholder = opts.placeholder || 'Elegí una o más personas';
  const uid = `ms${++msSeq}`;
  items = (items || []).map((it) => ({ ...it, id: Number(it.id), _norm: msNorm(it.name) }));
  const validIds = new Set(items.map((it) => it.id));
  let selected = new Set((selectedIds || []).map(Number));
  let activeRole = '';
  let activeSucursal = '';
  let searchText = '';
  let chipsExpanded = false;

  const roleOrder = (r) => { const i = MS_ROLE_ORDER.indexOf(r); return i < 0 ? 999 : i; };
  const roleLabel = (r) => (typeof ROLE_LABEL !== 'undefined' && ROLE_LABEL[r]) || r;
  const rolesPresent = [...new Set(items.map((it) => it.role).filter(Boolean))].sort((a, b) => roleOrder(a) - roleOrder(b));
  const grouped = rolesPresent.length > 0;
  const sucursalMap = new Map();
  for (const it of items) for (const s of (it.sucursales || [])) sucursalMap.set(String(s.id), s.name);
  const sucursales = [...sucursalMap].map(([id, name]) => ({ id, name })).sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));
  const multiSucursal = sucursales.length > 1;

  const inSucursal = (it) => !activeSucursal || (it.sucursales || []).some((s) => String(s.id) === activeSucursal);
  function visibleItems() {
    const q = msNorm(searchText);
    return items.filter((it) => (!activeRole || it.role === activeRole) && inSucursal(it) && (!q || it._norm.includes(q)));
  }
  function visibleGroups() {
    const list = visibleItems();
    if (!grouped) return list.length ? [{ key: '', label: 'Personas', list }] : [];
    const out = [];
    for (const r of rolesPresent) {
      const sub = list.filter((it) => it.role === r);
      if (sub.length) out.push({ key: r, label: roleLabel(r), list: sub });
    }
    const sinRol = list.filter((it) => !it.role);
    if (sinRol.length) out.push({ key: '_', label: 'Otros', list: sinRol });
    return out;
  }

  const avatar = (it) => `<span class="ms-avatar" style="background:${multiselectColor(it.id)}" aria-hidden="true">${escapeHtml(msInitials(it.name))}</span>`;
  function sucursalBadge(it) {
    const list = it.sucursales || [];
    if (!list.length) return '';
    const text = list.length > 2 ? `${list.length} complejos` : list.map((s) => s.name).join(' · ');
    return `<span class="ms-badge" title="${escapeHtml(list.map((s) => s.name).join(', '))}">${escapeHtml(text)}</span>`;
  }
  function rowHtml(it) {
    const on = selected.has(it.id);
    return `
      <label class="ms-row${on ? ' is-on' : ''}">
        <input type="checkbox" class="ms-cb" value="${it.id}" ${on ? 'checked' : ''} />
        ${avatar(it)}
        <span class="ms-row-text">
          <span class="ms-name">${escapeHtml(it.name)}</span>
          ${it.role || (it.sucursales || []).length ? `<span class="ms-row-meta">${it.role ? `<span>${escapeHtml(roleLabel(it.role))}</span>` : ''}${sucursalBadge(it)}</span>` : ''}
        </span>
      </label>`;
  }
  function groupActionLabel(g) {
    return g.list.every((it) => selected.has(it.id)) ? 'Quitar todo el grupo' : 'Seleccionar todo el grupo';
  }
  function groupCountLabel(g) {
    return `${g.list.filter((it) => selected.has(it.id)).length} de ${g.list.length}`;
  }
  function listHtml() {
    const groups = visibleGroups();
    if (!groups.length) {
      return `<div class="ms-empty">${items.length ? 'Nadie coincide con la búsqueda o los filtros.' : 'No hay personas para elegir.'}</div>`;
    }
    return groups.map((g, i) => `
      <div class="ms-group" role="group" aria-labelledby="${uid}g${i}" data-group="${escapeHtml(g.key)}">
        <div class="ms-group-head">
          <span class="ms-group-name" id="${uid}g${i}">${escapeHtml(g.label)}</span>
          <span class="ms-group-count">${groupCountLabel(g)}</span>
          <button type="button" class="ms-group-all">${groupActionLabel(g)}</button>
        </div>
        ${g.list.map(rowHtml).join('')}
      </div>`).join('');
  }
  function pillsHtml() {
    if (rolesPresent.length < 2) return '';
    const base = items.filter(inSucursal);
    const pill = (value, label, count) => `<button type="button" class="ms-pill" data-role="${escapeHtml(value)}" aria-pressed="${activeRole === value}">${escapeHtml(label)}<span class="ms-pill-count">${count}</span></button>`;
    return pill('', 'Todos', base.length) + rolesPresent
      .map((r) => [r, base.filter((it) => it.role === r).length])
      .filter(([r, n]) => n > 0 || r === activeRole)
      .map(([r, n]) => pill(r, MS_ROLE_PILL[r] || roleLabel(r), n)).join('');
  }
  function sucursalChipsHtml() {
    if (!multiSucursal) return '';
    const chip = (value, label) => `<button type="button" class="ms-pill ms-pill-suc" data-sucursal="${escapeHtml(value)}" aria-pressed="${activeSucursal === value}">${escapeHtml(label)}</button>`;
    return chip('', 'Todos los complejos') + sucursales.map((s) => chip(s.id, s.name)).join('');
  }

  container.innerHTML = `
    <div class="multiselect">
      <div class="multiselect-tags" aria-live="polite"></div>
      <button type="button" class="multiselect-toggle" aria-haspopup="dialog" aria-expanded="false" aria-controls="${uid}panel"></button>
      <div class="ms-scrim"></div>
      <div class="multiselect-panel" id="${uid}panel" role="dialog" aria-label="${escapeHtml(placeholder)}">
        <div class="ms-head">
          <div class="ms-searchbox">
            <svg class="ms-search-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M21 21l-4.3-4.3"></path></svg>
            <input type="search" class="ms-search" placeholder="Buscar por nombre" aria-label="Buscar por nombre" autocomplete="off" />
          </div>
          <div class="ms-pills ms-pills-suc" role="group" aria-label="Filtrar por complejo"></div>
          <div class="ms-pills ms-pills-role" role="group" aria-label="Filtrar por rol"></div>
        </div>
        <div class="ms-list"></div>
        <div class="ms-foot">
          <span class="ms-foot-count" aria-live="polite"></span>
          <button type="button" class="btn secondary small ms-clear">Limpiar</button>
          <button type="button" class="btn primary small ms-done">Listo</button>
        </div>
      </div>
    </div>
  `;
  const root = container.querySelector('.multiselect');
  const tagsWrap = root.querySelector('.multiselect-tags');
  const toggle = root.querySelector('.multiselect-toggle');
  const panel = root.querySelector('.multiselect-panel');
  const searchInput = panel.querySelector('.ms-search');
  const listEl = panel.querySelector('.ms-list');
  const rolePills = panel.querySelector('.ms-pills-role');
  const sucPills = panel.querySelector('.ms-pills-suc');

  function renderPills() {
    rolePills.innerHTML = pillsHtml(); rolePills.hidden = !rolePills.innerHTML;
    sucPills.innerHTML = sucursalChipsHtml(); sucPills.hidden = !sucPills.innerHTML;
  }
  function renderList() { listEl.innerHTML = listHtml(); }
  function syncFoot() {
    const n = [...selected].filter((id) => validIds.has(id)).length;
    panel.querySelector('.ms-foot-count').textContent = n === 1 ? '1 seleccionado' : `${n} seleccionados`;
    panel.querySelector('.ms-clear').disabled = n === 0;
  }
  // Refresca tildes y contadores sin rearmar la lista (no se pierde el foco
  // ni la posición del scroll al tildar).
  function syncList() {
    const groups = visibleGroups();
    listEl.querySelectorAll('.ms-group').forEach((el, i) => {
      const g = groups[i];
      if (!g) return;
      el.querySelector('.ms-group-count').textContent = groupCountLabel(g);
      el.querySelector('.ms-group-all').textContent = groupActionLabel(g);
    });
    listEl.querySelectorAll('.ms-cb').forEach((cb) => {
      const on = selected.has(Number(cb.value));
      cb.checked = on;
      cb.closest('.ms-row').classList.toggle('is-on', on);
    });
  }
  function renderTags() {
    const chosen = items.filter((it) => selected.has(it.id));
    const shown = chipsExpanded ? chosen : chosen.slice(0, MS_CHIPS_MAX);
    const extra = chosen.length - shown.length;
    tagsWrap.innerHTML = shown.map((it) => `
      <span class="ms-tag" data-id="${it.id}">
        ${avatar(it)}<span class="ms-tag-name">${escapeHtml(it.name)}</span>
        <button type="button" class="ms-tag-remove" data-id="${it.id}" aria-label="Quitar a ${escapeHtml(it.name)}" title="Quitar">&times;</button>
      </span>`).join('')
      + (extra > 0 ? `<button type="button" class="ms-tag-more" aria-expanded="false">+${extra} más</button>` : '')
      + (chipsExpanded && chosen.length > MS_CHIPS_MAX ? '<button type="button" class="ms-tag-more" aria-expanded="true">Ver menos</button>' : '');
    tagsWrap.style.display = chosen.length ? 'flex' : 'none';
    toggle.textContent = chosen.length ? '+ Agregar más' : `+ ${placeholder}`;
  }
  function syncAll() { renderTags(); syncList(); syncFoot(); }

  function isOpen() { return panel.classList.contains('open'); }
  // composedPath (y no root.contains): una píldora de filtro se redibuja al
  // tocarla, así que para cuando llega este aviso ya no está en la página.
  function onDocClick(e) {
    const dentro = e.composedPath ? e.composedPath().includes(root) : root.contains(e.target);
    if (!dentro || e.target.classList.contains('ms-scrim')) close(false);
  }
  function open() {
    if (isOpen()) return;
    // Un solo panel abierto a la vez.
    document.querySelectorAll('.multiselect-panel.open').forEach((p) => p.dispatchEvent(new CustomEvent('ms-close')));
    panel.classList.add('open'); root.classList.add('is-open');
    toggle.setAttribute('aria-expanded', 'true');
    renderPills(); renderList(); syncFoot();
    listEl.scrollTop = 0;
    // El listener global vive solo mientras el panel está abierto (antes
    // quedaba uno por cada selector creado, para siempre).
    setTimeout(() => { if (isOpen()) document.addEventListener('click', onDocClick); }, 0);
    searchInput.focus({ preventScroll: true });
    // En PC el panel se abre debajo del botón: si no entra en la pantalla,
    // se desplaza lo justo para que se vea entero (con su pie).
    if (getComputedStyle(panel).position !== 'fixed') panel.scrollIntoView({ block: 'nearest' });
  }
  function close(returnFocus) {
    if (!isOpen()) return;
    panel.classList.remove('open'); root.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', onDocClick);
    if (returnFocus) toggle.focus();
  }
  panel.addEventListener('ms-close', () => close(false));

  toggle.addEventListener('click', () => { if (isOpen()) close(false); else open(); });
  panel.querySelector('.ms-done').addEventListener('click', () => close(true));
  panel.querySelector('.ms-clear').addEventListener('click', () => { selected = new Set(); syncAll(); searchInput.focus(); });

  tagsWrap.addEventListener('click', (e) => {
    const rm = e.target.closest('.ms-tag-remove');
    if (rm) { selected.delete(Number(rm.dataset.id)); syncAll(); toggle.focus(); return; }
    if (e.target.closest('.ms-tag-more')) {
      chipsExpanded = !chipsExpanded; renderTags();
      const more = tagsWrap.querySelector('.ms-tag-more'); if (more) more.focus(); else toggle.focus();
    }
  });

  searchInput.addEventListener('input', () => { searchText = searchInput.value; renderList(); listEl.scrollTop = 0; });
  panel.addEventListener('click', (e) => {
    const pill = e.target.closest('.ms-pill');
    if (pill) {
      const esRol = pill.dataset.role !== undefined;
      if (esRol) activeRole = pill.dataset.role; else activeSucursal = pill.dataset.sucursal;
      renderPills(); renderList(); listEl.scrollTop = 0;
      const again = [...panel.querySelectorAll('.ms-pill')].find((b) => (esRol ? b.dataset.role === activeRole : b.dataset.sucursal === activeSucursal));
      if (again) again.focus();
      return;
    }
    const all = e.target.closest('.ms-group-all');
    if (all) {
      const idx = [...listEl.querySelectorAll('.ms-group')].indexOf(all.closest('.ms-group'));
      const g = visibleGroups()[idx];
      if (!g) return;
      const quitar = g.list.every((it) => selected.has(it.id));
      g.list.forEach((it) => { if (quitar) selected.delete(it.id); else selected.add(it.id); });
      syncAll();
    }
  });
  listEl.addEventListener('change', (e) => {
    const cb = e.target.closest('.ms-cb');
    if (!cb) return;
    const id = Number(cb.value);
    if (!validIds.has(id)) return;
    if (cb.checked) selected.add(id); else selected.delete(id);
    syncAll();
  });

  // Teclado: flechas para moverse por la lista (desde el buscador, flecha
  // abajo entra a la lista), Inicio/Fin, Espacio o Enter para tildar, Esc
  // cierra y devuelve el foco al botón.
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
    const rows = [...listEl.querySelectorAll('.ms-cb')];
    const onSearch = e.target === searchInput;
    const cb = e.target.classList && e.target.classList.contains('ms-cb') ? e.target : null;
    const focusRow = (i) => { const r = rows[i]; if (r) { r.focus(); r.closest('.ms-row').scrollIntoView({ block: 'nearest' }); } };
    if (e.key === 'ArrowDown' && (onSearch || cb)) { e.preventDefault(); focusRow(onSearch ? 0 : Math.min(rows.length - 1, rows.indexOf(cb) + 1)); return; }
    if (e.key === 'ArrowUp' && cb) { e.preventDefault(); const i = rows.indexOf(cb); if (i <= 0) searchInput.focus(); else focusRow(i - 1); return; }
    if (e.key === 'Home' && cb) { e.preventDefault(); focusRow(0); return; }
    if (e.key === 'End' && cb) { e.preventDefault(); focusRow(rows.length - 1); return; }
    if (e.key === 'Enter' && cb) { e.preventDefault(); cb.click(); return; }
    // Enter en el buscador no envía el formulario; si quedó una sola persona, la tilda.
    if (e.key === 'Enter' && onSearch) { e.preventDefault(); if (rows.length === 1) rows[0].click(); }
  });

  renderTags(); renderPills(); renderList(); syncFoot();

  return {
    getSelected: () => [...selected],
    setSelected: (ids) => {
      selected = new Set((ids || []).map(Number));
      syncAll();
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
// Ronda 21, puntos 7 y 8: navegación general. Menú lateral ("cabina")
// agrupado por sección, con subcategorías desplegables, en escritorio; en
// celular/tablet es un panel deslizable que se abre con el botón de menú de
// la barra superior. Se arma desde acá para TODAS las pantallas: cada
// página sigue llamando a renderTopbar(user, '/pagina.html') como siempre.
//
// Orden pedido: 1 Mi Tablero · 2 Operaciones (Tareas, Rutinas, Objetivos,
// Ranking) · 3 Mantenimiento (Tareas, Evaluaciones, Controles) ·
// 4 Calendario · 5 Notificaciones · 6 Reportes · 7 Procedimientos ·
// 8 Administración. Cada ítem se muestra solo a los roles que tienen acceso
// (y el backend lo vuelve a validar igual).
// ---------------------------------------------------------------------
const NAV_ICONS = {
  board: '<path d="M4 5h6v6H4zM14 5h6v4h-6zM14 13h6v6h-6zM4 15h6v4H4z"/>',
  ops: '<path d="M4 9h16v10H4z"/><path d="M4 9l2.5-4h13L17 9M9 5l-2.5 4M14 5l-2.5 4"/>',
  maint: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L4 17l3 3 5.2-5.2a4 4 0 0 0 5.3-5.3l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  cal: '<path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0"/>',
  chart: '<path d="M5 20V10M12 20V4M19 20v-7M3 20h18"/>',
  doc: '<path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6"/>',
  gear: '<path d="M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  projector: '<path d="M3 9h13v8H3z"/><circle cx="7.5" cy="13" r="2"/><path d="M16 11l5-3v10l-5-3M12 13h1"/>',
  // Módulo Concesiones: balde de pochoclo.
  candy: '<path d="M5.5 9h13L17 21H7z"/><path d="M10 9l.5 12M14 9l-.5 12"/><path d="M6.5 9a2 2 0 0 1 1.8-3.2 2.4 2.4 0 0 1 3.7-1.6 2.4 2.4 0 0 1 3.7 1.6A2 2 0 0 1 17.5 9"/>',
  // Módulo Inventario: caja.
  box: '<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>',
  // Novedades: megáfono.
  news: '<path d="M4 10v4h3l8 4V6l-8 4z"/><path d="M18 9.5a3.5 3.5 0 0 1 0 5M7 14l1.5 5h2.5l-1.3-4.3"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
};
function navIcon(name, cls = 'sb-icon') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NAV_ICONS[name] || ''}</svg>`;
}

function navDefinition() {
  return [
    { label: 'Mi Tablero', icon: 'board', href: '/mi-tablero.html', roles: MI_TABLERO_ACCESS_ROLES },
    // Novedades (muro de la intranet): todos entran; el globito cuenta las
    // no leídas (y lo que el gerente tiene que decidir). Ver refreshNovBadge.
    { label: 'Novedades', icon: 'news', href: '/novedades.html', roles: NOV_VIEW_ROLES, badgeId: 'novBadge' },
    { label: 'Operaciones', icon: 'ops', children: [
      { label: 'Tareas', href: '/board.html', roles: OPS_NAV_ROLES },
      { label: 'Rutinas', href: '/rutinas.html', roles: RUTINAS_NAV_ROLES },
      { label: 'Objetivos', href: '/objetivos.html', roles: OPS_NAV_ROLES },
      // Ronda 23, punto 5: "Tendencia" pasa a llamarse "Métricas" y tiene
      // acceso directo desde el menú (es una vista de Objetivos).
      { label: 'Métricas', href: '/objetivos.html?vista=metricas', roles: OBJ_TENDENCIA_ROLES },
      { label: 'Ranking', href: '/ranking.html', roles: RANKING_VIEW_ROLES },
    ] },
    // Módulo Inventario: una página con sus vistas según ?vista=. El globito
    // del grupo muestra los lotes críticos (ver refreshInvBadge).
    { label: 'Inventario', icon: 'box', badgeId: 'invBadge', children: [
      { label: 'Planillas', href: '/inventario.html', roles: INV_ROLES },
      { label: 'Stock general', href: '/inventario.html?vista=stock', roles: INV_ROLES },
      { label: 'Movimientos', href: '/inventario.html?vista=movimientos', roles: INV_ROLES },
      { label: 'Desperdicios', href: '/inventario.html?vista=desperdicios', roles: INV_ROLES },
      { label: 'Pedidos', href: '/inventario.html?vista=pedidos', roles: INV_ROLES },
      { label: 'Vencimientos', href: '/inventario.html?vista=vencimientos', roles: INV_ROLES },
      { label: 'Notas del equipo', href: '/inventario.html?vista=notas', roles: INV_ROLES },
    ] },
    // Módulo Proyección (docs/proyeccion/): una página con sus vistas según
    // ?vista= (mismo mecanismo que Concesiones).
    { label: 'Proyección', icon: 'projector', children: [
      { label: 'Inicio', href: '/proyeccion.html', roles: PROYECCION_ROLES },
      { label: 'Equipos', href: '/proyeccion.html?vista=equipos', roles: PROYECCION_ROLES },
      { label: 'Anomalías', href: '/proyeccion.html?vista=anomalias', roles: PROYECCION_ROLES },
      { label: 'Pósters y banners', href: '/proyeccion.html?vista=posters', roles: PROYECCION_ROLES },
      { label: 'Trailers', href: '/proyeccion.html?vista=trailers', roles: PROYECCION_ROLES },
      { label: 'Publicidades', href: '/proyeccion.html?vista=publicidades', roles: PROYECCION_ROLES },
      { label: 'Trailers por disco', href: '/proyeccion.html?vista=discos', roles: PROYECCION_ROLES },
      { label: 'Carga de DCP', href: '/proyeccion.html?vista=dcp', roles: PROYECCION_ROLES },
      { label: 'Servidores', href: '/proyeccion.html?vista=servidores', roles: PROYECCION_ROLES },
      { label: 'Lámparas', href: '/proyeccion.html?vista=lamparas', roles: PROYECCION_ROLES },
      { label: 'Limpieza', href: '/proyeccion.html?vista=limpieza', roles: PROYECCION_ROLES },
    ] },
    { label: 'Mantenimiento', icon: 'maint', children: [
      { label: 'Tareas', href: '/mantenimiento.html', roles: MAINT_NAV_ROLES },
      { label: 'Evaluaciones', href: '/mantenimiento.html?vista=evaluaciones', roles: MAINT_MANAGE_ROLES },
      { label: 'Controles', href: '/controles.html', roles: CONTROLES_VIEW_ROLES },
    ] },
    // Módulo Concesiones (docs/concesiones/PLAN.md): una sola página con 6
    // vistas según ?vista= (mismo mecanismo que Mantenimiento).
    { label: 'Concesiones', icon: 'candy', children: [
      { label: 'Resumen', href: '/concesiones.html?vista=resumen', roles: CONC_ROLES },
      { label: 'Diferencias diarias', href: '/concesiones.html?vista=diarias', roles: CONC_ROLES },
      { label: 'Reportes', href: '/concesiones.html?vista=reportes', roles: CONC_ROLES }, // Ronda C7
      { label: 'Importar reportes', href: '/concesiones.html?vista=importar', roles: CONC_CONTEO_ROLES }, // Ronda C8: también Supervisor (solo el conteo)
      { label: 'Justificaciones', href: '/concesiones.html?vista=justificaciones', roles: CONC_JUST_VIEW_ROLES }, // Ronda C8
      { label: 'Costos', href: '/concesiones.html?vista=costos', roles: CONC_ROLES },
      { label: 'Recetas', href: '/concesiones.html?vista=recetas', roles: CONC_ROLES },
      { label: 'Cómo se calcula', href: '/concesiones.html?vista=metodo', roles: CONC_ROLES },
      { label: 'Motivos', href: '/concesiones.html?vista=motivos', roles: CONC_MOTIVOS_ROLES }, // Ronda C8
    ] },
    { label: 'Calendario', icon: 'cal', href: '/calendario.html', roles: CALENDAR_VIEW_ROLES },
    { label: 'Notificaciones', icon: 'bell', href: '/notificaciones.html', roles: ROLES, badge: true },
    { label: 'Reportes', icon: 'chart', href: '/reportes.html', roles: REPORTS_PAGE_ROLES },
    { label: 'Procedimientos y manuales', icon: 'doc', href: '/procedimientos.html', roles: PROC_VIEW_ROLES },
    { label: 'Administración', icon: 'gear', href: '/admin.html', roles: ADMIN_NAV_ROLES },
  ];
}

// ¿Este link es la pantalla actual? Compara ruta + parámetro "vista" (así
// Mantenimiento > Tareas y Mantenimiento > Evaluaciones, que son la misma
// página, se marcan por separado).
function isActiveNavHref(href) {
  const [path, query] = href.split('?');
  if (path !== window.location.pathname) return false;
  const wanted = new URLSearchParams(query || '').get('vista') || '';
  const current = new URLSearchParams(window.location.search).get('vista') || '';
  return wanted === current;
}

// Ronda 22, punto 1.1: el estado abierto/cerrado de los grupos del menú
// lateral ahora es POR SESIÓN. Antes se guardaba en localStorage y
// sobrevivía al logout: al volver a entrar (incluso otra persona en la misma
// PC) los grupos aparecían abiertos como los dejó la sesión anterior.
// Ahora vive en sessionStorage y se borra en TODOS los caminos de salida
// (botón Salir, cierre por inactividad, sesión vencida/401) y al cargar
// login.html. Además, la primera pantalla después de iniciar sesión arranca
// con todos los grupos cerrados (marca NAV_FRESH_LOGIN_KEY, que pone
// login.html). No toca ninguna otra preferencia (logo, etc.).
const NAV_GROUP_STATE_KEY = 'cg_nav_groups_v2';
const NAV_FRESH_LOGIN_KEY = 'cg_nav_fresh_login';
function readNavGroupState() {
  try { return JSON.parse(sessionStorage.getItem(NAV_GROUP_STATE_KEY) || '{}') || {}; } catch { return {}; }
}
function clearNavSessionState() {
  try {
    sessionStorage.removeItem(NAV_GROUP_STATE_KEY);
    localStorage.removeItem('cg_nav_groups_v1'); // clave vieja (rondas anteriores)
  } catch { /* no disponible */ }
}

function renderTopbar(user, activePage) {
  const role = user.role;
  const groups = navDefinition()
    .map((item) => (item.children
      ? { ...item, children: item.children.filter((c) => c.roles.includes(role)) }
      : item))
    .filter((item) => (item.children ? item.children.length > 0 : item.roles.includes(role)));
  // Si la página actual no está en el menú con su "vista" exacta (p.ej.
  // board.html?algo), se marca igual el link de esa ruta.
  const anyExact = groups.some((g) => (g.children || [g]).some((l) => isActiveNavHref(l.href)));
  const isActive = (href) => (anyExact ? isActiveNavHref(href) : href.split('?')[0] === activePage);
  const groupState = readNavGroupState();
  let freshLogin = false;
  try {
    freshLogin = sessionStorage.getItem(NAV_FRESH_LOGIN_KEY) === '1';
    sessionStorage.removeItem(NAV_FRESH_LOGIN_KEY);
  } catch { /* no disponible */ }

  const navHtml = groups.map((g) => {
    if (!g.children) {
      const active = isActive(g.href);
      return `<a class="sb-link${active ? ' active' : ''}" href="${g.href}"${active ? ' aria-current="page"' : ''}>
        ${navIcon(g.icon)}<span>${escapeHtml(g.label)}</span>${g.badge ? '<span class="sb-count" id="notifBadge" style="display:none"></span>' : g.badgeId ? `<span class="sb-count" id="${g.badgeId}" style="display:none"></span>` : ''}
      </a>`;
    }
    const hasActive = g.children.some((c) => isActive(c.href));
    const open = freshLogin ? false : (groupState[g.label] === true || (hasActive && groupState[g.label] !== false));
    const id = `sbg-${g.label.normalize('NFD').replace(/[^\w]/g, '')}`;
    return `<div class="sb-group${open ? ' open' : ''}${hasActive ? ' has-active' : ''}" data-group="${escapeHtml(g.label)}">
      <button type="button" class="sb-group-btn" aria-expanded="${open}" aria-controls="${id}">
        ${navIcon(g.icon)}<span>${escapeHtml(g.label)}</span>${g.badgeId ? `<span class="sb-count" id="${g.badgeId}" style="display:none"></span>` : ''}${navIcon('chevron', 'sb-chevron')}
      </button>
      <div class="sb-sub" id="${id}">
        ${g.children.map((c) => {
          const active = isActive(c.href);
          return `<a class="sb-sublink${active ? ' active' : ''}" href="${c.href}"${active ? ' aria-current="page"' : ''}>${escapeHtml(c.label)}</a>`;
        }).join('')}
      </div>
    </div>`;
  }).join('');

  // Iniciales para el ícono del usuario (de nombre y apellido).
  // Solo letras: un nombre como "ROCÍO (ADMINISTRADORA)" daba "R(".
  const nameWords = (user.first_name && user.last_name)
    ? [user.first_name, user.last_name]
    : (user.name || '').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/);
  const initials = nameWords.filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

  // Barra superior (solo visible en celular/tablet, vía CSS).
  const topbar = document.getElementById('topbar');
  if (topbar) {
    topbar.setAttribute('role', 'banner');
    topbar.innerHTML = `
      <button class="topbar-hamburger" id="topbarHamburgerBtn" type="button" aria-label="Abrir menú" aria-controls="appSidebar" aria-expanded="false">${navIcon('menu', '')}</button>
      <div class="brand" id="brandLogoTop">${brandLogoInitialHtml()}</div>
      <a class="topbar-notif" href="/notificaciones.html" aria-label="Notificaciones">${navIcon('bell', '')}<span class="notif-badge" id="notifBadgeTop" style="display:none"></span></a>
    `;
  }

  // Menú lateral (se inserta una sola vez al principio del body).
  document.getElementById('appSidebar')?.remove();
  document.getElementById('sbScrim')?.remove();
  const sidebar = document.createElement('aside');
  sidebar.className = 'app-sidebar';
  sidebar.id = 'appSidebar';
  sidebar.setAttribute('aria-label', 'Navegación principal');
  sidebar.innerHTML = `
    <div class="sb-brand"><a href="${roleHome(role)}" id="brandLogo" aria-label="Inicio">${brandLogoInitialHtml(true)}</a></div>
    <nav class="sb-nav" id="topbarNav">${navHtml}</nav>
    <div class="sb-user">
      <span class="user-avatar" aria-hidden="true">${escapeHtml(initials)}</span>
      <div class="sb-user-text">
        <div class="sb-user-name" title="${escapeHtml(user.name)}">${escapeHtml(user.name)}</div>
        <div class="sb-user-role">${escapeHtml(ROLE_LABEL[role] || role)}</div>
      </div>
      <button class="sb-logout" id="logoutBtn" type="button">Salir</button>
    </div>
  `;
  const scrim = document.createElement('div');
  scrim.className = 'sb-scrim';
  scrim.id = 'sbScrim';
  document.body.prepend(scrim);
  document.body.prepend(sidebar);
  document.body.classList.add('has-shell');

  // Enlace "Saltar al contenido" para teclado / lector de pantalla.
  const main = document.querySelector('.container');
  if (main && !main.id) main.id = 'contenido';
  if (main) main.setAttribute('role', 'main');
  if (main && !document.querySelector('.skip-link')) {
    const skip = document.createElement('a');
    skip.className = 'skip-link';
    skip.href = `#${main.id}`;
    skip.textContent = 'Saltar al contenido';
    document.body.prepend(skip);
  }

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    stopSessionWatch();
    clearNavSessionState();
    try { await Api.logout(); } catch { /* igual se sale */ }
    window.location.href = '/login.html';
  });

  sidebar.querySelectorAll('.sb-group-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const group = btn.closest('.sb-group');
      const open = !group.classList.contains('open');
      group.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', String(open));
      const state = readNavGroupState();
      state[group.dataset.group] = open;
      try { sessionStorage.setItem(NAV_GROUP_STATE_KEY, JSON.stringify(state)); } catch { /* no disponible */ }
    });
  });

  const hamburger = document.getElementById('topbarHamburgerBtn');
  function setDrawer(open) {
    document.body.classList.toggle('sb-open', open);
    if (hamburger) hamburger.setAttribute('aria-expanded', String(open));
    if (open) sidebar.querySelector('a, button')?.focus();
  }
  if (hamburger) hamburger.addEventListener('click', () => setDrawer(!document.body.classList.contains('sb-open')));
  scrim.addEventListener('click', () => setDrawer(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('sb-open')) { setDrawer(false); hamburger?.focus(); }
  });

  // Ronda 22, punto 9: el título de cada pantalla lleva el ícono de su
  // módulo (el mismo del menú lateral), para reconocer de un vistazo dónde
  // se está. Se agrega una sola vez y no cambia el texto del título.
  const activeGroup = groups.find((g) => (g.children || [g]).some((l) => isActive(l.href)));
  const h1 = document.querySelector('.container h1');
  // Se dibuja con CSS (::before/::after + máscara SVG) y no como un nodo
  // dentro del <h1>: varias pantallas reescriben el texto del título
  // (textContent) y así el ícono nunca se pierde.
  if (activeGroup && h1 && NAV_ICONS[activeGroup.icon]) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${NAV_ICONS[activeGroup.icon]}</svg>`;
    h1.classList.add('has-module-icon');
    h1.style.setProperty('--module-icon', `url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
  }

  applyBrandLogo();
  refreshNotifBadge();
  refreshInvBadge();
  refreshNovBadge();
}

// Sección reusable: evita disparar un recálculo en cada pixel de un resize.
function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
// Se conserva por compatibilidad (ya no hay barra horizontal que recortar).
function fitTopbarNav() {}

const BRAND_LOGO_CACHE_KEY = 'cg_logo_cache_v1';
function brandLogoHtml(url, onDark) {
  if (!url) return 'Cine Gestión';
  const img = `<img src="${url}" alt="Logo" class="brand-logo-img" />`;
  // Sobre la cabina oscura el logo va en un marco claro para que se lea.
  return onDark ? `<span class="brand-logo-frame">${img}</span>` : img;
}
function brandLogoInitialHtml(onDark = false) {
  let cached = null;
  try { cached = localStorage.getItem(BRAND_LOGO_CACHE_KEY); } catch { /* localStorage no disponible */ }
  if (cached === 'none') return 'Cine Gestión';
  if (cached) return brandLogoHtml(cached, onDark);
  return '<span class="brand-placeholder">&nbsp;</span>';
}

async function applyBrandLogo() {
  try {
    const { logo_data_url } = await Api.settings();
    try { localStorage.setItem(BRAND_LOGO_CACHE_KEY, logo_data_url || 'none'); } catch { /* localStorage no disponible */ }
    for (const [id, onDark] of [['brandLogo', true], ['brandLogoTop', false]]) {
      const el = document.getElementById(id);
      if (!el) continue;
      const currentImg = el.querySelector('img.brand-logo-img');
      if (logo_data_url) {
        if (!currentImg || currentImg.src !== logo_data_url) el.innerHTML = brandLogoHtml(logo_data_url, onDark);
      } else if (!currentImg) {
        el.textContent = 'Cine Gestión';
      }
    }
  } catch { /* si falla, se queda con lo que ya se mostró desde la caché */ }
}

// Módulo Inventario: cantidad de lotes críticos o vencidos, en el menú.
async function refreshInvBadge() {
  const badge = document.getElementById('invBadge');
  if (!badge) return;
  try {
    const r = await api('/api/inventario/menu');
    badge.textContent = r.criticos > 9 ? '9+' : String(r.criticos);
    badge.style.display = r.criticos > 0 ? 'inline-flex' : 'none';
    badge.setAttribute('aria-label', `${r.criticos} ${r.criticos === 1 ? 'lote crítico' : 'lotes críticos'}`);
    badge.title = 'Vencimientos críticos';
  } catch { /* silencioso */ }
}

// Novedades: no leídas (más las que el gerente tiene que decidir si las ve
// el Staff). Las páginas pueden llamarla de nuevo después de leer.
async function refreshNovBadge() {
  const badge = document.getElementById('novBadge');
  if (!badge) return;
  try {
    const r = await api('/api/novedades/resumen?n=1');
    const n = r.no_leidas + r.pendientes_decision;
    badge.textContent = n > 9 ? '9+' : String(n);
    badge.style.display = n > 0 ? 'inline-flex' : 'none';
    const partes = [r.no_leidas ? `${r.no_leidas} sin leer` : '', r.pendientes_decision ? `${r.pendientes_decision} para decidir` : ''].filter(Boolean);
    badge.setAttribute('aria-label', partes.join(' y ') || 'Nada nuevo');
    badge.title = partes.join(' · ');
  } catch { /* silencioso */ }
}

async function refreshNotifBadge() {
  const badges = [document.getElementById('notifBadge'), document.getElementById('notifBadgeTop')].filter(Boolean);
  if (badges.length === 0) return;
  try {
    const list = await Api.notifications({ vista: 'pendientes' });
    const unread = list.length;
    for (const badge of badges) {
      badge.textContent = unread > 9 ? '9+' : String(unread);
      badge.style.display = unread > 0 ? 'inline-flex' : 'none';
      badge.setAttribute('aria-label', `${unread} sin leer`);
    }
  } catch { /* silencioso */ }
}

// ---------------------------------------------------------------------
// Ronda 21, punto 8: avisos (toast) y confirmaciones propias, en vez de
// los cuadros nativos del navegador (que cortan el flujo y no siguen el
// estilo de la app). showToast no bloquea; confirmDialog devuelve una
// Promise<boolean>.
// ---------------------------------------------------------------------
function showToast(message, type = 'info', ms = 4500) {
  let stack = document.getElementById('toastStack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toastStack';
    stack.className = 'toast-stack';
    stack.setAttribute('role', 'status');
    stack.setAttribute('aria-live', 'polite');
    document.body.appendChild(stack);
  }
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  if (type === 'error') t.setAttribute('role', 'alert');
  t.innerHTML = `<span class="toast-text"></span><button type="button" class="toast-close" aria-label="Cerrar aviso">&times;</button>`;
  t.querySelector('.toast-text').textContent = String(message ?? '');
  const remove = () => t.remove();
  t.querySelector('.toast-close').addEventListener('click', remove);
  stack.appendChild(t);
  if (ms) setTimeout(remove, ms);
  return t;
}

// Los alert() que todavía quedan en algunas pantallas pasan a mostrarse
// como aviso propio (no bloqueante), con el mismo texto de siempre.
window.alert = (message) => { showToast(message, /error|no se pudo|no ten[eé]s|inv[aá]lid|obligatori/i.test(String(message)) ? 'error' : 'info'); };

function confirmDialog({ title = '¿Confirmás?', message = '', confirmText = 'Confirmar', cancelText = 'Cancelar', danger = false } = {}) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle" aria-describedby="confirmText">
        <h3 id="confirmTitle"></h3>
        <div class="confirm-text" id="confirmText"></div>
        <div class="modal-actions">
          <button type="button" class="btn secondary" data-act="cancel"></button>
          <button type="button" class="btn ${danger ? 'danger' : ''}" data-act="ok"></button>
        </div>
      </div>`;
    backdrop.querySelector('#confirmTitle').textContent = title;
    backdrop.querySelector('#confirmText').textContent = message;
    backdrop.querySelector('[data-act="cancel"]').textContent = cancelText;
    backdrop.querySelector('[data-act="ok"]').textContent = confirmText;
    function done(value) {
      backdrop.remove();
      document.removeEventListener('keydown', onKey, true);
      if (previous && previous.focus) previous.focus();
      resolve(value);
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); done(false); }
    }
    backdrop.querySelector('[data-act="cancel"]').addEventListener('click', () => done(false));
    backdrop.querySelector('[data-act="ok"]').addEventListener('click', () => done(true));
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) done(false); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(backdrop);
    backdrop.querySelector('[data-act="cancel"]').focus();
  });
}

// ---------------------------------------------------------------------
// Ronda 21, punto 8 (accesibilidad): comportamiento común de teclado.
//  - Escape cierra el modal o panel lateral que esté arriba de todo
//    (usando su propio botón de cerrar/cancelar, así corre la misma lógica
//    que con el mouse).
//  - Tarjetas y filas que se abren con un clic también se abren con
//    Enter/Espacio, y se pueden alcanzar con Tab.
//  - Los botones de cerrar sin texto reciben un nombre accesible.
// ---------------------------------------------------------------------
const CLICKABLE_SELECTOR = '.card[data-task-id], .card[data-id], .maint-card[data-id], .m-card[data-id], .list-table tr[data-id], .list-table tr[data-task-id], .clickable-row, .day-item-row, .cal-cell:not(.empty)';
function enhanceAccessibility(root = document) {
  root.querySelectorAll(CLICKABLE_SELECTOR).forEach((el) => {
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
  });
  root.querySelectorAll('.drawer-close:not([aria-label]), .toast-close:not([aria-label])').forEach((el) => el.setAttribute('aria-label', 'Cerrar'));
  root.querySelectorAll('.modal:not([role]), .drawer:not([role])').forEach((el) => { el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); });
  root.querySelectorAll('img:not([alt])').forEach((el) => el.setAttribute('alt', ''));
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const layers = [...document.querySelectorAll('.lightbox-backdrop, .drawer-backdrop, .modal-backdrop')]
      .filter((el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed' && getComputedStyle(el).display !== 'none');
    const top = layers[layers.length - 1];
    if (!top) return;
    if (top.classList.contains('lightbox-backdrop')) { top.remove(); return; }
    const closer = top.querySelector('.drawer-close, [id$="CancelBtn"], [id$="CloseBtn"], [data-act="cancel"], .modal-actions .btn.secondary');
    if (closer) { e.preventDefault(); closer.click(); }
    return;
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof Element && e.target.matches(CLICKABLE_SELECTOR)) {
    e.preventDefault();
    e.target.click();
  }
});
if (typeof MutationObserver !== 'undefined') {
  const obs = new MutationObserver(debounce(() => enhanceAccessibility(), 60));
  document.addEventListener('DOMContentLoaded', () => {
    enhanceAccessibility();
    obs.observe(document.body, { childList: true, subtree: true });
  });
}

// ---------------------------------------------------------------------
// Ronda 21: paginación común para tablas (Usuarios, Registro de
// movimientos, Controles). `state` = { page, pageSize, total }.
// ---------------------------------------------------------------------
function renderPager(container, { page, pageSize, total }, onChange) {
  if (!container) return;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  container.innerHTML = total <= pageSize ? (total ? `<span>${total} resultado${total === 1 ? '' : 's'}</span>` : '') : `
    <span>Mostrando ${from}–${to} de ${total}</span>
    <div class="pager-buttons">
      <button type="button" class="btn secondary small" data-p="prev" ${page <= 1 ? 'disabled' : ''} aria-label="Página anterior">‹ Anterior</button>
      <span class="pager-page">Página ${page} de ${pages}</span>
      <button type="button" class="btn secondary small" data-p="next" ${page >= pages ? 'disabled' : ''} aria-label="Página siguiente">Siguiente ›</button>
    </div>`;
  container.className = 'pager';
  container.querySelectorAll('[data-p]').forEach((b) => b.addEventListener('click', () => {
    onChange(b.dataset.p === 'prev' ? Math.max(1, page - 1) : Math.min(pages, page + 1));
  }));
}

// Fechas "mes/año" (AAAA-MM-01) <-> "MM/AAAA" y <input type="month">.
function fmtMonth(iso) {
  if (!iso) return '';
  const [y, m] = String(iso).split('-');
  return y && m ? `${m}/${y}` : String(iso);
}
function monthInputValue(iso) { return iso ? String(iso).slice(0, 7) : ''; }

// Texto de una etiqueta de estado, con su clase de color.
const STATUS_TAG_CLASS = {
  VIGENTE: 'ok', 'POR VENCER': 'warn', VENCIDO: 'bad', 'SIN DATO': 'neutral',
  OK: 'ok', 'NO FUNCIONA': 'bad', 'NO APLICA': 'neutral', 'AL LÍMITE': 'warn', 'SIN MEDIDOR': 'neutral', SOBRECARGA: 'bad',
  NUEVO: 'ok', USADO: 'info', 'FUERA DE USO/ROTO': 'bad',
  'EN UBICACIÓN': 'ok', FALTANTE: 'bad', 'RETIRADO PARA RECARGA': 'warn',
  RESUELTO: 'ok', PENDIENTE: 'warn', PREVENTIVO: 'info', CORRECTIVO: 'warn',
  ENTREGA: 'info', 'DEVOLUCIÓN': 'warn', 'REASIGNACIÓN': 'neutral', BAJA: 'bad',
};
function statusTag(value, label) {
  if (!value) return '<span class="muted">—</span>';
  return `<span class="tag ${STATUS_TAG_CLASS[value] || 'neutral'}">${escapeHtml(label || value)}</span>`;
}
