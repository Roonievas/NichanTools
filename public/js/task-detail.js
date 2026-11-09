// Panel de detalle de tarea (drawer), compartido entre board.html y
// mi-tablero.html. Se abre con TaskDetail.open(taskId, currentUser, { onChange }).
// onChange(taskId) se llama después de cualquier cambio (para que la
// pantalla que lo abrió pueda refrescar su lista de tareas).

const TaskDetail = (() => {
  const STATUS_CYCLE = { pendiente: 'en_progreso', en_progreso: 'completada', completada: 'pendiente' };
  const STATUS_LABEL = { pendiente: 'Pendiente', en_progreso: 'En progreso', completada: 'Completada' };

  let areasCache = null;
  let sucursalesCache = null;
  let peopleCache = null;

  async function loadPickerData() {
    if (!areasCache) areasCache = await Api.areas();
    if (!sucursalesCache) sucursalesCache = await Api.sucursales();
    if (!peopleCache) peopleCache = (await Api.users()).filter((u) => u.active);
  }

  function calcProgress(status, subtasks) {
    if (subtasks && subtasks.length > 0) {
      return Math.round((subtasks.filter((s) => s.completed).length / subtasks.length) * 100);
    }
    if (status === 'completada') return 100;
    if (status === 'en_progreso') return 50;
    return 0;
  }

  async function open(taskId, currentUser, { onChange } = {}) {
    let task;
    try { task = await Api.task(taskId); } catch (err) { alert(err.message); return; }
    const isStaff = isStaffRole(currentUser.role);
    const isAssignee = task.assignees.some((a) => a.id === currentUser.id);
    const canManage = !isStaff; // roles no-Staff (el backend valida el área/sucursal/rol igual)
    // Sección 11 (ronda 6): el control RÁPIDO de progreso (este botón, y el
    // checkbox de cada subtarea más abajo) es exclusivo de quien está
    // asignado — para cualquier rol, gerencial o no. Un gerente que necesite
    // cambiar el estado sin ser el asignado lo hace desde "Editar" (ver
    // renderEditForm, que ahora incluye un campo Estado): ese es un permiso
    // de gestión aparte que esta sección no reduce ni ancha.
    // Ronda 7, punto 10: una tarea personal no tiene fila en task.assignees
    // (usa owner_id), así que "isAssignee" siempre era falso para ellas y el
    // botón de estado quedaba deshabilitado incluso para la propia dueña de
    // la tarea. Mismo criterio que ahora usa el backend (PATCH /api/tasks/:id).
    const isOwnerOfPersonalTask = task.is_personal && task.owner_id === currentUser.id;
    const canTouchProgress = isAssignee || isOwnerOfPersonalTask;
    const isCreator = task.created_by === currentUser.id;
    // Sección 6 (ronda 4) + sección 20.1 (ronda 6): una tarea creada por otra
    // persona solo la puede editar quien la creó (Admin General/Directora de
    // Operaciones conservan acceso total). Antes esto solo protegía las
    // tareas creadas por Gerencia/Admin de un Supervisor; ahora un
    // Supervisor NUNCA puede editar la tarea PRINCIPAL de nadie más —
    // recibirla asignada no alcanza — mientras que para el resto de los
    // roles de gestión se conserva exactamente el criterio que ya existía
    // (bloqueado solo si quien la creó es Gerencia/Admin). Mirror exacto de
    // la regla del backend en PATCH /api/tasks/:id — ocultar el botón es
    // solo para no mostrar algo que el servidor va a rechazar igual.
    const creatorIsRestrictedRole = !!task.creator_role && OPS_SUPERVISOR_RESTRICTED_ROLES.includes(task.creator_role);
    const blockedByCreatorRule = !task.is_personal && !!task.created_by && !isAdmin(currentUser.role) && !isCreator
      && (currentUser.role === 'supervisor' || creatorIsRestrictedRole);
    const canEditTask = canManage && !blockedByCreatorRule;
    // Sección 20.1: la restricción de BORRADO de la tarea principal es más
    // angosta — solo se amplió para Supervisor (ver DELETE /api/tasks/:id),
    // el resto de los roles de gestión conserva el permiso que ya tenía.
    const canDeleteTask = canManage && !(currentUser.role === 'supervisor' && !!task.created_by && !isCreator);
    // Ronda 7, punto 7: un Supervisor que RECIBIÓ una tarea (la tiene
    // asignada) pero no la creó no puede editarla (ver blockedByCreatorRule
    // arriba) — pero sí puede delegarla COMPLETA a un Staff propio, sin
    // tocar nada más de la tarea (descripción, prioridad, subtareas siguen
    // igual). Mismo criterio que valida el backend (isPureFullDelegation
    // en PATCH /api/tasks/:id).
    const canDelegateFullTask = !task.is_personal && currentUser.role === 'supervisor' && !!task.created_by && !isCreator && isAssignee;
    // Sección 10: candidatos para delegar una subtarea a un Staff de
    // Operaciones propio — mismo criterio que valida el backend
    // (validateSubtaskDelegate): rol staff_operaciones, y si quien delega no
    // es Admin/Gerente de Operaciones sin restricción, además de su propia
    // área y sucursal. No aplica a tareas personales (no tienen área).
    function delegateCandidates() {
      if (task.is_personal || !peopleCache) return [];
      const unrestricted = isAdmin(currentUser.role) || isOpsUnrestricted(currentUser.role);
      return peopleCache.filter((p) => p.active && p.role === 'staff_operaciones'
        && (unrestricted || (p.areas.some((a) => a.id === task.area_id) && p.sucursales.some((s) => s.id === task.sucursal_id))));
    }
    // Sección 11: por-subtarea — si tiene su propio responsable delegado
    // (subtask.assigned_to), el control es exclusivamente suyo; si no, es de
    // quien esté asignado a la tarea principal. Mirror exacto del backend
    // (PATCH /api/subtasks/:id).
    function canTouchSubtaskProgress(s) {
      return s.assigned_to ? s.assigned_to === currentUser.id : isAssignee;
    }
    // Sección 20.3: un Supervisor solo puede borrar las subtareas que él
    // mismo creó; el resto de los roles de gestión conserva el permiso que
    // ya tenía sobre cualquier subtarea de una tarea a la que tiene acceso.
    function canDeleteSubtask(s) {
      return canManage && !(currentUser.role === 'supervisor' && !!s.created_by && s.created_by !== currentUser.id);
    }
    if (canManage) await loadPickerData();

    const backdrop = document.createElement('div');
    backdrop.className = 'drawer-backdrop';
    document.body.appendChild(backdrop);

    function notifyChange() { if (onChange) onChange(taskId); }
    // Ronda 8, puntos A2/A3: GET /api/tasks/:id (hecho más arriba, al abrir
    // esto) ya marcó la tarea como leída y actualizó last_opened_at — así
    // que cerrar el detalle, aunque no se haya tocado nada más, tiene que
    // avisarle a la pantalla que lo abrió (board.html/mi-tablero.html) para
    // que recalcule sus marcas de "Nueva"/comentarios sin leer. Antes
    // close() no llamaba a notifyChange(), así que esas marcas quedaban
    // visibles hasta el próximo refresh manual de la pantalla.
    function close() { backdrop.remove(); notifyChange(); }

    function renderView() {
      backdrop.innerHTML = `
        <div class="drawer">
          <div class="drawer-header">
            <h2>${escapeHtml(task.title)}</h2>
            <div style="display:flex; gap:8px; align-items:flex-start;">
              ${canEditTask ? '<button class="btn secondary small" id="editTaskBtn">✎ Editar</button>' : ''}
              <button class="drawer-close">&times;</button>
            </div>
          </div>

          <button class="status-btn ${task.status}" id="statusBtn" ${canTouchProgress ? '' : 'disabled'}>${STATUS_LABEL[task.status]}</button>

          <div class="task-progress" style="margin-top:12px;"><div class="fill ${progressColor(task.progress)}" style="width:${task.progress}%"></div></div>
          <div class="progress-label"><span>Progreso</span><span>${task.progress}%</span></div>

          <div class="drawer-section">
            <h3>Descripción</h3>
            <div class="desc-readonly">${task.description ? escapeHtml(task.description) : '<span style="color:var(--muted)">Sin descripción</span>'}</div>
          </div>

          <div class="drawer-section">
            <h3>Detalles</h3>
            <div class="meta-grid">
              <div class="field"><label>Sucursal</label><div>${escapeHtml(task.sucursal_name || '—')}</div></div>
              ${task.is_personal ? '' : `
                <div class="field"><label>Área</label><div>${escapeHtml(task.area_name || '—')}</div></div>
              `}
              <div class="field"><label>Vencimiento</label><div>${task.due_date ? fmtDate(task.due_date) : '—'}</div></div>
              <div class="field"><label>Prioridad</label><div><span class="priority-badge priority-${task.priority}">${PRIORITY_LABEL[task.priority]}</span></div></div>
              <div class="field"><label>Turno</label><div>${task.shift ? SHIFT_LABEL[task.shift] : '—'}</div></div>
              <div class="field"><label>Repetición</label><div>${task.recurrence_freq ? `${RECURRENCE_LABEL[task.recurrence_freq]} hasta ${fmtDate(task.recurrence_until)}` : '—'}</div></div>
              <div class="field"><label>Creada por</label><div>${task.creator_name ? escapeHtml(task.creator_name) : '—'}</div></div>
            </div>
          </div>

          ${(canManage || isCreator) && !task.is_personal ? `
            <!-- Ronda 8, punto A2 / Ronda 9, punto 1: quien creó/gestiona la
                 tarea ve, por cada ASIGNADO (no acá: ni el creador ni
                 Gerencia/Supervisor que solo la miran), si ya la abrió (con
                 fecha/hora de su PRIMERA apertura, en hora de Argentina) o
                 "Sin leer" si todavía no. -->
            <div class="drawer-section">
              <h3>Leída por</h3>
              <div class="read-by-list" style="font-size:13px; color:var(--muted);">
                ${(task.read_by || []).length > 0
                  ? task.read_by.map((r) => `<div>${escapeHtml(r.name)} · ${r.read_at ? fmtDateTime(r.read_at) : 'Sin leer'}</div>`).join('')
                  : '<div>Esta tarea no tiene asignados</div>'}
              </div>
            </div>
          ` : ''}

          ${task.is_personal ? '' : `
            <div class="drawer-section">
              <h3>Asignados</h3>
              <div class="assignee-list">${task.assignees.map((a) => `<span class="pill">${escapeHtml(a.name)}</span>`).join('') || '<span style="color:var(--muted)">Sin asignar</span>'}</div>
              ${canDelegateFullTask ? `
                <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap; align-items:center;">
                  <select id="delegateFullTaskSelect" style="min-width:200px;">
                    <option value="">Delegar tarea completa a...</option>
                    ${delegateCandidates().map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('')}
                  </select>
                  <button class="btn secondary small" id="delegateFullTaskBtn">Delegar</button>
                </div>
                <div class="error-msg" id="delegateFullTaskError"></div>
              ` : ''}
            </div>
          `}

          <div class="drawer-section">
            <h3>Subtareas</h3>
            <div id="subtaskList"></div>
            ${canManage ? `
              <div style="display:flex; gap:8px; margin-top:8px; flex-wrap:wrap;">
                <input type="text" id="newSubtaskInput" placeholder="Nueva subtarea" style="flex:1; min-width:160px;" />
                ${!task.is_personal ? `
                  <select id="newSubtaskAssignee" style="min-width:170px;" title="Delegar a un Staff de Operaciones propio (opcional)">
                    <option value="">Sin delegar</option>
                    ${delegateCandidates().map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('')}
                  </select>
                ` : ''}
                <button class="btn small" id="addSubtaskBtn">Agregar</button>
              </div>
            ` : ''}
          </div>

          <div class="drawer-section">
            <h3>Fotos</h3>
            <div class="image-grid" id="imageGrid"></div>
            ${canManage ? `
              <div style="margin-top:10px;">
                <label for="imageInput" class="btn secondary small file-label">📷 Subir fotos</label>
                <input type="file" accept="image/*" id="imageInput" class="visually-hidden" multiple />
              </div>
            ` : ''}
          </div>

          <div class="drawer-section">
            <h3>Comentarios</h3>
            <div id="commentList"></div>
            ${(canManage || isAssignee) ? `
              <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap; align-items:center;">
                <input type="text" id="newCommentInput" placeholder="Escribir un comentario..." style="flex:1; min-width:160px;" />
                <!-- Ronda 7, punto 9: foto opcional adjunta al comentario,
                     para Supervisor y Staff (los mismos que ya pueden
                     comentar) — no cambia nada de los comentarios de solo
                     texto que ya existen. -->
                <label for="newCommentPhoto" class="btn secondary small file-label" title="Adjuntar una foto (opcional)">📷</label>
                <input type="file" accept="image/*" id="newCommentPhoto" class="visually-hidden" />
                <span id="newCommentPhotoName" style="font-size:12px; color:var(--muted);"></span>
                <button class="btn small" id="addCommentBtn">Enviar</button>
              </div>
            ` : ''}
          </div>

          ${canDeleteTask ? `<button class="btn danger small" id="deleteTaskBtn" style="margin-top:20px;">Eliminar tarea</button>` : ''}
        </div>
      `;
      attachViewHandlers();
      renderSubtasks();
      renderImages();
      renderComments();
    }

    function attachViewHandlers() {
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
      backdrop.querySelector('.drawer-close').addEventListener('click', close);

      // Nota técnica (soporte post-entrega Ronda 10): antes, todos los
      // listeners de este panel se cableaban en una sola secuencia larga sin
      // ningún try/catch. Si CUALQUIERA de ellos tiraba una excepción (por
      // ejemplo, por algún dato puntual e inesperado de una tarea en
      // particular), todos los que venían DESPUÉS en esa misma secuencia —
      // incluido "Eliminar tarea" — nunca llegaban a cablearse, sin ningún
      // aviso visible: el botón se veía normal pero no hacía nada al
      // tocarlo (ni siquiera el cartel de confirmación). Ahora cada sección
      // es independiente (su propio try/catch + aviso en la consola), así
      // una falla puntual en una no le puede sacar la funcionalidad a las
      // demás — en particular, "Eliminar tarea" queda aislado de todo lo
      // demás.
      try {
        if (canEditTask) backdrop.querySelector('#editTaskBtn').addEventListener('click', renderEditForm);
      } catch (err) { console.error('TaskDetail: fallo al cablear editTaskBtn', err); }

      try {
        if (canDelegateFullTask) {
          // Ronda 18, punto 2: withButtonLoading contra doble clic (función
          // común de public/js/api.js).
          const delegateFullTaskBtnEl = backdrop.querySelector('#delegateFullTaskBtn');
          delegateFullTaskBtnEl.addEventListener('click', withButtonLoading(delegateFullTaskBtnEl, 'Guardando…', async () => {
            const errorMsg = backdrop.querySelector('#delegateFullTaskError');
            const sel = backdrop.querySelector('#delegateFullTaskSelect');
            const targetId = sel.value ? Number(sel.value) : null;
            if (!targetId) { errorMsg.textContent = 'Elegí a quién le delegás la tarea'; return; }
            try {
              await Api.updateTask(taskId, { assignee_ids: [targetId] });
              errorMsg.textContent = '';
              close(); // ya llama a notifyChange()
            } catch (err) { errorMsg.textContent = err.message; }
          }));
        }
      } catch (err) { console.error('TaskDetail: fallo al cablear delegateFullTaskBtn', err); }

      try {
        // Ronda 18, punto 2: acá NO se usa withButtonLoading tal cual, porque
        // ese helper restaura el texto ORIGINAL del botón al terminar -- y
        // este botón cambia su propio texto a la etiqueta del estado nuevo
        // como resultado normal (no es un "Guardando..." pasajero). Mismo
        // bloqueo contra doble clic (disabled mientras la request está en
        // vuelo), pero sin pisar el texto final que deja el handler.
        const statusBtnEl = backdrop.querySelector('#statusBtn');
        statusBtnEl.addEventListener('click', async () => {
          if (!canTouchProgress || statusBtnEl.disabled) return;
          statusBtnEl.disabled = true;
          try {
            const next = STATUS_CYCLE[task.status];
            await Api.updateTask(taskId, { status: next });
            task.status = next;
            task.progress = calcProgress(task.status, task.subtasks);
            statusBtnEl.textContent = STATUS_LABEL[next];
            statusBtnEl.className = `status-btn ${next}`;
            updateProgressUI();
            notifyChange();
          } catch (err) { alert(err.message); } finally {
            statusBtnEl.disabled = false;
          }
        });
      } catch (err) { console.error('TaskDetail: fallo al cablear statusBtn', err); }

      try {
        if (canManage) {
          const addSubtaskBtnEl = backdrop.querySelector('#addSubtaskBtn');
          addSubtaskBtnEl.addEventListener('click', withButtonLoading(addSubtaskBtnEl, 'Agregando…', async () => {
            const input = backdrop.querySelector('#newSubtaskInput');
            const title = input.value.trim();
            if (!title) return;
            // Sección 10: delegación opcional a un Staff de Operaciones propio.
            const assigneeSel = backdrop.querySelector('#newSubtaskAssignee');
            const assigned_to = (assigneeSel && assigneeSel.value) ? Number(assigneeSel.value) : undefined;
            try {
              const { id } = await Api.addSubtask(taskId, title, assigned_to);
              const assignedName = assigned_to ? (delegateCandidates().find((p) => p.id === assigned_to) || {}).name : null;
              task.subtasks.push({ id, title, completed: 0, assigned_to: assigned_to || null, assigned_to_name: assignedName, created_by: currentUser.id });
              task.progress = calcProgress(task.status, task.subtasks);
              input.value = '';
              renderSubtasks();
              updateProgressUI();
              notifyChange();
            } catch (err) { alert(err.message); }
          }));
        }
      } catch (err) { console.error('TaskDetail: fallo al cablear addSubtaskBtn', err); }

      try {
        if (canManage) {
          backdrop.querySelector('#imageInput').addEventListener('change', async (e) => {
            // Selección múltiple: se suben todas de una, sin tener que volver
            // a abrir el picker por cada foto. Se procesan una por una (cada
            // una comprimida y mandada por separado, como antes) pero en una
            // sola tanda; el borrado individual sigue funcionando igual.
            const files = [...e.target.files];
            if (files.length === 0) return;
            for (const file of files) {
              try {
                const dataUrl = await compressImage(file);
                const { id } = await Api.addImage(taskId, dataUrl);
                task.images.push({ id, data_url: dataUrl });
                renderImages();
              } catch (err) { alert(`${file.name}: ${err.message}`); }
            }
            e.target.value = '';
          });
        }
      } catch (err) { console.error('TaskDetail: fallo al cablear imageInput', err); }

      // El botón de Eliminar se cablea en SU PROPIO try/catch, separado por
      // completo de subtareas/fotos/comentarios de arriba — así, aunque
      // alguna de esas secciones falle por algo puntual de esta tarea en
      // particular, "Eliminar tarea" sigue funcionando igual.
      try {
        // Sección 20.1: el botón solo existe en el DOM si canDeleteTask (un
        // Supervisor sin ser el creador de la tarea no lo ve).
        const deleteBtn = backdrop.querySelector('#deleteTaskBtn');
        if (deleteBtn) {
          deleteBtn.addEventListener('click', withButtonLoading(deleteBtn, 'Eliminando…', async () => {
            // Ronda 13, punto 3: si es parte de una serie recurrente (sea la
            // raíz o una ocurrencia ya generada), hay que preguntar qué
            // alcance tiene el borrado -- antes "eliminar" una ocurrencia
            // puntual y "eliminar la tarea recurrente completa" eran la
            // misma acción sin distinción, y según cuál tarea de la serie se
            // tocara, el resultado cambiaba sin avisar.
            const isRecurring = !!task.recurrence_freq || !!task.recurrence_root_id;
            let scope;
            if (isRecurring) {
              const wantsSeries = confirm(
                '"' + task.title + '" es parte de una tarea recurrente.\n\n' +
                'Aceptar = borrar TODA la serie (esta y todas sus repeticiones ya generadas).\n' +
                'Cancelar = elegir borrar solo esta fecha puntual.'
              );
              if (wantsSeries) {
                scope = 'series';
              } else {
                const onlyThis = confirm(
                  '¿Confirmás borrar SOLO esta fecha (' + (task.due_date || 'sin fecha') + ')?\n\n' +
                  'La serie sigue generando las próximas repeticiones -- esta fecha puntual no va a volver a aparecer.'
                );
                if (!onlyThis) return;
                scope = 'occurrence';
              }
            } else if (!confirm('¿Seguro que querés eliminar esta tarea?')) {
              return;
            }
            try {
              await Api.deleteTask(taskId, scope);
              close(); // ya llama a notifyChange()
            } catch (err) { alert(err.message); }
          }));
        }
      } catch (err) { console.error('TaskDetail: fallo al cablear deleteTaskBtn', err); }

      try {
        if (canManage || isAssignee) {
          let newCommentPhotoDataUrl = null;
          backdrop.querySelector('#newCommentPhoto').addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) { newCommentPhotoDataUrl = null; backdrop.querySelector('#newCommentPhotoName').textContent = ''; return; }
            try {
              newCommentPhotoDataUrl = await compressImage(file);
              backdrop.querySelector('#newCommentPhotoName').textContent = file.name;
            } catch { newCommentPhotoDataUrl = null; }
          });
          // Ronda 18, punto 2: withButtonLoading contra el doble clic en
          // "Comentar" (pedido explícito -- comentarios duplicados).
          const addCommentBtnEl = backdrop.querySelector('#addCommentBtn');
          addCommentBtnEl.addEventListener('click', withButtonLoading(addCommentBtnEl, 'Enviando…', async () => {
            const input = backdrop.querySelector('#newCommentInput');
            const body = input.value.trim();
            if (!body) return;
            try {
              await Api.addComment(taskId, body, newCommentPhotoDataUrl);
              task.comments.push({
                body, user_name: currentUser.name, created_at: new Date().toISOString(),
                image_data_url: newCommentPhotoDataUrl,
              });
              input.value = '';
              newCommentPhotoDataUrl = null;
              backdrop.querySelector('#newCommentPhoto').value = '';
              backdrop.querySelector('#newCommentPhotoName').textContent = '';
              renderComments();
            } catch (err) { alert(err.message); }
          }));
        }
      } catch (err) { console.error('TaskDetail: fallo al cablear comentarios', err); }
    }

    function updateProgressUI() {
      const fill = backdrop.querySelector('.task-progress .fill');
      if (!fill) return;
      fill.className = `fill ${progressColor(task.progress)}`;
      fill.style.width = `${task.progress}%`;
      backdrop.querySelector('.progress-label span:last-child').textContent = `${task.progress}%`;
    }

    function renderSubtasks() {
      const el = backdrop.querySelector('#subtaskList');
      el.innerHTML = task.subtasks.map((s) => `
        <div class="subtask-row ${s.completed ? 'completed' : ''}" data-id="${s.id}">
          <input type="checkbox" ${s.completed ? 'checked' : ''} ${canTouchSubtaskProgress(s) ? '' : 'disabled'} />
          <span class="subtask-title">${escapeHtml(s.title)}</span>
          ${s.assigned_to ? `<span class="pill" title="Responsable de esta subtarea">${escapeHtml(s.assigned_to_name || '')}</span>` : ''}
          ${canDeleteSubtask(s) ? '<button class="delSubBtn" title="Borrar">🗑</button>' : ''}
        </div>
      `).join('') || '<div style="color:var(--muted); font-size:13px;">Sin subtareas todavía</div>';

      el.querySelectorAll('.subtask-row input[type=checkbox]').forEach((cb) => {
        cb.addEventListener('change', async () => {
          const row = cb.closest('.subtask-row');
          const id = Number(row.dataset.id);
          try {
            const result = await Api.updateSubtask(id, { completed: cb.checked });
            const sub = task.subtasks.find((s) => s.id === id);
            sub.completed = cb.checked;
            // Ronda 17, punto 2: el backend puede haber completado la tarea
            // sola (o pasado de "pendiente" a "en progreso") al tildar este
            // ítem -- ver la nueva lógica en PATCH /api/subtasks/:id.
            // Reflejarlo acá sin esperar a un refresh completo de la
            // pantalla, igual que ya hacía el botón de estado manual.
            if (result && result.task_status && result.task_status !== task.status) {
              task.status = result.task_status;
              task.completed_at = result.task_completed_at || null;
              const btn = backdrop.querySelector('#statusBtn');
              if (btn) { btn.textContent = STATUS_LABEL[task.status]; btn.className = `status-btn ${task.status}`; }
            }
            task.progress = calcProgress(task.status, task.subtasks);
            row.classList.toggle('completed', cb.checked);
            updateProgressUI();
            notifyChange();
          } catch (err) { alert(err.message); cb.checked = !cb.checked; }
        });
      });
      el.querySelectorAll('.delSubBtn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const row = btn.closest('.subtask-row');
          const id = Number(row.dataset.id);
          try {
            await Api.deleteSubtask(id);
          } catch (err) { alert(err.message); return; }
          task.subtasks = task.subtasks.filter((s) => s.id !== id);
          task.progress = calcProgress(task.status, task.subtasks);
          renderSubtasks();
          updateProgressUI();
          notifyChange();
        });
      });
    }

    function renderImages() {
      const grid = backdrop.querySelector('#imageGrid');
      grid.innerHTML = task.images.map((img) => `
        <div class="thumb" data-id="${img.id}">
          <img src="${img.data_url}" />
          ${canManage ? '<button class="remove-img">&times;</button>' : ''}
        </div>
      `).join('') || '<div style="color:var(--muted); font-size:13px;">Sin fotos todavía</div>';

      grid.querySelectorAll('.thumb img').forEach((imgEl) => {
        imgEl.addEventListener('click', () => {
          const lb = document.createElement('div');
          lb.className = 'lightbox-backdrop';
          lb.innerHTML = `<img src="${imgEl.src}" />`;
          lb.addEventListener('click', () => lb.remove());
          document.body.appendChild(lb);
        });
      });
      grid.querySelectorAll('.remove-img').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const id = Number(btn.closest('.thumb').dataset.id);
          await Api.deleteImage(id);
          task.images = task.images.filter((i) => i.id !== id);
          renderImages();
        });
      });
    }

    function renderComments() {
      const list = backdrop.querySelector('#commentList');
      // Ronda 7, punto 9: image_data_url es opcional — un comentario viejo
      // (o uno nuevo sin foto) no trae esa propiedad y se ve exactamente
      // igual que antes, sin el <img>.
      list.innerHTML = task.comments.map((c) => `
        <div class="comment">
          <div class="comment-meta">${escapeHtml(c.user_name || 'Usuario')} · ${fmtDateTime(c.created_at)}</div>
          <div>${escapeHtml(c.body)}</div>
          ${c.image_data_url ? `<img class="comment-photo" src="${c.image_data_url}" style="max-width:160px; border-radius:8px; margin-top:6px; display:block; cursor:pointer;" />` : ''}
        </div>
      `).join('') || '<div style="color:var(--muted); font-size:13px;">Sin comentarios todavía</div>';

      list.querySelectorAll('.comment-photo').forEach((imgEl) => {
        imgEl.addEventListener('click', () => {
          const lb = document.createElement('div');
          lb.className = 'lightbox-backdrop';
          lb.innerHTML = `<img src="${imgEl.src}" />`;
          lb.addEventListener('click', () => lb.remove());
          document.body.appendChild(lb);
        });
      });
    }

    // -----------------------------------------------------------------
    // Modo edición: título, descripción, sucursal/área, fecha, prioridad,
    // turno, asignados (lista desplegable) y repetición.
    // -----------------------------------------------------------------
    async function renderEditForm() {
      await loadPickerData();
      const weekdays = (task.recurrence_weekdays || '').split(',').filter(Boolean).map(Number);

      backdrop.innerHTML = `
        <div class="drawer">
          <div class="drawer-header"><h2>Editar tarea</h2><button class="drawer-close">&times;</button></div>

          <div class="field"><label>Título</label><input type="text" id="editTitle" value="${escapeHtml(task.title)}" /></div>
          <div class="field"><label>Descripción</label><textarea id="editDesc">${escapeHtml(task.description || '')}</textarea></div>

          ${task.is_personal ? `
            <div class="field">
              <label>Sucursal</label>
              <select id="editSucursal">
                <option value="">Sin especificar</option>
                ${sucursalesCache.filter((s) => !s.is_system).map((s) => `<option value="${s.id}" ${s.id === task.sucursal_id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
              </select>
            </div>
          ` : `
            <div class="grid-2">
              <div class="field"><label>Sucursal</label><select id="editSucursal">${sucursalesCache.map((s) => `<option value="${s.id}" ${s.id === task.sucursal_id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}</select></div>
              <div class="field"><label>Área</label><select id="editArea">${areasCache.map((a) => `<option value="${a.id}" ${a.id === task.area_id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}</select></div>
            </div>
          `}
          <div class="grid-2">
            <div class="field"><label>Prioridad</label><select id="editPriority">${PRIORITIES.map((p) => `<option value="${p}" ${p === task.priority ? 'selected' : ''}>${PRIORITY_LABEL[p]}</option>`).join('')}</select></div>
            <div class="field"><label>Turno</label><select id="editShift"><option value="">Sin turno</option>${SHIFTS.map((s) => `<option value="${s}" ${s === task.shift ? 'selected' : ''}>${SHIFT_LABEL[s]}</option>`).join('')}</select></div>
          </div>
          <div class="field"><label>Fecha límite</label><input type="date" id="editDue" value="${task.due_date || ''}" /></div>
          <!-- Sección 11 (ronda 6): quien gestiona la tarea (Admin/Gerentes)
               sigue pudiendo fijar el Estado acá, como parte de una edición
               completa — el control RÁPIDO (botón/checkbox) quedó reservado
               exclusivamente al asignado, pero esto no le quita a Gerencia
               el permiso de gestión que ya tenía sobre el estado. -->
          <div class="field"><label>Estado</label><select id="editStatus">${Object.keys(STATUS_LABEL).map((s) => `<option value="${s}" ${s === task.status ? 'selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}</select></div>

          ${task.is_personal ? '' : `
            <div class="field">
              <label>Asignados</label>
              <div id="editAssigneesWrap"></div>
            </div>
          `}

          <div class="drawer-section">
            <h3>Repetición</h3>
            <label style="display:flex; align-items:center; gap:6px; font-size:13px; margin-bottom:10px;">
              <input type="checkbox" id="editRecurEnabled" ${task.recurrence_freq ? 'checked' : ''} /> Es una tarea recurrente
            </label>
            <div id="recurFields" style="display:${task.recurrence_freq ? 'block' : 'none'};">
              <div class="field"><label>Frecuencia</label>
                <select id="editRecurFreq">${RECURRENCE_FREQS.map((f) => `<option value="${f}" ${f === task.recurrence_freq ? 'selected' : ''}>${RECURRENCE_LABEL[f]}</option>`).join('')}</select>
              </div>
              <div class="field" id="recurWeekdaysField" style="display:${(task.recurrence_freq === 'semanal' || task.recurrence_freq === 'quincenal') ? 'block' : 'none'};">
                <label>Días de la semana</label>
                <div class="tag-select">${WEEKDAY_LABEL.map((label, i) => `<label><input type="checkbox" class="recurWeekday" value="${i}" ${weekdays.includes(i) ? 'checked' : ''}/> ${label}</label>`).join('')}</div>
              </div>
              <!-- Ronda 8, punto A4: modo del mes, solo para 'mensual'. -->
              <div class="field" id="recurMonthModeField" style="display:${task.recurrence_freq === 'mensual' ? 'block' : 'none'};">
                <label>Repetir por</label>
                <select id="editRecurMonthMode">
                  <option value="dia" ${(task.recurrence_month_mode || 'dia') === 'dia' ? 'selected' : ''}>Día del mes</option>
                  <option value="nth_weekday" ${task.recurrence_month_mode === 'nth_weekday' ? 'selected' : ''}>Día de la semana (ej. "primer lunes")</option>
                </select>
              </div>
              <div class="grid-2" id="recurNthWeekdayField" style="display:${(task.recurrence_freq === 'mensual' && task.recurrence_month_mode === 'nth_weekday') ? 'flex' : 'none'};">
                <div class="field"><label>Orden</label>
                  <select id="editRecurWeekOrdinal">${WEEK_ORDINALS.map((o) => `<option value="${o}" ${Number(task.recurrence_week_ordinal) === o ? 'selected' : ''}>${WEEK_ORDINAL_LABEL[o]}</option>`).join('')}</select>
                </div>
                <div class="field"><label>Día</label>
                  <select id="editRecurWeekday">${WEEKDAY_LABEL.map((label, i) => `<option value="${i}" ${Number(task.recurrence_weekday) === i ? 'selected' : ''}>${label}</option>`).join('')}</select>
                </div>
              </div>
              <div class="field"><label>Repetir hasta</label><input type="date" id="editRecurUntil" value="${task.recurrence_until || ''}" /></div>
              ${task.is_personal ? '' : `
                <label style="display:flex; align-items:center; gap:6px; font-size:13px; margin-top:6px;">
                  <input type="checkbox" id="editRecurCopyAssignees" ${task.recurrence_copy_assignees ? 'checked' : ''} /> Copiar asignados al repetir
                </label>
              `}
            </div>
          </div>

          <div class="error-msg" id="editError"></div>
          <div class="modal-actions">
            <button class="btn secondary" id="cancelEditBtn">Cancelar</button>
            <button class="btn" id="saveEditBtn">Guardar</button>
          </div>
        </div>
      `;

      // Ronda 7, punto 3: un Supervisor solo puede asignar tareas a Staff
      // (ni siquiera a otro Supervisor) — antes solo se excluía a
      // Gerencia/Admin. Mismo criterio que ahora valida el backend
      // (findRestrictedAssignee en tasks.js).
      const assignablePeople = currentUser.role === 'supervisor'
        ? peopleCache.filter((p) => p.role === 'staff_operaciones')
        : peopleCache;
      const assigneesMs = task.is_personal ? null : renderMultiSelect(
        backdrop.querySelector('#editAssigneesWrap'),
        assignablePeople,
        task.assignees.map((a) => a.id),
        { placeholder: 'Elegí una o más personas', groupByRole: true }
      );

      backdrop.querySelector('.drawer-close').addEventListener('click', close);
      backdrop.querySelector('#cancelEditBtn').addEventListener('click', renderView);
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

      backdrop.querySelector('#editRecurEnabled').addEventListener('change', (e) => {
        backdrop.querySelector('#recurFields').style.display = e.target.checked ? 'block' : 'none';
      });
      function updateEditRecurFreqUI() {
        const freq = backdrop.querySelector('#editRecurFreq').value;
        backdrop.querySelector('#recurWeekdaysField').style.display = (freq === 'semanal' || freq === 'quincenal') ? 'block' : 'none';
        backdrop.querySelector('#recurMonthModeField').style.display = freq === 'mensual' ? 'block' : 'none';
        const monthMode = backdrop.querySelector('#editRecurMonthMode').value;
        backdrop.querySelector('#recurNthWeekdayField').style.display = (freq === 'mensual' && monthMode === 'nth_weekday') ? 'flex' : 'none';
      }
      backdrop.querySelector('#editRecurFreq').addEventListener('change', updateEditRecurFreqUI);
      backdrop.querySelector('#editRecurMonthMode').addEventListener('change', updateEditRecurFreqUI);

      const saveEditBtnEl = backdrop.querySelector('#saveEditBtn');
      saveEditBtnEl.addEventListener('click', withButtonLoading(saveEditBtnEl, 'Guardando…', async () => {
        const errorMsg = backdrop.querySelector('#editError');
        const title = backdrop.querySelector('#editTitle').value.trim();
        if (!title) { errorMsg.textContent = 'El título es obligatorio'; return; }
        const recurEnabled = backdrop.querySelector('#editRecurEnabled').checked;
        const recurFreq = recurEnabled ? backdrop.querySelector('#editRecurFreq').value : null;
        const recurMonthMode = recurFreq === 'mensual' ? backdrop.querySelector('#editRecurMonthMode').value : 'dia';
        const copyAssigneesCb = backdrop.querySelector('#editRecurCopyAssignees');
        const payload = {
          title,
          description: backdrop.querySelector('#editDesc').value.trim() || null,
          priority: backdrop.querySelector('#editPriority').value,
          shift: backdrop.querySelector('#editShift').value || null,
          due_date: backdrop.querySelector('#editDue').value || null,
          status: backdrop.querySelector('#editStatus').value,
          recurrence_freq: recurFreq,
          recurrence_weekdays: recurEnabled ? [...backdrop.querySelectorAll('.recurWeekday:checked')].map((cb) => Number(cb.value)) : [],
          recurrence_until: recurEnabled ? (backdrop.querySelector('#editRecurUntil').value || null) : null,
          // Ronda 8, punto A4: igual criterio que task-form.js (ver ahí el
          // comentario completo) — editar la regla de repetición de una
          // tarea raíz solo afecta a las ocurrencias FUTURAS (las ya
          // generadas quedan con la regla que tenían al crearse).
          recurrence_month_mode: recurFreq === 'mensual' ? recurMonthMode : null,
          recurrence_weekday: (recurFreq === 'mensual' && recurMonthMode === 'nth_weekday') ? Number(backdrop.querySelector('#editRecurWeekday').value) : null,
          recurrence_week_ordinal: (recurFreq === 'mensual' && recurMonthMode === 'nth_weekday') ? Number(backdrop.querySelector('#editRecurWeekOrdinal').value) : null,
          recurrence_copy_assignees: recurEnabled && copyAssigneesCb ? copyAssigneesCb.checked : false,
        };
        if (task.is_personal) {
          const sucursalVal = backdrop.querySelector('#editSucursal').value;
          payload.sucursal_id = sucursalVal ? Number(sucursalVal) : null;
        } else {
          payload.sucursal_id = Number(backdrop.querySelector('#editSucursal').value);
          payload.area_id = Number(backdrop.querySelector('#editArea').value);
          payload.assignee_ids = assigneesMs.getSelected();
        }
        try {
          await Api.updateTask(taskId, payload);
          task = await Api.task(taskId);
          notifyChange();
          renderView();
        } catch (err) { errorMsg.textContent = err.message; }
      }));
    }

    renderView();
  }

  return { open };
})();
