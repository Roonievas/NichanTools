// Formulario de "Nueva tarea", compartido entre el tablero general
// (board.html) y Mi Tablero (mi-tablero.html), para que ambos tengan
// EXACTAMENTE las mismas opciones (título, descripción, prioridad, turno,
// fecha, repetición) sin duplicar el formulario. La única diferencia entre
// los dos modos es que "board" además elige asignados (la tarea es de un
// área/sucursal, ya fijadas por la pestaña actual) y "personal" no muestra
// asignados (la tarea es privada de quien la crea).
//
// Usa la MISMA estructura visual (panel lateral / drawer) y los mismos
// componentes que TaskDetail (task-detail.js) para ver/editar una tarea, de
// modo que crear, abrir y ver una tarea asignada se sientan como una sola
// pantalla y no como formularios distintos.
//
// Uso:
//   TaskForm.open({
//     mode: 'board' | 'personal',
//     sucursalId, areaId,       // solo hacen falta en modo "board"
//     people,                   // solo hacen falta en modo "board" (para asignar)
//     onSaved: async () => {},  // se llama después de crear la tarea
//   });

const TaskForm = (() => {
  async function open({ mode, sucursalId, areaId, people = [], onSaved }) {
    const backdrop = document.createElement('div');
    backdrop.className = 'drawer-backdrop';

    // Mi Tablero (personal): no elige área ni asignados (es privada), pero
    // sí puede elegir la sucursal a la que corresponde la tarea.
    // Ronda 22, punto 3.1: si esta carga fallaba, la excepción quedaba sin
    // capturar y el botón "Nueva tarea personal" parecía no hacer nada.
    // Ahora el formulario se abre igual (la sucursal es opcional).
    let personalSucursales = [];
    if (mode === 'personal') {
      try { personalSucursales = await Api.sucursales(); } catch { personalSucursales = []; }
    }
    // Clave de idempotencia de ESTE formulario (ver POST /api/tasks): un
    // doble clic o un reintento manda la misma y nunca duplica la tarea.
    const requestToken = genIdempotencyKey();

    backdrop.innerHTML = `
      <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="tfHeading">
        <div class="drawer-header">
          <h2 id="tfHeading">${mode === 'personal' ? 'Nueva tarea personal' : 'Nueva tarea'}</h2>
          <button class="drawer-close" type="button" aria-label="Cerrar">&times;</button>
        </div>

        <div class="field"><label for="tfTitle">Título <span class="req" aria-hidden="true">*</span></label><input type="text" id="tfTitle" maxlength="200" required /></div>
        <div class="field"><label>Descripción</label><textarea id="tfDesc"></textarea></div>

        ${mode === 'personal' ? `
          <div class="field">
            <label>Sucursal</label>
            <select id="tfSucursal">
              <option value="">Sin especificar</option>
              ${personalSucursales.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
            </select>
          </div>
        ` : ''}

        <div class="grid-2">
          <div class="field"><label>Prioridad</label><select id="tfPriority"></select></div>
          <div class="field"><label>Turno</label><select id="tfShift"><option value="">Sin turno</option></select></div>
        </div>
        <div class="field"><label for="tfDue">Fecha límite</label><input type="date" id="tfDue" /></div>

        ${mode === 'board' ? `
          <div class="field">
            <label>Asignados</label>
            <div id="tfAssigneesWrap"></div>
          </div>
        ` : ''}

        <div class="drawer-section">
          <h3>Repetición</h3>
          <label style="display:flex; align-items:center; gap:6px; font-size:13px; margin-bottom:10px;">
            <input type="checkbox" id="tfRecurEnabled" /> Es una tarea recurrente
          </label>
          <div id="tfRecurFields" style="display:none;">
            <div class="field"><label>Frecuencia</label><select id="tfRecurFreq"></select></div>
            <div class="field" id="tfRecurWeekdaysField" style="display:none;">
              <label>Días de la semana</label>
              <div class="tag-select" id="tfRecurWeekdays"></div>
            </div>
            <!-- Ronda 8, punto A4: modo del mes, solo para frecuencia
                 "mensual" — "Día del mes" (de siempre, usa el día de la
                 fecha límite) o "Primer/último X del mes" (día de la
                 semana + orden). -->
            <div class="field" id="tfRecurMonthModeField" style="display:none;">
              <label>Repetir por</label>
              <select id="tfRecurMonthMode">
                <option value="dia">Día del mes</option>
                <option value="nth_weekday">Día de la semana (ej. "primer lunes")</option>
              </select>
            </div>
            <div class="grid-2" id="tfRecurNthWeekdayField" style="display:none;">
              <div class="field"><label>Orden</label><select id="tfRecurWeekOrdinal"></select></div>
              <div class="field"><label>Día</label><select id="tfRecurWeekday"></select></div>
            </div>
            <div class="field"><label>Repetir hasta</label><input type="date" id="tfRecurUntil" /></div>
            ${mode === 'board' ? `
              <label style="display:flex; align-items:center; gap:6px; font-size:13px; margin-top:6px;">
                <input type="checkbox" id="tfRecurCopyAssignees" /> Copiar asignados al repetir
              </label>
            ` : ''}
          </div>
        </div>

        <div class="error-msg" id="tfError"></div>
        <div class="modal-actions">
          <button class="btn secondary" id="tfCancelBtn">Cancelar</button>
          <button class="btn" id="tfSaveBtn">Crear</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    backdrop.querySelector('#tfPriority').innerHTML = PRIORITIES.map((p) => `<option value="${p}" ${p === 'media' ? 'selected' : ''}>${PRIORITY_LABEL[p]}</option>`).join('');
    backdrop.querySelector('#tfShift').innerHTML += SHIFTS.map((s) => `<option value="${s}">${SHIFT_LABEL[s]}</option>`).join('');
    backdrop.querySelector('#tfRecurFreq').innerHTML = RECURRENCE_FREQS.map((f) => `<option value="${f}">${RECURRENCE_LABEL[f]}</option>`).join('');
    backdrop.querySelector('#tfRecurWeekdays').innerHTML = WEEKDAY_LABEL.map((label, i) => `<label><input type="checkbox" class="tfRecurWeekdayCb" value="${i}" /> ${label}</label>`).join('');
    backdrop.querySelector('#tfRecurWeekOrdinal').innerHTML = WEEK_ORDINALS.map((o) => `<option value="${o}">${WEEK_ORDINAL_LABEL[o]}</option>`).join('');
    backdrop.querySelector('#tfRecurWeekday').innerHTML = WEEKDAY_LABEL.map((label, i) => `<option value="${i}">${label}</option>`).join('');

    let assigneesMs = null;
    if (mode === 'board') {
      assigneesMs = renderMultiSelect(backdrop.querySelector('#tfAssigneesWrap'), people, [], { placeholder: 'Elegí una o más personas', groupByRole: true });
    }

    function close() { backdrop.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    setTimeout(() => backdrop.querySelector('#tfTitle')?.focus(), 30);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    backdrop.querySelector('.drawer-close').addEventListener('click', close);
    backdrop.querySelector('#tfCancelBtn').addEventListener('click', close);
    backdrop.querySelector('#tfRecurEnabled').addEventListener('change', (e) => {
      backdrop.querySelector('#tfRecurFields').style.display = e.target.checked ? 'block' : 'none';
    });
    function updateRecurFreqUI() {
      const freq = backdrop.querySelector('#tfRecurFreq').value;
      // Ronda 8, punto A4: 'quincenal' usa los mismos días de la semana que
      // 'semanal' (la paridad de la quincena la calcula el backend solo,
      // anclada a la fecha límite).
      backdrop.querySelector('#tfRecurWeekdaysField').style.display = (freq === 'semanal' || freq === 'quincenal') ? 'block' : 'none';
      backdrop.querySelector('#tfRecurMonthModeField').style.display = freq === 'mensual' ? 'block' : 'none';
      const monthMode = backdrop.querySelector('#tfRecurMonthMode').value;
      backdrop.querySelector('#tfRecurNthWeekdayField').style.display = (freq === 'mensual' && monthMode === 'nth_weekday') ? 'flex' : 'none';
    }
    backdrop.querySelector('#tfRecurFreq').addEventListener('change', updateRecurFreqUI);
    backdrop.querySelector('#tfRecurMonthMode').addEventListener('change', updateRecurFreqUI);

    // Ronda 18, punto 2: withButtonLoading (función común de public/js/api.js)
    // -- este formulario de tarea lo usan TODAS las pantallas de la app
    // (Tablero, Mi Tablero, Objetivos...), así que protegerlo acá cubre un
    // doble clic en "Guardar" desde cualquiera de ellas.
    const tfSaveBtnEl = backdrop.querySelector('#tfSaveBtn');
    tfSaveBtnEl.addEventListener('click', withButtonLoading(tfSaveBtnEl, 'Guardando…', async () => {
      const errorMsg = backdrop.querySelector('#tfError');
      const title = backdrop.querySelector('#tfTitle').value.trim();
      if (!title) { errorMsg.textContent = 'El título es obligatorio'; backdrop.querySelector('#tfTitle').focus(); return; }
      errorMsg.textContent = '';
      const recurEnabled = backdrop.querySelector('#tfRecurEnabled').checked;
      if (recurEnabled && !backdrop.querySelector('#tfDue').value) {
        errorMsg.textContent = 'Una tarea recurrente necesita una fecha límite inicial';
        backdrop.querySelector('#tfDue').focus();
        return;
      }
      const recurFreq = recurEnabled ? backdrop.querySelector('#tfRecurFreq').value : null;
      const recurMonthMode = recurFreq === 'mensual' ? backdrop.querySelector('#tfRecurMonthMode').value : 'dia';
      const copyAssigneesCb = backdrop.querySelector('#tfRecurCopyAssignees');
      const payload = {
        title,
        description: backdrop.querySelector('#tfDesc').value.trim() || null,
        due_date: backdrop.querySelector('#tfDue').value || null,
        priority: backdrop.querySelector('#tfPriority').value,
        shift: backdrop.querySelector('#tfShift').value || null,
        recurrence_freq: recurFreq,
        recurrence_weekdays: recurEnabled ? [...backdrop.querySelectorAll('.tfRecurWeekdayCb:checked')].map((cb) => Number(cb.value)) : [],
        recurrence_until: recurEnabled ? (backdrop.querySelector('#tfRecurUntil').value || null) : null,
        // Ronda 8, punto A4: modo del mes ("día del mes" vs "primer/último
        // X del mes") y "copiar asignados al repetir" (por defecto NO: cada
        // ocurrencia nueva arranca sin asignar, salvo que se tilde esto).
        recurrence_month_mode: recurFreq === 'mensual' ? recurMonthMode : null,
        recurrence_weekday: (recurFreq === 'mensual' && recurMonthMode === 'nth_weekday') ? Number(backdrop.querySelector('#tfRecurWeekday').value) : null,
        recurrence_week_ordinal: (recurFreq === 'mensual' && recurMonthMode === 'nth_weekday') ? Number(backdrop.querySelector('#tfRecurWeekOrdinal').value) : null,
        recurrence_copy_assignees: recurEnabled && copyAssigneesCb ? copyAssigneesCb.checked : false,
        request_token: requestToken,
      };
      if (mode === 'personal') {
        payload.is_personal = true;
        const sucursalVal = backdrop.querySelector('#tfSucursal').value;
        payload.sucursal_id = sucursalVal ? Number(sucursalVal) : null;
      } else {
        payload.area_id = areaId;
        payload.sucursal_id = sucursalId;
        payload.assignee_ids = assigneesMs ? assigneesMs.getSelected() : [];
      }
      let created;
      try {
        created = await Api.createTask(payload);
      } catch (err) {
        errorMsg.textContent = err.message;
        return;
      }
      close();
      showToast(mode === 'personal' ? 'Tarea personal creada' : 'Tarea creada', 'success', 2500);
      if (onSaved) {
        try { await onSaved(created); } catch (err) { showToast(`La tarea se creó, pero no se pudo actualizar la vista: ${err.message}`, 'error'); }
      }
    }));
  }

  return { open };
})();
