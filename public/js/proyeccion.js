// ---------------------------------------------------------------------
// Módulo Proyección: base común de las pantallas y vista de Inicio.
//
// Una sola página (proyeccion.html) con 8 vistas según ?vista=. Este archivo
// arma el encabezado con el selector de complejo, los componentes comunes
// (chips, vacíos, esqueletos, diálogos) y el Inicio. Las demás vistas se
// registran en PY.vistas desde proyeccion-equipos.js y
// proyeccion-contenido.js.
//
// Los permisos de verdad los aplica el servidor; acá solo se oculta lo que
// después el servidor rechazaría.
// ---------------------------------------------------------------------
const PY = (() => {
  const U = ProyUtil;
  const ICONS = {
    play: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M10.5 9.5v5l4-2.5z"/>',
    megaphone: '<path d="M4 10v4h3l8 4V6l-8 4z"/><path d="M18 9.5a3.5 3.5 0 0 1 0 5M8 14.5l1 4.5h2.5"/>',
    disc: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.2"/>',
    server: '<rect x="4" y="4.5" width="16" height="6.5" rx="1.8"/><rect x="4" y="13" width="16" height="6.5" rx="1.8"/><path d="M7.5 7.8h.01M7.5 16.3h.01"/>',
    bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.7 10.7c.6.5 1 1.3 1 2.1V16h5.4v-.2c0-.8.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    brush: '<path d="M14.5 4.5l5 5-7.5 7.5H7v-5z"/><path d="M7 17l-3 3M12 7l5 5"/>',
    projector: '<rect x="2.5" y="8" width="19" height="9.5" rx="2"/><circle cx="9" cy="12.7" r="2.6"/><path d="M15.5 11h3M6 17.5V20M18 17.5V20"/>',
    alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.5M12 16.3h.01"/>',
    triangle: '<path d="M12 4.5l8.5 15h-17z"/><path d="M12 10v4.5M12 17h.01"/>',
    note: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 9.5h8M8 13h5"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.7h.01"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    upload: '<path d="M12 16V5M7 10l5-5 5 5M5 20h14"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    trash: '<path d="M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20h4"/>',
    swap: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
    question: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 16.5h.01"/>',
    minus: '<path d="M6 12h12"/>',
    calendar: '<path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5"/>',
    chart: '<path d="M4 19h16M6 15l4-5 3 3 5-7"/>',
    list: '<path d="M8 7h12M8 12h12M8 17h12M4 7h.01M4 12h.01M4 17h.01"/>',
    film: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M7.5 4v16M16.5 4v16M3.5 9h4M3.5 15h4M16.5 9h4M16.5 15h4"/>',
    copies: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>',
  };
  const ic = (name, cls = 'py-ic') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  const h = escapeHtml;

  const S = { user: null, meta: null, sid: null, vista: 'inicio', picker: null, seq: 0 };
  const vistas = {};
  const VISTAS = ['inicio', 'equipos', 'anomalias', 'posters', 'trailers', 'publicidades', 'discos', 'dcp', 'servidores', 'lamparas', 'limpieza'];
  // Vistas que Dirección y Admin pueden ver para todos los complejos a la vez.
  const CON_TODOS = ['inicio', 'trailers', 'publicidades', 'posters', 'dcp'];

  // ---------- llamadas ----------
  const P = '/api/proyeccion';
  const get = (ruta) => api(P + ruta);
  const send = (method, ruta, body) => api(P + ruta, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const post = (r, b) => send('POST', r, b || {});
  const patch = (r, b) => send('PATCH', r, b);
  const put = (r, b) => send('PUT', r, b);
  const del = (r) => send('DELETE', r);

  // ---------- datos del contexto ----------
  const complejo = () => (S.sid === 'all' ? null : S.meta.complejos.find((c) => c.id === Number(S.sid)) || null);
  const complejoPorId = (id) => S.meta.complejos.find((c) => c.id === Number(id)) || null;
  const puede = () => S.meta.puede;
  const hoy = () => S.meta.hoy;
  const fecha = (iso) => U.fechaCorta(iso, hoy());
  // Marca de tiempo (texto de SQLite o ISO de Postgres) -> "4/12" en hora de Argentina.
  function fechaDe(ts) {
    const d = toJsDate(ts);
    if (!d || Number.isNaN(d.getTime())) return '';
    return fecha(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(d));
  }
  const num = (n, dec) => U.fmtNumero(n, dec);

  // ---------- piezas de interfaz ----------
  const CHIP_ICON = { ok: 'check', warn: 'triangle', bad: 'alert', info: 'info', neutral: 'minus', 'solid-bad': 'alert' };
  function chip(tipo, texto, icono) {
    const i = icono === false ? '' : ic(icono || CHIP_ICON[tipo] || 'minus');
    return `<span class="py-chip ${tipo}">${i}${h(texto)}</span>`;
  }
  function vacio({ icono = 'projector', titulo, texto = '', accion = null }) {
    return `<div class="py-card py-empty"><div class="py-empty-ic">${ic(icono)}</div><h2>${h(titulo)}</h2>${texto ? `<p>${h(texto)}</p>` : ''}${accion ? `<button type="button" class="btn py-cta" data-accion="${h(accion.id)}">${ic(accion.icono || 'plus')}${h(accion.texto)}</button>` : ''}</div>`;
  }
  function esqueleto(tipo = 'grid', n = 6) {
    if (tipo === 'lista') return `<div class="py-skel-list" aria-hidden="true">${Array.from({ length: n }, () => '<div class="py-skel" style="height:64px"></div>').join('')}</div><p class="py-sr">Cargando…</p>`;
    if (tipo === 'split') return `<div class="py-split" aria-hidden="true"><div class="py-skel-list">${Array.from({ length: 5 }, () => '<div class="py-skel" style="height:62px"></div>').join('')}</div><div><div class="py-skel" style="height:112px;margin-bottom:14px"></div><div class="py-skel" style="height:260px"></div></div></div><p class="py-sr">Cargando…</p>`;
    return `<div class="py-skel-grid" aria-hidden="true">${Array.from({ length: n }, () => '<div class="py-skel" style="height:170px"></div>').join('')}</div><p class="py-sr">Cargando…</p>`;
  }
  function errorHtml(e) {
    return `<div class="py-card py-empty"><div class="py-empty-ic">${ic('alert')}</div><h2>No se pudo cargar</h2><p>${h(e && e.message ? e.message : 'Probá de nuevo en un momento.')}</p><button type="button" class="btn secondary" data-accion="reintentar">Reintentar</button></div>`;
  }
  function barra(pct, tipo = '', extra = '') {
    const w = Math.max(0, Math.min(100, Math.round(pct)));
    return `<div class="py-bar ${tipo} ${extra}" role="presentation"><i style="--w:${w}%"></i></div>`;
  }

  // Botón que se bloquea mientras guarda (sin duplicados).
  async function ocupado(btn, fn, texto = 'Guardando…') {
    if (!btn || btn.disabled) return undefined;
    const antes = btn.innerHTML;
    btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = texto;
    try { return await fn(); } finally {
      btn.disabled = false; btn.removeAttribute('aria-busy'); btn.innerHTML = antes;
    }
  }

  // Diálogo. En celular ocupa la pantalla. Devuelve { el, cerrar, error }.
  function dialogo({ titulo, sub = '', cuerpo, ancho = false, acciones = '' }) {
    const previo = document.activeElement;
    const fondo = document.createElement('div');
    fondo.className = 'modal-backdrop py py-modal';
    const id = `pyDlg${++S.seq}`;
    fondo.innerHTML = `
      <div class="modal ${ancho ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="${id}">
        <h3 id="${id}">${h(titulo)}</h3>
        ${sub ? `<p class="py-sub">${h(sub)}</p>` : ''}
        <div class="py-body">${cuerpo}<p class="py-err" role="alert"></p></div>
        <div class="modal-actions"><button type="button" class="btn secondary" data-cerrar>Cancelar</button>${acciones}</div>
      </div>`;
    function cerrar() {
      fondo.remove();
      document.removeEventListener('keydown', onKey, true);
      if (previo && previo.focus) previo.focus();
    }
    function onKey(e) { if (e.key === 'Escape' && document.querySelector('.modal-backdrop:last-of-type') === fondo) { e.stopPropagation(); e.preventDefault(); cerrar(); } }
    fondo.addEventListener('click', (e) => { if (e.target === fondo || e.target.closest('[data-cerrar]')) cerrar(); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(fondo);
    const foco = fondo.querySelector('[autofocus], input:not([type=hidden]):not([type=checkbox]), select, textarea, button:not([data-cerrar])');
    if (foco) setTimeout(() => foco.focus(), 30);
    return { el: fondo, cerrar, error: (msg) => { const p = fondo.querySelector('.py-err'); p.textContent = msg || ''; if (msg) p.scrollIntoView({ block: 'nearest' }); } };
  }

  // Panel lateral (detalle).
  function panel({ titulo, cuerpo }) {
    const previo = document.activeElement;
    const fondo = document.createElement('div');
    fondo.className = 'drawer-backdrop py py-drawer';
    fondo.innerHTML = `<aside class="drawer" role="dialog" aria-modal="true" aria-label="${h(titulo)}"><div class="drawer-header"><h2>${h(titulo)}</h2><button type="button" class="drawer-close" aria-label="Cerrar" data-cerrar>&times;</button></div><div class="py-body">${cuerpo}</div></aside>`;
    function cerrar() { fondo.remove(); document.removeEventListener('keydown', onKey, true); if (previo && previo.focus) previo.focus(); }
    function onKey(e) { if (e.key === 'Escape' && !document.querySelector('.modal-backdrop')) { e.stopPropagation(); e.preventDefault(); cerrar(); } }
    fondo.addEventListener('click', (e) => { if (e.target === fondo || e.target.closest('[data-cerrar]')) cerrar(); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(fondo);
    fondo.querySelector('.drawer-close').focus();
    return { el: fondo, cerrar };
  }

  function archivoBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
      r.onerror = () => reject(new Error('No se pudo leer el archivo'));
      r.readAsDataURL(file);
    });
  }
  function elegirArchivo(accept = '.xls,.xlsx') {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = accept; inp.hidden = true;
      inp.addEventListener('change', () => { resolve(inp.files[0] || null); inp.remove(); });
      document.body.appendChild(inp);
      inp.click();
    });
  }

  // Importar un Excel con vista previa: lee, muestra qué va a pasar y recién
  // al confirmar guarda. "ruta" recibe { data, nombre, confirmar, ...extra }.
  async function importarExcel({ titulo, ayuda, ruta, extra = {}, columnas, fila, resumen, alTerminar }) {
    const file = await elegirArchivo();
    if (!file) return;
    let data; let prev;
    try {
      data = await archivoBase64(file);
      prev = await post(ruta, { ...extra, nombre: file.name, data });
    } catch (e) { showToast(e.message, 'error', 8000); return; }
    const d = dialogo({
      titulo, sub: `${file.name} · ${resumen(prev.resumen)}`, ancho: true,
      cuerpo: `${ayuda ? `<p class="note">${h(ayuda)}</p>` : ''}<div class="py-prev"><table><thead><tr>${columnas.map((c) => `<th>${h(c)}</th>`).join('')}</tr></thead><tbody>${prev.filas.map((f) => `<tr class="${f.accion === 'omitir' ? 'omitir' : ''}">${fila(f)}</tr>`).join('')}</tbody></table></div>`,
      acciones: '<button type="button" class="btn py-cta" data-ok>Importar</button>',
    });
    d.el.querySelector('[data-ok]').addEventListener('click', (ev) => ocupado(ev.currentTarget, async () => {
      try {
        const r = await post(ruta, { ...extra, nombre: file.name, data, confirmar: true });
        d.cerrar();
        showToast(`Importado: ${resumen(r.resumen)}`, 'success');
        if (alTerminar) alTerminar(r);
      } catch (e) { d.error(e.message); }
    }, 'Importando…'));
  }

  // ---------- encabezado ----------
  function encabezado({ migas, titulo, acciones = '', mayus = false }) {
    const head = document.getElementById('pyHead');
    head.innerHTML = `
      <div class="py-head-txt"><p class="py-crumb ${mayus ? 'caps' : ''}">${h(migas)}</p><h1>${h(titulo)}</h1></div>
      <div class="py-head-act"><div id="pyPicker"></div>${acciones}</div>`;
    const conTodos = puede().global && CON_TODOS.includes(S.vista);
    S.picker = renderComplejoPicker(document.getElementById('pyPicker'), {
      options: S.meta.complejos.map((c) => ({ id: c.id, name: c.name })), value: S.sid, allowAll: conTodos,
      userId: S.user.id, onChange: (v) => { S.sid = v === 'all' ? 'all' : Number(v); url(); render(); },
    });
  }
  function migasComplejo(extra = '') {
    const c = complejo();
    return c ? `Proyección · ${c.name}${extra ? ` · ${extra}` : ''}` : 'Proyección · Todos los complejos';
  }

  // ---------- navegación ----------
  function url(params = {}) {
    const q = new URLSearchParams();
    if (S.vista !== 'inicio') q.set('vista', S.vista);
    if (S.sid) q.set('complejo', S.sid);
    for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') q.set(k, v);
    history.replaceState(null, '', `${location.pathname}${q.toString() ? `?${q}` : ''}`);
  }
  function ir(vista, { sid, params = {} } = {}) {
    S.vista = VISTAS.includes(vista) ? vista : 'inicio';
    if (sid !== undefined) S.sid = sid;
    const q = new URLSearchParams();
    if (S.vista !== 'inicio') q.set('vista', S.vista);
    if (S.sid) q.set('complejo', S.sid);
    for (const [k, v] of Object.entries(params)) q.set(k, v);
    // Navegación real: así el menú lateral marca la subsección correcta.
    location.href = `${location.pathname}${q.toString() ? `?${q}` : ''}`;
  }

  async function render() {
    const cont = document.getElementById('pyView');
    const v = vistas[S.vista] || vistas.inicio;
    // "Todos los complejos" solo existe en algunas vistas.
    if (S.sid === 'all' && !(puede().global && CON_TODOS.includes(S.vista))) S.sid = S.meta.complejos[0] ? S.meta.complejos[0].id : null;
    document.getElementById('pyRoot').classList.remove('py-has-fab');
    cont.classList.remove('sv-con-aut');
    if (!S.meta.complejos.length) {
      encabezado({ migas: 'Cabina digital', titulo: 'Proyección', mayus: true });
      cont.innerHTML = vacio({ icono: 'projector', titulo: 'Todavía no tenés un complejo asignado', texto: 'Pedile a tu gerente o a Administración que te asigne una sucursal para ver Proyección.' });
      return;
    }
    const turno = ++S.seq;
    try {
      await v({ cont, vigente: () => turno === S.seq || true });
    } catch (e) {
      cont.innerHTML = errorHtml(e);
      cont.querySelector('[data-accion="reintentar"]').addEventListener('click', render);
    }
    cont.classList.remove('py-view'); void cont.offsetWidth; cont.classList.add('py-view');
    enhanceAccessibility(cont);
  }

  // =====================================================================
  // Inicio
  // =====================================================================
  const MODULOS = [
    { v: 'equipos', icono: 'projector', color: '', titulo: 'Equipos de cada sala', desc: 'La ficha de cada proyector: servidor, sonido, lente, lámpara y su historial.',
      chips: (r) => [r.equipos.total ? chip('neutral plain', `${r.equipos.total} ${r.equipos.total === 1 ? 'equipo' : 'equipos'}`, false) : chip('neutral plain', 'Sin equipos cargados', false), r.equipos.sin_equipo ? chip('warn', `${r.equipos.sin_equipo} ${r.equipos.sin_equipo === 1 ? 'sala sin equipo' : 'salas sin equipo'}`) : ''] },
    { v: 'trailers', icono: 'play', color: '', titulo: 'Trailers y duraciones', desc: 'Catálogo por complejo con buscador. Si no está acá, muestra qué complejo lo tiene.',
      chips: (r) => [chip('neutral plain', `${num(r.trailers.total)} ${r.trailers.total === 1 ? 'trailer' : 'trailers'}`, false), r.trailers.nuevos_semana ? chip('ok', `${r.trailers.nuevos_semana} ${r.trailers.nuevos_semana === 1 ? 'nuevo' : 'nuevos'} esta semana`, 'plus') : ''] },
    { v: 'publicidades', icono: 'megaphone', color: 'violet', titulo: 'Publicidades', desc: 'Qué se exhibe y hasta cuándo. Avisa antes de que venzan y marca en rojo las vencidas.',
      chips: (r) => [r.publicidades.exceden ? chip('solid-bad', `${r.publicidades.exceden} ${r.publicidades.exceden === 1 ? 'excede' : 'exceden'} ${r.publicidades.max_seg}"`) : '', r.publicidades.vencidas ? chip('bad', `${r.publicidades.vencidas} ${r.publicidades.vencidas === 1 ? 'vencida' : 'vencidas'}`) : '', r.publicidades.por_vencer ? chip('warn', `${r.publicidades.por_vencer} por vencer`) : '', !r.publicidades.vencidas && !r.publicidades.por_vencer ? chip(r.publicidades.total ? 'ok' : 'neutral plain', r.publicidades.total ? `${r.publicidades.vigentes} ${r.publicidades.vigentes === 1 ? 'vigente' : 'vigentes'}` : 'Sin publicidades', r.publicidades.total ? 'check' : false) : ''] },
    { v: 'discos', icono: 'disc', color: '', titulo: 'Trailers por disco', desc: 'Cada disco DCP que ingresa: qué trailers traía y cuáles se descargaron en el servidor.',
      chips: (r) => [chip('neutral plain', r.discos.ultimo ? `Último: ${fecha(r.discos.ultimo)}` : 'Sin discos registrados', false), r.discos.sin_completar ? chip('warn', `${r.discos.sin_completar} sin completar`) : ''] },
    { v: 'dcp', icono: 'upload', color: 'violet', titulo: 'Carga de DCP', desc: 'Cada DCP que ingresa: quién lo recibió, qué copia es y en qué salas y TMS ya está cargado.',
      chips: (r) => { const x = r.dcp || { total: 0, pendientes: 0 }; return [chip('neutral plain', x.total ? `${num(x.total)} ${x.total === 1 ? 'DCP registrado' : 'DCP registrados'}` : 'Sin DCP registrados', false), x.pendientes ? chip('warn', `${x.pendientes} por cargar`, 'clock') : (x.total ? chip('ok', 'Todo cargado') : '')]; } },
    { v: 'servidores', icono: 'server', color: '', titulo: 'Contenido de servidores', desc: 'Películas cargadas por sala y TMS, espacio libre, y qué se autorizó para borrar.',
      chips: (r) => [r.servidores.poco_espacio ? chip('bad', `${r.servidores.poco_espacio} con poco espacio`) : chip('ok', 'Espacio en orden'), r.servidores.autorizados ? chip('info', `${r.servidores.autorizados} para borrar`, 'trash') : ''] },
    { v: 'lamparas', icono: 'bulb', color: 'amber', titulo: 'Horas de lámparas', desc: 'Horas usadas y restantes de cada proyector, con alerta cuando se pasa de su vida útil.',
      chips: (r) => [r.lamparas.excedidas ? chip('bad', `${r.lamparas.excedidas} ${r.lamparas.excedidas === 1 ? 'excedida' : 'excedidas'}`) : '', r.lamparas.por_cambiar ? chip('warn', `${r.lamparas.por_cambiar} por cambiar`) : '', r.lamparas.sin_dato ? chip('neutral', `${r.lamparas.sin_dato} sin dato`, 'question') : '', !r.lamparas.excedidas && !r.lamparas.por_cambiar && !r.lamparas.sin_dato ? chip(r.lamparas.en_rango ? 'ok' : 'neutral plain', r.lamparas.en_rango ? `${r.lamparas.en_rango} en rango` : 'Sin equipos', r.lamparas.en_rango ? 'check' : false) : ''] },
    { v: 'limpieza', icono: 'brush', color: 'green', titulo: 'Limpieza de proyectores', desc: 'Limpieza de proyector y filtros por sala: última, próxima y quién la hizo.',
      chips: (r) => [r.limpieza.vencidas ? chip('bad', `${r.limpieza.vencidas} ${r.limpieza.vencidas === 1 ? 'vencida' : 'vencidas'}`) : '', r.limpieza.esta_semana ? chip('warn', `${r.limpieza.esta_semana} esta semana`) : '', r.limpieza.al_dia ? chip('ok', `${r.limpieza.al_dia} al día`) : '', r.limpieza.sin_dato ? chip('neutral', `${r.limpieza.sin_dato} sin dato`, 'question') : ''] },
  ];
  const ALERTA_ICONO = { rojo: 'alert', ambar: 'triangle', azul: 'note' };
  function avisosHtml(avisos, sid) {
    if (!avisos.length) return `<div class="py-alert-ok">${ic('check')}Todo al día: no hay avisos pendientes.</div>`;
    return `<div class="py-alerts">${avisos.map((a) => `<button type="button" class="py-alert ${a.nivel}" data-ir="${a.vista}" data-sid="${sid}" ${a.filtro ? `data-filtro="${a.filtro}"` : ''}>${ic(ALERTA_ICONO[a.nivel])}<span><strong>${h(a.titulo)}</strong><span>${h(a.detalle)}</span></span></button>`).join('')}</div>`;
  }

  vistas.inicio = async ({ cont }) => {
    encabezado({ migas: 'Cabina digital', titulo: 'Proyección', mayus: true });
    cont.innerHTML = `<div class="py-skel" style="height:66px;margin-bottom:18px"></div>${esqueleto('grid', 6)}`;
    const d = await get(`/inicio?sucursal_id=${S.sid}`);
    if (d.todos) {
      cont.innerHTML = `<div class="py-card">${d.complejos.map((c) => {
        const r = c.resumen;
        const pend = c.avisos.filter((a) => a.nivel === 'rojo').length;
        return `<div class="py-allrow">
          <div><h3>${h(c.name)}</h3><div class="py-chips" style="margin:6px 0 8px">${pend ? chip('bad', `${pend} ${pend === 1 ? 'urgente' : 'urgentes'}`) : c.avisos.length ? chip('warn', `${c.avisos.length} ${c.avisos.length === 1 ? 'pendiente' : 'pendientes'}`) : chip('ok', 'Al día')}</div><button type="button" class="py-link" data-ir="inicio" data-sid="${c.id}">Ver el complejo</button></div>
          <div class="py-allmods">${MODULOS.map((m) => `<div><span>${h(m.titulo.replace(' de cada sala', '').replace(' y duraciones', '').replace(' de proyectores', '').replace('Contenido de servidores', 'Servidores').replace('Horas de lámparas', 'Lámparas'))}</span><div class="py-chips">${m.chips(r).filter(Boolean).join('') || chip('neutral plain', '—', false)}</div></div>`).join('')}</div>
        </div>`;
      }).join('')}</div>`;
    } else {
      cont.innerHTML = `${avisosHtml(d.avisos, S.sid)}<div class="py-mods">${MODULOS.map((m) => `
        <a class="py-card py-mod" href="/proyeccion.html?vista=${m.v}&complejo=${S.sid}">
          <div class="py-mod-ic ${m.color}">${ic(m.icono)}</div>
          <h2>${h(m.titulo)}</h2><p>${h(m.desc)}</p>
          <div class="py-chips">${m.chips(d.resumen).filter(Boolean).join('')}</div>
        </a>`).join('')}</div>`;
    }
    cont.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => ir(b.dataset.ir, { sid: Number(b.dataset.sid), params: b.dataset.filtro ? { estado: b.dataset.filtro } : {} })));
  };

  // ---------- arranque ----------
  async function iniciar() {
    const user = await requireSession();
    if (!user) return;
    if (!PROY_VIEW_ROLES.includes(user.role)) { window.location.href = roleHome(user.role); return; }
    S.user = user;
    document.body.classList.add('ready');
    renderTopbar(user, '/proyeccion.html');
    const q = new URLSearchParams(location.search);
    S.vista = VISTAS.includes(q.get('vista')) ? q.get('vista') : 'inicio';
    document.getElementById('pyView').innerHTML = esqueleto('grid', 6);
    try {
      S.meta = await get('/meta');
    } catch (e) {
      document.getElementById('pyView').innerHTML = errorHtml(e);
      return;
    }
    const pedido = q.get('complejo');
    const guardado = pedido || await getPreferredComplejo(user.id);
    const ids = S.meta.complejos.map((c) => c.id);
    if (guardado === 'all' && S.meta.puede.global && CON_TODOS.includes(S.vista)) S.sid = 'all';
    else if (ids.includes(Number(guardado))) S.sid = Number(guardado);
    else S.sid = ids[0] || null;
    if (pedido && S.sid && String(S.sid) === pedido) savePreferredComplejo(user.id, S.sid);
    await render();
  }

  return {
    U, S, vistas, ic, h, get, post, patch, put, del, complejo, complejoPorId, puede, hoy, fecha, fechaDe, num, chip, vacio, esqueleto,
    errorHtml, barra, ocupado, dialogo, panel, archivoBase64, elegirArchivo, importarExcel, encabezado, migasComplejo, url, ir, render, iniciar,
  };
})();
