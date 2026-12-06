// ---------------------------------------------------------------------
// Operaciones, vista del Staff (Proyección, punto 10): las MISMAS tareas que
// le asignan el supervisor o la gerencia, en tarjetas de tres columnas
// (Pendiente, En progreso, Completada) en vez de la lista. No es un tablero
// aparte: usa las tareas que ya cargó board.html y los mismos permisos del
// servidor (el Staff solo ve y mueve sus propias tareas; no crea ni borra).
//
// Depende de api.js (Api, escapeHtml, fmtDate, isOverdue, PRIORITY_LABEL,
// showToast).
// ---------------------------------------------------------------------
const StaffBoard = (() => {
  const COLS = [
    { id: 'pendiente', label: 'Pendiente' },
    { id: 'en_progreso', label: 'En progreso' },
    { id: 'completada', label: 'Completada' },
  ];
  const MENSAJES = ['¡Bien ahí!', '¡Tarea cumplida!', '¡Crack!', '¡Excelente trabajo!', '¡Una menos!', '¡Así se hace!'];
  const DIAS_COMPLETADAS = 7;
  let previo = null;       // estado anterior de cada tarea, para detectar lo recién completado
  let previoPct = new Map(); // progreso anterior, para animar la barra
  let columnaCel = 'pendiente';
  let opciones = {};
  const reducido = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const svg = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    cal: svg('<path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5"/>'),
    user: svg('<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>'),
    chat: svg('<path d="M5 5h14v10H10l-4 4v-4H5z"/>'),
    play: svg('<path d="M8 5.5v13l10-6.5z"/>'),
    check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  };

  function reciente(t) {
    if (t.status !== 'completada') return true;
    if (!t.completed_at) return true;
    const d = toJsDate(t.completed_at);
    return !d || (Date.now() - d.getTime()) < DIAS_COMPLETADAS * 86400000;
  }

  function tarjeta(t) {
    const vencida = t.status !== 'completada' && isOverdue(t.due_date);
    const antes = previoPct.has(t.id) ? previoPct.get(t.id) : (t.subtask_total ? Math.round((t.subtask_done / t.subtask_total) * 100) : 0);
    const pct = t.subtask_total ? Math.round((t.subtask_done / t.subtask_total) * 100) : 0;
    const accion = t.status === 'pendiente'
      ? `<button type="button" class="sb-btn" data-mover="en_progreso">${IC.play}Empezar</button>`
      : t.status === 'en_progreso' ? `<button type="button" class="sb-btn done" data-mover="completada">${IC.check}Marcar como completada</button>` : '';
    return `
      <article class="sb-card ${t.status}" draggable="true" data-id="${t.id}" tabindex="0" role="button" aria-label="${escapeHtml(t.title)}. Abrir tarea">
        <div class="sb-top"><span class="priority-badge priority-${t.priority}">${escapeHtml(PRIORITY_LABEL[t.priority] || t.priority)}</span>${t.unread ? '<span class="sb-new">Nueva</span>' : ''}${t.unread_comments > 0 ? `<span class="sb-chat" title="Comentarios sin leer">${IC.chat}<span>${t.unread_comments}</span><span class="sb-sr"> comentarios sin leer</span></span>` : ''}</div>
        <h3>${escapeHtml(t.title)}</h3>
        <p class="sb-meta ${vencida ? 'late' : ''}">${IC.cal}<span>${t.due_date ? `${t.status === 'completada' ? 'Fecha límite: ' : vencida ? 'Venció el ' : 'Vence el '}${fmtDate(t.due_date)}` : 'Sin fecha límite'}</span></p>
        ${t.creator_name ? `<p class="sb-meta">${IC.user}<span>La asignó ${escapeHtml(t.creator_name)}</span></p>` : ''}
        ${t.subtask_total ? `<div class="sb-prog" aria-label="${t.subtask_done} de ${t.subtask_total} subtareas hechas"><div class="sb-bar"><i style="width:${antes}%" data-to="${pct}"></i></div><b>${t.subtask_done}/${t.subtask_total}</b></div>` : ''}
        ${accion}
      </article>`;
  }

  async function mover(id, estado) {
    const t = opciones.tareas.find((x) => x.id === id);
    if (!t || t.status === estado) return;
    // Con subtareas sin tildar se pregunta antes de completar la tarea entera.
    const faltan = (t.subtask_total || 0) - (t.subtask_done || 0);
    if (estado === 'completada' && faltan > 0) {
      const ok = await confirmDialog({ title: '¿Marcar la tarea como completada?', message: `${faltan === 1 ? 'Queda 1 subtarea' : `Quedan ${faltan} subtareas`} sin tildar. Podés abrir la tarea para tildarlas una por una.`, confirmText: 'Completar igual' });
      if (!ok) return;
    }
    try {
      await Api.updateTask(id, { status: estado });
      if (opciones.recargar) await opciones.recargar();
    } catch (e) {
      showToast(e.message, 'error', 7000);
    }
  }

  // Dibuja el tablero. tareas: las del área/sucursal elegida (ya filtradas
  // por el servidor a las asignadas a esta persona).
  function render(cont, tareas, opts = {}) {
    opciones = { ...opts, tareas };
    const visibles = tareas.filter(reciente);
    // ¿Se completó algo desde el dibujo anterior?
    if (previo) {
      const recien = visibles.filter((t) => t.status === 'completada' && previo.has(t.id) && previo.get(t.id) !== 'completada');
      if (recien.length) {
        const quedan = visibles.filter((t) => t.status !== 'completada').length;
        festejar({ especial: quedan === 0 });
      }
    }
    previo = new Map(tareas.map((t) => [t.id, t.status]));
    if (!tareas.length) {
      cont.innerHTML = '<div class="sb-empty"><strong>No tenés tareas asignadas acá</strong>Cuando tu supervisor o la gerencia te asignen una, aparece en esta pantalla.</div>';
      return;
    }
    const de = (c) => visibles.filter((t) => t.status === c.id);
    cont.innerHTML = `
      <div class="sb-tabs" role="tablist" aria-label="Estado de las tareas">${COLS.map((c) => `<button type="button" role="tab" aria-selected="${c.id === columnaCel}" data-col="${c.id}">${c.label}<span>${de(c).length}</span></button>`).join('')}</div>
      <div class="sb-cols" data-activa="${columnaCel}">${COLS.map((c) => `
        <section class="sb-col ${c.id}" data-col="${c.id}" aria-label="${c.label}">
          <header><h2>${c.label}</h2><span>${de(c).length}</span></header>
          <div class="sb-list">${de(c).map(tarjeta).join('') || `<p class="sb-none">${c.id === 'pendiente' ? 'Nada pendiente.' : c.id === 'en_progreso' ? 'Nada en curso.' : `Todavía no completaste tareas${DIAS_COMPLETADAS ? ' esta semana' : ''}.`}</p>`}</div>
        </section>`).join('')}</div>`;
    // Barra de subtareas: arranca en el valor anterior y sube con una animación suave.
    requestAnimationFrame(() => cont.querySelectorAll('.sb-bar i').forEach((i) => { i.style.width = `${i.dataset.to}%`; }));
    previoPct = new Map(tareas.filter((t) => t.subtask_total).map((t) => [t.id, Math.round((t.subtask_done / t.subtask_total) * 100)]));

    cont.querySelectorAll('.sb-tabs button').forEach((b) => b.addEventListener('click', () => {
      columnaCel = b.dataset.col;
      cont.querySelector('.sb-cols').dataset.activa = columnaCel;
      cont.querySelectorAll('.sb-tabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    }));
    cont.querySelectorAll('.sb-card').forEach((card) => {
      const id = Number(card.dataset.id);
      card.addEventListener('click', (e) => { if (!e.target.closest('[data-mover]') && opciones.abrir) opciones.abrir(id); });
      card.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === card) { e.preventDefault(); if (opciones.abrir) opciones.abrir(id); } });
      card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', String(id)); e.dataTransfer.effectAllowed = 'move'; card.classList.add('dragging'); });
      card.addEventListener('dragend', () => card.classList.remove('dragging'));
      const b = card.querySelector('[data-mover]');
      if (b) b.addEventListener('click', async (e) => { e.stopPropagation(); if (b.disabled) return; b.disabled = true; await mover(id, b.dataset.mover); b.disabled = false; });
    });
    cont.querySelectorAll('.sb-col').forEach((col) => {
      col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('over'); });
      col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
      col.addEventListener('drop', (e) => { e.preventDefault(); col.classList.remove('over'); const id = Number(e.dataTransfer.getData('text/plain')); if (id) mover(id, col.dataset.col); });
    });
  }

  // Festejo corto (2 a 3 segundos): confeti con los colores de la marca y un
  // sticker con un mensaje al azar. Hecho con SVG y CSS propios. No bloquea
  // la pantalla, se cierra tocando y respeta "reducir movimiento" (en ese
  // caso, solo el sticker, sin animación).
  function festejar({ especial = false } = {}) {
    document.querySelectorAll('.sb-fiesta').forEach((x) => x.remove());
    const msg = especial ? '¡Terminaste todo lo de hoy!' : MENSAJES[Math.floor(Math.random() * MENSAJES.length)];
    const colores = ['#0066ff', '#9933ff', '#003399', '#22c55e', '#ffb020', '#ff5d8f'];
    const n = reducido() ? 0 : (especial ? 70 : 42);
    const confeti = Array.from({ length: n }, (_, i) => {
      const x = Math.round(Math.random() * 100); const giro = Math.round(Math.random() * 720 - 360); const dur = (1.6 + Math.random() * 1.2).toFixed(2); const del = (Math.random() * 0.35).toFixed(2);
      const w = 6 + Math.round(Math.random() * 6); const forma = i % 3 === 0 ? '50%' : '2px';
      return `<i style="left:${x}%;width:${w}px;height:${i % 3 === 1 ? w * 1.8 : w}px;background:${colores[i % colores.length]};border-radius:${forma};--giro:${giro}deg;--dx:${Math.round(Math.random() * 120 - 60)}px;animation-duration:${dur}s;animation-delay:${del}s"></i>`;
    }).join('');
    const el = document.createElement('div');
    el.className = `sb-fiesta ${especial ? 'especial' : ''} ${reducido() ? 'quieto' : ''}`;
    el.innerHTML = `<div class="sb-confeti" aria-hidden="true">${confeti}</div>
      <button type="button" class="sb-sticker" aria-label="${escapeHtml(msg)} Tocar para cerrar">
        <svg viewBox="0 0 120 120" width="96" height="96" aria-hidden="true">
          <defs><linearGradient id="sbG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0066ff"/><stop offset="1" stop-color="#9933ff"/></linearGradient></defs>
          <path fill="url(#sbG)" d="M60 4l11 9 14-3 6 13 14 5-2 14 10 10-9 11 3 14-13 6-5 14-14-2-10 10-11-9-14 3-6-13-14-5 2-14-10-10 9-11-3-14 13-6 5-14 14 2z" transform="rotate(8 60 60)"/>
          ${especial ? '<path d="M60 30l8.5 17.5 19 2.7-13.800 13.400 3.300 19-17-9-17 9 3.300-19-13.800-13.400 19-2.700z" fill="#fff"/>' : '<path d="M37 62l15 15 31-33" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>'}
        </svg>
        <strong>${escapeHtml(msg)}</strong>${especial ? '<span>No te queda nada pendiente.</span>' : ''}
      </button>`;
    const cerrar = () => { el.classList.add('sale'); setTimeout(() => el.remove(), reducido() ? 0 : 220); };
    el.querySelector('.sb-sticker').addEventListener('click', cerrar);
    document.body.appendChild(el);
    const aviso = document.createElement('div'); aviso.className = 'sb-sr'; aviso.setAttribute('role', 'status'); aviso.textContent = msg; el.appendChild(aviso);
    setTimeout(cerrar, especial ? 3200 : 2600);
  }

  function reiniciar() { previo = null; previoPct = new Map(); }

  return { render, festejar, reiniciar };
})();
