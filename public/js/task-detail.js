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
    const canTouchProgress = canManage || isAssignee;
    // Sección 6: una tarea creada por Gerente de Operaciones o Admin General
    // SOLO la puede editar quien la creó (Admin General conserva su acceso
    // total, igual que en el resto del sistema). El backend ya rechaza el
    // PATCH igual si alguien lo intenta sin este botón — esto es solo para
    // no mostrar un botón que el servidor va a rechazar.
    const isRestrictedCreator = !!task.creator_role && OPS_SUPERVISOR_RESTRICTED_ROLES.includes(task.creator_role);
    const isCreator = task.created_by === currentUser.id;
    const canEditTask = canManage && (!isRestrictedCreator || isCreator || isAdmin(currentUser.role));

    const backdrop = document.createElement('div');
    backdrop.className = 'drawer-backdrop';
    document.body.appendChild(backdrop);

    function notifyChange() { if (onChange) onChange(taskId); }
    function close() { backdrop.remove(); }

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

          ${task.is_personal ? '' : `
            <div class="drawer-section">
              <h3>Asignados</h3>
              <div class="assignee-list">${task.assignees.map((a) => `<span class="pill">${escapeHtml(a.name)}</span>`).join('') || '<span style="color:var(--muted)">Sin asignar</span>'}</div>
            </div>
          `}

          <div class="drawer-section">
            <h3>Subtareas</h3>
            <div id="subtaskList"></div>
            ${canManage ? `
              <div style="display:flex; gap:8px; margin-top:8px;">
                <input type="text" id="newSubtaskInput" placeholder="Nueva subtarea" style="flex:1" />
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
              <div style="display:flex; gap:8px; margin-top:10px;">
                <input type="text" id="newCommentInput" placeholder="Escribir un comentario..." style="flex:1" />
                <button class="btn small" id="addCommentBtn">Enviar</button>
              </div>
            ` : ''}
          </div>

          ${canManage ? `<button class="btn danger small" id="deleteTaskBtn" style="margin-top:20px;">Eliminar tarea</button>` : ''}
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
      if (canEditTask) backdrop.querySelector('#editTaskBtn').addEventListener('click', renderEditForm);

      backdrop.querySelector('#statusBtn').addEventListener('click', async () => {
        if (!canTouchProgress) return;
        try {
          const next = STATUS_CYCLE[task.status];
          await Api.updateTask(taskId, { status: next });
          task.status = next;
          task.progress = calcProgress(task.status, task.subtasks);
          const btn = backdrop.querySelector('#statusBtn');
          btn.textContent = STATUS_LABEL[next];
          btn.className = `status-btn ${next}`;
          updateProgressUI();
          notifyChange();
        } catch (err) { alert(err.message); }
      });

      if (canManage) {
        backdrop.querySelector('#addSubtaskBtn').addEventListener('click', async () => {
          const input = backdrop.querySelector('#newSubtaskInput');
          const title = input.value.trim();
          if (!title) return;
          const { id } = await Api.addSubtask(taskId, title);
          task.subtasks.push({ id, title, completed: 0 });
          task.progress = calcProgress(task.status, task.subtasks);
          input.value = '';
          renderSubtasks();
          updateProgressUI();
          notifyChange();
        });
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
        backdrop.querySelector('#deleteTaskBtn').addEventListener('click', async () => {
          if (!confirm('¿Seguro que querés eliminar esta tarea?')) return;
          await Api.deleteTask(taskId);
          close();
          notifyChange();
        });
      }
      if (canManage || isAssignee) {
        backdrop.querySelector('#addCommentBtn').addEventListener('click', async () => {
          const input = backdrop.querySelector('#newCommentInput');
          const body = input.value.trim();
          if (!body) return;
          await Api.addComment(taskId, body);
          task.comments.push({ body, user_name: currentUser.name, created_at: new Date().toISOString() });
          input.value = '';
          renderComments();
        });
      }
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
          <input type="checkbox" ${s.completed ? 'checked' : ''} ${canTouchProgress ? '' : 'disabled'} />
          <span class="subtask-title">${escapeHtml(s.title)}</span>
          ${canManage ? '<button class="delSubBtn" title="Borrar">🗑</button>' : ''}
        </div>
      `).join('') || '<div style="color:var(--muted); font-size:13px;">Sin subtareas todavía</div>';

      el.querySelectorAll('.subtask-row input[type=checkbox]').forEach((cb) => {
        cb.addEventListener('change', async () => {
          const row = cb.closest('.subtask-row');
          const id = Number(row.dataset.id);
          try {
            await Api.updateSubtask(id, { completed: cb.checked });
            const sub = task.subtasks.find((s) => s.id === id);
            sub.completed = cb.checked;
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
          await Api.deleteSubtask(id);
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
      list.innerHTML = task.comments.map((c) => `
        <div class="comment">
          <div class="comment-meta">${escapeHtml(c.user_name || 'Usuario')} · ${fmtDateTime(c.created_at)}</div>
          <div>${escapeHtml(c.body)}</div>
        </div>
      `).join('') || '<div style="color:var(--muted); font-size:13px;">Sin comentarios todavía</div>';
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
              <div class="field" id="recurWeekdaysField" style="display:${task.recurrence_freq === 'semanal' ? 'block' : 'none'};">
                <label>Días de la semana</label>
                <div class="tag-select">${WEEKDAY_LABEL.map((label, i) => `<label><input type="checkbox" class="recurWeekday" value="${i}" ${weekdays.includes(i) ? 'checked' : ''}/> ${label}</label>`).join('')}</div>
              </div>
              <div class="field"><label>Repetir hasta</label><input type="date" id="editRecurUntil" value="${task.recurrence_until || ''}" /></div>
            </div>
          </div>

          <div class="error-msg" id="editError"></div>
          <div class="modal-actions">
            <button class="btn secondary" id="cancelEditBtn">Cancelar</button>
            <button class="btn" id="saveEditBtn">Guardar</button>
          </div>
        </div>
      `;

      // Un Supervisor no puede asignarle tareas a Gerencia ni al Administrador.
      const assignablePeople = currentUser.role === 'supervisor'
        ? peopleCache.filter((p) => !OPS_SUPERVISOR_RESTRICTED_ROLES.includes(p.role))
        : peopleCache;
      const assigneesMs = task.is_personal ? null : renderMultiSelect(
        backdrop.querySelector('#editAssigneesWrap'),
        assignablePeople,
        task.assignees.map((a) => a.id),
        { placeholder: 'Elegí una o más personas' }
      );

      backdrop.querySelector('.drawer-close').addEventListener('click', close);
      backdrop.querySelector('#cancelEditBtn').addEventListener('click', renderView);
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

      backdrop.querySelector('#editRecurEnabled').addEventListener('change', (e) => {
        backdrop.querySelector('#recurFields').style.display = e.target.checked ? 'block' : 'none';
      });
      backdrop.querySelector('#editRecurFreq').addEventListener('change', (e) => {
        backdrop.querySelector('#recurWeekdaysField').style.display = e.target.value === 'semanal' ? 'block' : 'none';
      });

      backdrop.querySelector('#saveEditBtn').addEventListener('click', async () => {
        const errorMsg = backdrop.querySelector('#editError');
        const title = backdrop.querySelector('#editTitle').value.trim();
        if (!title) { errorMsg.textContent = 'El título es obligatorio'; return; }
        const recurEnabled = backdrop.querySelector('#editRecurEnabled').checked;
        const payload = {
          title,
          description: backdrop.querySelector('#editDesc').value.trim() || null,
          priority: backdrop.querySelector('#editPriority').value,
          shift: backdrop.querySelector('#editShift').value || null,
          due_date: backdrop.querySelector('#editDue').value || null,
          recurrence_freq: recurEnabled ? backdrop.querySelector('#editRecurFreq').value : null,
          recurrence_weekdays: recurEnabled ? [...backdrop.querySelectorAll('.recurWeekday:checked')].map((cb) => Number(cb.value)) : [],
          recurrence_until: recurEnabled ? (backdrop.querySelector('#editRecurUntil').value || null) : null,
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
      });
    }

    renderView();
  }

  return { open };
})();
