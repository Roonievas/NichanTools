// ---------------------------------------------------------------------
// Módulo Inventario: base de las pantallas, Inicio y Planillas.
//
// Una página (inventario.html) con vistas según ?vista=: inicio, planilla
// (con ?planilla=ID), stock, movimientos, desperdicios, vencimientos y
// notas. Reutiliza
// las piezas de interfaz de Proyección (PY: íconos, chips, diálogos, vacíos)
// y el asistente de importación. Las demás vistas están en
// inventario-otros.js; Transferir, Asignar productos, Mover productos,
// Movimientos e Importar Excel, en inventario-transferencias.js. Los
// productos no se crean a mano: entran con "Importar Excel", en Planillas.
// Los permisos los aplica el servidor.
// ---------------------------------------------------------------------
const INV = (() => {
  const U = ProyUtil;
  const { ic, h, chip } = PY;
  const S = { user: null, meta: null, sid: null, vista: 'inicio' };
  const vistas = {};
  const VISTAS = ['inicio', 'planilla', 'stock', 'movimientos', 'desperdicios', 'pedidos', 'vencimientos', 'notas'];
  const A = '/api/inventario';
  const get = (r) => api(A + r);
  const send = (method, r, body) => api(A + r, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const post = (r, b) => send('POST', r, b || {}); const put = (r, b) => send('PUT', r, b); const patch = (r, b) => send('PATCH', r, b); const del = (r) => send('DELETE', r);

  const complejo = () => (S.sid === 'all' ? null : S.meta.complejos.find((c) => c.id === Number(S.sid)) || null);
  const hoy = () => S.meta.hoy;
  const num = (n) => U.fmtNumero(n, Number.isInteger(Number(n)) ? 0 : 2);
  const fecha = (iso) => U.fechaCorta(iso, hoy());
  const cls = (cat) => `c-${U.normBusqueda(cat || 'otros')}`;
  const movil = () => window.matchMedia('(max-width: 720px)').matches;
  // "hoy 14:10" / "ayer 23:40" / "hace 4 días" / "4/12" a partir de una marca de tiempo.
  function cuando(ts) {
    const d = toJsDate(ts);
    if (!d || Number.isNaN(d.getTime())) return '';
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(d);
    const hora = new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    const dias = U.diasEntre(f, hoy());
    if (dias === 0) return `hoy ${hora}`;
    if (dias === 1) return `ayer ${hora}`;
    return dias < 7 ? `hace ${dias} días` : fecha(f);
  }
  // Mini gráfico de línea (sparkline) con los últimos valores.
  function spark(serie, clase = 'iv-spark', etiqueta = '') {
    const vs = serie.map((s) => Number(s.v) || 0);
    if (vs.length < 2) return '';
    const W = 92; const H = 34; const max = Math.max(...vs, 1); const min = Math.min(...vs, 0);
    const x = (i) => 3 + (i / (vs.length - 1)) * (W - 6); const y = (v) => H - 4 - ((v - min) / (max - min || 1)) * (H - 8);
    const linea = vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    return `<svg class="${clase}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${h(etiqueta || `Últimos ${vs.length} valores: ${vs.join(', ')}`)}"><path class="a" d="${linea} L${x(vs.length - 1).toFixed(1)},${H} L3,${H} Z"/><path class="l" d="${linea}"/><circle cx="${x(vs.length - 1).toFixed(1)}" cy="${y(vs[vs.length - 1]).toFixed(1)}" r="2.6"/></svg>`;
  }
  // Check animado de "guardado".
  function okAnimado(texto) {
    const el = document.createElement('div');
    el.className = 'iv-okmark'; el.setAttribute('role', 'status');
    el.innerHTML = `<div><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29"/><path d="M19 33l9 9 17-19"/></svg>${h(texto)}</div>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1000);
  }
  function vibrar() { try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(8); } catch { /* sin vibración */ } }

  // ---------- encabezado y navegación ----------
  function encabezado({ migas, titulo, tituloHtml, acciones = '', conTodos = false }) {
    document.getElementById('ivHead').innerHTML = `<div class="py-head-txt"><p class="py-crumb">${h(migas)}</p><h1>${tituloHtml || h(titulo)}</h1></div><div class="py-head-act"><div id="ivPicker"></div>${acciones}</div>`;
    renderComplejoPicker(document.getElementById('ivPicker'), {
      options: S.meta.complejos.map((c) => ({ id: c.id, name: c.name })), value: S.sid, allowAll: conTodos && S.meta.puede.global, userId: S.user.id,
      onChange: (v) => { S.sid = v === 'all' ? 'all' : Number(v); if (S.vista === 'planilla') { ir('inicio'); return; } url(); render(); },
    });
  }
  function url(params = {}) {
    const q = new URLSearchParams();
    if (S.vista !== 'inicio' && S.vista !== 'planilla') q.set('vista', S.vista);
    if (S.sid) q.set('complejo', S.sid);
    for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') q.set(k, v);
    history.replaceState(null, '', `${location.pathname}${q.toString() ? `?${q}` : ''}`);
  }
  function ir(vista, params = {}) {
    const q = new URLSearchParams();
    if (vista !== 'inicio' && vista !== 'planilla') q.set('vista', vista);
    if (S.sid) q.set('complejo', S.sid);
    for (const [k, v] of Object.entries(params)) q.set(k, v);
    location.href = `${location.pathname}${q.toString() ? `?${q}` : ''}`;
  }
  async function recargarMeta() { S.meta = await get('/meta'); }
  async function render() {
    const cont = document.getElementById('ivView');
    document.getElementById('ivRoot').classList.remove('py-has-fab', 'iv-movil');
    if (S.sid === 'all' && S.vista !== 'stock') S.sid = S.meta.complejos[0] ? S.meta.complejos[0].id : null;
    if (!S.meta.complejos.length) {
      document.getElementById('ivHead').innerHTML = '<div class="py-head-txt"><h1>Inventario</h1></div>';
      cont.innerHTML = PY.vacio({ icono: 'list', titulo: 'Todavía no tenés un complejo asignado', texto: 'Pedile a tu gerente o a Administración que te asigne una sucursal para ver Inventario.' });
      return;
    }
    try { await (vistas[S.vista] || vistas.inicio)({ cont }); } catch (e) {
      cont.innerHTML = PY.errorHtml(e);
      cont.querySelector('[data-accion="reintentar"]').addEventListener('click', render);
    }
    cont.classList.remove('py-view'); void cont.offsetWidth; cont.classList.add('py-view');
    enhanceAccessibility(cont);
  }

  // Importar cantidades a una planilla. Los productos tienen que existir
  // (se cargan con "Importar Excel", en Planillas): acá no se crean.
  function importar(planilla, alTerminar) {
    const c = complejo();
    Importador.abrir({
      titulo: planilla ? `Importar a ${planilla.nombre}` : 'Importar productos', sub: `${c.name}. Excel exportado del otro sistema, o un CSV.`,
      conModo: !!planilla && planilla.tipo === 'persistente',
      campos: [{ id: 'producto', label: 'Producto', obligatorio: true, alias: ['nombre', 'descripcion', 'articulo', 'insumo', 'item'] }, { id: 'cantidad', label: 'Cantidad', alias: ['stock', 'cant', 'existencia', 'unidades'] }, { id: 'categoria', label: 'Categoría', alias: ['rubro', 'familia', 'grupo', 'linea'] }, { id: 'codigo', label: 'Código', alias: ['cod', 'sku', 'codigoexterno', 'id'] }, { id: 'proveedor', label: 'Proveedor', alias: ['prov', 'marca'] }, { id: 'unidad_compra', label: 'Se pide por', alias: ['unidadcompra', 'presentacion', 'bulto'] }, { id: 'factor_compra', label: 'Unidades por caja', alias: ['unidadesporcaja', 'uxb', 'porcaja', 'factor'] }, { id: 'factor_venta', label: 'Rinde para la venta', alias: ['rinde', 'factorventa'] }, { id: 'vencimiento', label: 'Vencimiento', alias: ['vence', 'fechavencimiento', 'venc', 'vto'] }],
      leer: (data, nombre) => post('/importar/leer', { data, nombre }),
      enviar: (filas, modo, confirmar) => post('/importar', { sucursal_id: c.id, planilla_id: planilla ? planilla.id : null, modo, filas, confirmar }),
      alTerminar: async () => { await recargarMeta(); if (alTerminar) alTerminar(); },
    });
  }

  // =====================================================================
  // Inicio
  // =====================================================================
  const SIGLA = (p) => (p.clase === 'gaveta' ? `G${(p.nombre.match(/\d+/) || [''])[0]}` : p.nombre.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).replace(/^(.)(.)?$/, (m, a, b) => a.toUpperCase() + (b ? b.toLowerCase() : '')));
  vistas.inicio = async ({ cont }) => {
    const c = complejo();
    const largo = new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
    encabezado({ migas: largo.charAt(0).toUpperCase() + largo.slice(1), titulo: 'Inventario', acciones: `<button type="button" class="btn secondary" id="ivAsignar">${ic('list')}Asignar productos</button>${S.meta.puede.importar_productos ? `<button type="button" class="btn py-cta" id="ivImp">${ic('upload')}Importar Excel</button>` : ''}` });
    const bia = document.getElementById('ivAsignar'); if (bia) bia.addEventListener('click', () => INV.asignar({ alTerminar: render }));
    const bic = document.getElementById('ivImp'); if (bic) bic.addEventListener('click', () => INV.importarExcel(render));
    cont.innerHTML = `<div class="iv-kpis">${Array.from({ length: 4 }, () => '<div class="py-skel" style="height:104px"></div>').join('')}</div>${PY.esqueleto('grid', 8)}`;
    const d = await get(`/inicio?sucursal_id=${c.id}`);
    const k = d.kpis;
    const cats = Object.entries(k.desperdicio.por_categoria).map(([n, v]) => `${v} ${n.toLowerCase()}`).join(' · ');
    const crit = k.vencimientos.criticos + k.vencimientos.vencidos;
    const diasV = k.vencimientos.dias || { critico: 15, atencion: 30, proximo: 60 };
    cont.innerHTML = `
      <div class="iv-kpis">
        <div class="py-card iv-kpi ${k.candy.total && k.candy.guardadas === k.candy.total ? 'ok' : ''}"><span>Candy de hoy</span><b>${k.candy.guardadas} <small>de ${k.candy.total}</small></b>${PY.barra(k.candy.total ? (k.candy.guardadas / k.candy.total) * 100 : 0)}<em>${k.candy.ultima ? `Último conteo: ${cuando(k.candy.ultima.en)}${k.candy.ultima.por ? ` · ${h(k.candy.ultima.por)}` : ''}` : 'Todavía sin conteos'}</em></div>
        <a class="py-card iv-kpi" href="/inventario.html?vista=stock&complejo=${c.id}"><span>Productos en stock</span><b data-contar="${k.productos.total}">${k.productos.total}</b><em>en ${k.productos.planillas} planillas</em></a>
        <a class="py-card iv-kpi ${k.desperdicio.registros ? 'warn' : ''}" href="/inventario.html?vista=desperdicios&complejo=${c.id}"><span>Desperdicio de hoy</span><b data-contar="${k.desperdicio.registros}">${k.desperdicio.registros}</b> <small style="color:var(--muted)">${k.desperdicio.registros === 1 ? 'registro' : 'registros'}</small><em>${h(cats || 'Nada cargado hoy')}</em>${spark(k.desperdicio.serie, 'iv-spark', `Desperdicios de los últimos 7 días: ${k.desperdicio.serie.map((s) => s.v).join(', ')}`)}</a>
        <a class="py-card iv-kpi ${crit ? 'bad' : 'ok'}" href="/inventario.html?vista=vencimientos&complejo=${c.id}"><span>Vencimientos críticos</span><b data-contar="${crit}">${crit}</b> <small>${crit === 1 ? 'lote' : 'lotes'}</small><em>${crit ? `${k.vencimientos.criticos} en ${diasV.critico} días o menos${k.vencimientos.vencidos ? ` · ${k.vencimientos.vencidos} ya vencidos` : ''}` : k.vencimientos.proximos ? `Nada vence en ${diasV.critico} días · ${k.vencimientos.proximos} ${k.vencimientos.proximos === 1 ? 'lote' : 'lotes'} en los próximos ${diasV.proximo}` : `Nada vence en ${diasV.critico} días`}</em></a>
      </div>
      <h2 class="iv-h2">Planillas de ${h(c.name)}</h2>
      <div class="iv-planillas">${d.planillas.map((p) => {
        const estado = p.tipo === 'diaria' ? (p.al_dia ? chip('ok', 'Hoy guardada', 'check') : chip('warn', 'Falta hoy', 'clock')) : (p.productos ? chip('info', 'Al día', 'check') : chip('neutral', 'Sin cargar', 'question'));
        const pie = p.tipo === 'diaria'
          ? (p.al_dia ? `Guardada ${cuando(p.ultimo.en)}${p.ultimo.por ? ` por ${h(p.ultimo.por)}` : ''}` : (p.ultimo ? `Hoy sin cargar · último ${cuando(p.ultimo.en)}` : 'Todavía sin conteos'))
          : (p.ultimo ? `Editada ${cuando(p.ultimo.en)}${p.ultimo.por ? ` por ${h(p.ultimo.por)}` : ''}` : 'Sin movimientos todavía');
        return `<a class="py-card iv-pl" href="/inventario.html?complejo=${c.id}&planilla=${p.id}"><div class="iv-pl-top"><span class="iv-sigla ${p.clase}">${h(SIGLA(p))}</span>${estado}</div><h3>${h(p.nombre)}</h3><p>${p.tipo === 'diaria' ? 'Diaria · vuelve a 0 al guardar' : 'Se mantiene · editar si sale o entra algo'} · ${p.productos} ${p.productos === 1 ? 'producto' : 'productos'}</p><footer>${pie}</footer></a>`;
      }).join('')}<button type="button" class="iv-add" id="ivAddPl">${ic('plus')}<span>Agregar gaveta o sector</span></button></div>`;
    // Contadores que suben.
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) cont.querySelectorAll('[data-contar]').forEach((b) => { const fin = Number(b.dataset.contar); if (fin < 2) return; const t0 = performance.now(); const paso = (t) => { const p = Math.min(1, (t - t0) / 500); b.textContent = Math.round(fin * (1 - (1 - p) ** 3)); if (p < 1) requestAnimationFrame(paso); }; requestAnimationFrame(paso); });
    cont.querySelector('#ivAddPl').addEventListener('click', () => {
      const gavetas = c.planillas.filter((p) => p.clase === 'gaveta' && p.activa).length;
      const dlg = PY.dialogo({
        titulo: 'Agregar gaveta o sector', sub: c.name,
        cuerpo: `<div class="iv-mot" style="margin-bottom:14px"><label><input type="radio" name="apTipo" value="gaveta" ${gavetas < 4 ? 'checked' : 'disabled'} />Gaveta${gavetas >= 4 ? ' (ya hay 4)' : ''}</label><label><input type="radio" name="apTipo" value="sector" ${gavetas >= 4 ? 'checked' : ''} />Otro sector</label></div>
          <div id="apSector" ${gavetas < 4 ? 'hidden' : ''}><div class="field"><label for="apNombre">Nombre del sector</label><input id="apNombre" placeholder="Heladera, Depósito 2…" /></div>
          <div class="field"><label for="apComp">Cómo se usa</label><select id="apComp"><option value="persistente">Se mantiene (como una gaveta)</option><option value="diaria">Diaria (se cuenta todos los días y vuelve a 0)</option></select></div></div>
          <p class="note">Para sacar una gaveta que ya no se usa, entrá a su planilla y tocá "Desactivar".</p>`,
        acciones: '<button type="button" class="btn py-cta" data-ok>Agregar</button>',
      });
      dlg.el.querySelectorAll('[name="apTipo"]').forEach((r) => r.addEventListener('change', () => { dlg.el.querySelector('#apSector').hidden = dlg.el.querySelector('[name="apTipo"]:checked').value !== 'sector'; }));
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try {
          const tipo = dlg.el.querySelector('[name="apTipo"]:checked').value;
          const r = await post('/planillas', tipo === 'gaveta' ? { sucursal_id: c.id, clase: 'gaveta' } : { sucursal_id: c.id, clase: 'sector', nombre: dlg.el.querySelector('#apNombre').value, tipo: dlg.el.querySelector('#apComp').value });
          dlg.cerrar(); showToast(`${r.nombre} agregada`, 'success'); await recargarMeta(); render();
        } catch (e) { dlg.error(e.message); }
      }));
    });
  };

  // =====================================================================
  // Planilla (diaria o persistente)
  // =====================================================================
  const CLAVE = (id, f) => `inv_borrador_${S.user.id}_${id}_${f}`;
  function tabs(c, actual) {
    return `<nav class="iv-tabs" aria-label="Planillas">${c.planillas.filter((p) => p.activa).map((p) => `<a class="py-filter" href="/inventario.html?complejo=${c.id}&planilla=${p.id}" aria-pressed="${p.id === actual}" ${p.id === actual ? 'aria-current="page"' : ''} style="text-decoration:none;display:inline-flex;align-items:center">${h(p.nombre)}</a>`).join('')}<div class="py-search sm">${ic('search')}<input type="search" id="plBuscar" placeholder="Buscar producto" aria-label="Buscar producto en la planilla" autocomplete="off" /></div></nav>`;
  }
  function grupos(items) {
    const g = new Map();
    for (const i of items) { if (!g.has(i.categoria)) g.set(i.categoria, []); g.get(i.categoria).push(i); }
    return [...g.entries()];
  }
  // Enter pasa al siguiente campo; flechas arriba y abajo recorren la planilla.
  // Productos que vienen en caja: botón "cajas + sueltas" al lado de la
  // cantidad. Calcula el total en unidades y lo escribe en el campo.
  const cajasBtn = (i) => (i.caja ? `<button type="button" class="iv-cajas" data-cajas="${i.caja.n}" data-ucaja="${h(i.caja.u)}" data-prod="${h(i.nombre)}" title="Cargar como cajas + sueltas">${h(i.caja.u)} de ${num(i.caja.n)}</button>` : '');
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('.iv-cajas'); if (!b) return;
    const inp = b.parentElement.querySelector('.iv-num'); if (!inp) return;
    const n = Number(b.dataset.cajas); const u = b.dataset.ucaja; const actual = U.parseNumeroAR(inp.value) || 0;
    const dlg = PY.dialogo({
      titulo: 'Cajas + sueltas', sub: `${b.dataset.prod}: cada ${u} trae ${num(n)}.`,
      cuerpo: `<div class="py-grid2"><div class="field"><label for="cjC">Cantidad de ${h(u)}s</label><input id="cjC" inputmode="numeric" autocomplete="off" value="${Math.floor(actual / n) || ''}" placeholder="0" /></div><div class="field"><label for="cjS">Sueltas</label><input id="cjS" inputmode="numeric" autocomplete="off" value="${actual % n || ''}" placeholder="0" /></div></div><p class="iv-cajas-total" id="cjT" aria-live="polite"></p>`,
      acciones: '<button type="button" class="btn py-cta" data-ok>Usar ese total</button>',
    });
    const total = () => { const c = U.parseNumeroAR(dlg.el.querySelector('#cjC').value) || 0; const s = U.parseNumeroAR(dlg.el.querySelector('#cjS').value) || 0; return { c, s, t: Math.round((c * n + s) * 1000) / 1000 }; };
    const pintarT = () => { const x = total(); dlg.el.querySelector('#cjT').innerHTML = `${num(x.c)} × ${num(n)} + ${num(x.s)} = <b>${num(x.t)}</b> unidades`; };
    dlg.el.querySelectorAll('input').forEach((x) => x.addEventListener('input', pintarT)); pintarT();
    const usar = () => { const x = total(); if (x.c < 0 || x.s < 0) { dlg.error('Las cantidades no pueden ser negativas.'); return; } inp.value = String(x.t).replace('.', ','); inp.dispatchEvent(new Event('input', { bubbles: true })); dlg.cerrar(); inp.focus(); };
    dlg.el.querySelector('[data-ok]').addEventListener('click', usar);
    dlg.el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); usar(); } });
  });

  function teclado(cont, sel) {
    cont.addEventListener('keydown', (e) => {
      if (!e.target.matches(sel)) return;
      const todos = [...cont.querySelectorAll(sel)].filter((x) => x.offsetParent && !x.readOnly);
      const i = todos.indexOf(e.target);
      if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); (todos[i + 1] || todos[i]).focus(); (todos[i + 1] || todos[i]).select(); } else if (e.key === 'ArrowUp') { e.preventDefault(); (todos[i - 1] || todos[i]).focus(); (todos[i - 1] || todos[i]).select(); }
    });
  }
  const filtrar = (cont, selFila) => { const inp = cont.querySelector('#plBuscar'); if (!inp) return; inp.addEventListener('input', () => { const q = U.normBusqueda(inp.value); cont.querySelectorAll(selFila).forEach((r) => { r.hidden = !!q && !r.dataset.n.includes(q); }); cont.querySelectorAll('.iv-cat').forEach((cat) => { cat.hidden = ![...cat.querySelectorAll(selFila)].some((r) => !r.hidden); }); }); };

  // Renglón de historial de una transferencia: "−240 Baldes · transferido a
  // Candy arriba · Rocio · hoy 11:40".
  function liTransf(x) {
    const d = Math.round(((x.despues || 0) - (x.antes || 0)) * 1000) / 1000;
    const m = String(x.motivo || 'Transferencia').trim();
    return `<li class="iv-li-tr"><span class="iv-ava tr ${d < 0 ? 'menos' : 'mas'}">${ic('swap')}</span><span>${d ? `<b class="iv-delta ${d < 0 ? 'menos' : 'mas'}">${d < 0 ? '−' : '+'}${num(Math.abs(d))}</b> ` : ''}${h(x.producto || '')}<small>${h(m.charAt(0).toLowerCase() + m.slice(1))} · ${h((x.por || 'Alguien').split(' ')[0])} · ${h(cuando(x.created_at))}</small></span></li>`;
  }
  const buscable = (i) => h(U.normBusqueda(`${i.nombre} ${i.codigo || ''}`));
  const codigoHtml = (i) => (i.codigo ? `<span class="iv-cod" title="Código">${h(i.codigo)}</span>` : '');

  vistas.planilla = async ({ cont }) => {
    const c = complejo();
    const q = new URLSearchParams(location.search);
    const id = Number(q.get('planilla')) || (c.planillas.find((p) => p.activa) || {}).id;
    const meta = c.planillas.find((p) => p.id === id);
    if (!meta) { ir('inicio'); return; }
    cont.innerHTML = PY.esqueleto('grid', 3);
    if (meta.tipo === 'diaria') await diaria(cont, c, meta, q.get('fecha')); else await persistente(cont, c, meta);
  };

  async function diaria(cont, c, meta, fechaPedida) {
    const d = await get(`/planillas/${meta.id}${fechaPedida ? `?fecha=${fechaPedida}` : ''}`);
    const editable = d.editable;
    if (movil()) document.getElementById('ivRoot').classList.add('iv-movil');
    encabezado({
      migas: `Inventario · ${c.name}`, tituloHtml: `${h(movil() ? `Conteo de ${meta.nombre}` : `Planilla de ${meta.nombre}`)}<span class="iv-tipo">Diaria</span>`,
      acciones: `<label class="btn secondary" style="gap:8px;cursor:pointer">Ver planilla del día <input type="date" id="plFecha" value="${d.fecha}" max="${d.hoy}" style="border:0;background:none;font:inherit;min-height:0;padding:0" aria-label="Ver planilla del día" /></label>${editable ? `<button type="button" class="btn secondary" id="plImp">${ic('upload')}Importar desde Excel</button><button type="button" class="btn secondary" id="plProd">${ic('list')}Asignar productos</button>${d.items.length ? `<button type="button" class="btn secondary" id="plMover">${ic('swap')}Mover productos</button>` : ''}<button type="button" class="btn py-cta" id="plTr">${ic('swap')}Transferir</button>` : ''}`,
    });
    document.getElementById('plFecha').addEventListener('change', (e) => ir('planilla', { planilla: meta.id, ...(e.target.value && e.target.value !== d.hoy ? { fecha: e.target.value } : {}) }));
    const recargar = () => diaria(cont, c, meta, fechaPedida);
    const bi = document.getElementById('plImp'); if (bi) bi.addEventListener('click', () => importar(meta, recargar));
    const ba = document.getElementById('plProd'); if (ba) ba.addEventListener('click', () => INV.asignar({ planilla: meta, alTerminar: recargar }));
    const bm = document.getElementById('plMover'); if (bm) bm.addEventListener('click', () => INV.mover({ planilla: meta, alTerminar: recargar }));
    const bt = document.getElementById('plTr'); if (bt) bt.addEventListener('click', () => INV.transferir({ desde: meta.id, alTerminar: recargar }));
    if (!d.items.length) {
      cont.innerHTML = tabs(c, meta.id) + (editable
        ? PY.vacio({ icono: 'list', titulo: `${meta.nombre} todavía no tiene productos`, texto: 'Elegí qué productos se cuentan acá todos los días. Quedan fijos: no hay que volver a elegirlos.', accion: { id: 'add', texto: 'Asignar productos', icono: 'list' } })
        : PY.vacio({ icono: 'calendar', titulo: `No hay un conteo guardado el ${fecha(d.fecha)}`, texto: 'Elegí otro día en "Ver planilla del día".' }));
      const b = cont.querySelector('[data-accion="add"]'); if (b) b.addEventListener('click', () => INV.asignar({ planilla: meta, alTerminar: recargar }));
      return;
    }
    // Borrador: si quedó un conteo a medias en este dispositivo, se recupera.
    let borrador = null;
    if (editable) { try { borrador = JSON.parse(localStorage.getItem(CLAVE(meta.id, d.fecha)) || 'null'); } catch { borrador = null; } }
    const valor = (i) => (borrador && borrador[i.producto_id] !== undefined ? borrador[i.producto_id] : (i.cantidad === null ? '' : num(i.cantidad)));
    const pista = d.anterior ? (d.anterior.es_ayer ? 'Ayer' : fecha(d.anterior.fecha)) : null;
    // Ingresó: lo transferido a esta planilla desde el último conteo. No toca
    // lo que se cuenta. Salida = conteo anterior + ingresó − conteo actual.
    const sig = (n) => `${n < 0 ? '−' : '+'}${num(Math.abs(n))}`;
    const mov = (i) => {
      const partes = [];
      if (i.ingreso) partes.push(`<span class="iv-ing ${i.ingreso < 0 ? 'menos' : ''}" title="Transferido a esta planilla desde el último conteo guardado">Ingresó <b>${sig(i.ingreso)}</b></span>`);
      if (i.salida !== null && i.salida !== undefined) partes.push(`<span class="iv-sal" title="Conteo anterior + ingresó − conteo actual">Salida <b>${num(i.salida)}</b></span>`);
      if (i.ingreso_proximo) partes.push(`<span class="iv-ing prox" title="Entró después de guardar el conteo de hoy">${sig(i.ingreso_proximo)} para el próximo conteo</span>`);
      return partes.length ? `<span class="iv-mov">${partes.join('')}</span>` : '';
    };
    const hayIngresos = d.items.some((i) => i.ingreso || i.ingreso_proximo);
    const movs = d.movimientos || [];
    cont.innerHTML = `${tabs(c, meta.id)}
      ${hayIngresos && editable ? `<p class="iv-readonly iv-ing-note">${ic('swap')}<span><b>Ingresó</b> es lo que se transfirió a ${h(meta.nombre)} desde el último conteo. No cambia lo que contás: contá lo que hay y guardá como siempre.</span></p>` : ''}
      ${movs.length ? `<details class="py-card iv-movs"><summary>${ic('swap')}Transferencias recientes<span>${movs.length}</span></summary><div class="iv-hist"><ol>${movs.map(liTransf).join('')}</ol><a class="py-link" style="display:inline-block;margin-top:12px;text-decoration:underline" href="/inventario.html?vista=movimientos&complejo=${c.id}&planilla_id=${meta.id}">Ver todos los movimientos</a></div></details>` : ''}
      ${editable ? (d.conteo ? `<p class="iv-readonly" style="background:var(--ok-bg);color:var(--ok-ink)">${ic('check')}<span>El conteo de hoy ya está guardado (${cuando(d.conteo.guardado_en)} por ${h(d.conteo.guardado_por || '—')}${d.conteo.corregido_por ? `, corregido por ${h(d.conteo.corregido_por)}` : ''}). Si hay un error, corregilo y volvé a guardar: queda en el historial.</span></p>` : '')
        : `<p class="iv-readonly">${ic('calendar')}<span>Planilla del ${fecha(d.fecha)}, solo lectura.${d.conteo ? ` La guardó ${h(d.conteo.guardado_por || '—')} (${cuando(d.conteo.guardado_en)}).` : ' Ese día no se guardó el conteo.'}</span></p>`}
      <div class="iv-cols">${grupos(d.items).map(([cat, items]) => `<section class="py-card iv-cat ${cls(cat)}"><header><h2>${h(cat)}</h2><span data-cuenta></span></header>${items.map((i) => `
        <div class="iv-row" data-n="${buscable(i)}" data-pid="${i.producto_id}"><label for="pc${i.producto_id}"><b>${h(i.nombre)}</b><small>${i.codigo ? `${codigoHtml(i)} · ` : ''}${pista && i.anterior !== null ? `${pista}: ${num(i.anterior)} ${h(i.unidad)}` : `Sin conteo anterior`}</small>${mov(i)}</label>
        ${editable ? cajasBtn(i) : ''}<span class="iv-ctrl">${editable ? '<button type="button" class="iv-step" data-paso="-1" aria-label="Restar uno" tabindex="-1">−</button>' : ''}<input class="iv-num" id="pc${i.producto_id}" inputmode="decimal" autocomplete="off" placeholder="0" value="${h(String(valor(i)))}" ${editable ? '' : 'readonly'} aria-label="Cantidad de ${h(i.nombre)}" />${editable ? '<button type="button" class="iv-step mas" data-paso="1" aria-label="Sumar uno" tabindex="-1">+</button>' : ''}</span></div>`).join('')}</section>`).join('')}</div>
      ${editable ? `<div class="iv-bar"><div class="iv-bar-prog"><b id="plProg"></b>${'<div class="py-bar"><i id="plProgBar" style="width:0%"></i></div>'}</div><p>Al guardar, el conteo queda archivado como ${fecha(d.fecha)} y mañana la planilla arranca en 0.</p><button type="button" class="btn py-cta" id="plGuardar">${d.conteo ? 'Guardar corrección' : 'Guardar conteo de hoy'}</button></div>` : ''}`;
    const filas = [...cont.querySelectorAll('.iv-row')];
    const progreso = () => {
      let llenos = 0;
      for (const f of filas) { const lleno = f.querySelector('.iv-num').value.trim() !== ''; f.classList.toggle('lleno', lleno); if (lleno) llenos += 1; }
      cont.querySelectorAll('.iv-cat').forEach((cat) => { const fs = [...cat.querySelectorAll('.iv-row')]; cat.querySelector('[data-cuenta]').textContent = `${fs.filter((f) => f.classList.contains('lleno')).length} de ${fs.length}`; });
      const p = cont.querySelector('#plProg'); if (p) { p.textContent = movil() ? `${llenos} de ${filas.length} cargados · mañana arranca en 0` : `${llenos} de ${filas.length} productos cargados`; cont.querySelector('#plProgBar').style.width = `${filas.length ? (llenos / filas.length) * 100 : 0}%`; }
    };
    const guardarBorrador = () => { const o = {}; for (const f of filas) { const v = f.querySelector('.iv-num').value.trim(); if (v !== '') o[f.dataset.pid] = v; } try { localStorage.setItem(CLAVE(meta.id, d.fecha), JSON.stringify(o)); } catch { /* sin espacio */ } };
    progreso(); filtrar(cont, '.iv-row');
    if (!editable) return;
    if (borrador && Object.keys(borrador).length) showToast('Recuperamos el conteo que habías empezado en este dispositivo.', 'info');
    teclado(cont, '.iv-num');
    cont.addEventListener('input', (e) => { if (e.target.matches('.iv-num')) { e.target.removeAttribute('aria-invalid'); progreso(); guardarBorrador(); } });
    cont.querySelectorAll('.iv-step').forEach((b) => b.addEventListener('click', () => {
      const inp = b.closest('.iv-row').querySelector('.iv-num'); const actual = U.parseNumeroAR(inp.value) || 0;
      inp.value = String(Math.max(0, actual + Number(b.dataset.paso))); vibrar(); progreso(); guardarBorrador();
    }));
    cont.querySelector('#plGuardar').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
      const items = []; let mal = null;
      for (const f of filas) { const inp = f.querySelector('.iv-num'); const v = inp.value.trim(); if (v === '') continue; if (U.parseNumeroAR(v) === null || U.parseNumeroAR(v) < 0) { inp.setAttribute('aria-invalid', 'true'); mal = mal || inp; } items.push({ producto_id: Number(f.dataset.pid), cantidad: v }); }
      if (mal) { mal.focus(); showToast('Hay cantidades que no son números. Revisá las marcadas en rojo.', 'error'); return; }
      const sinCargar = filas.length - items.length;
      if (sinCargar && !(await confirmDialog({ title: `Quedan ${sinCargar} ${sinCargar === 1 ? 'producto' : 'productos'} sin cargar`, message: 'Se guardan en 0. Después podés corregir el conteo de hoy.', confirmText: 'Guardar igual' }))) return;
      try {
        const r = await put(`/planillas/${meta.id}/conteo`, { fecha: d.fecha, items });
        try { localStorage.removeItem(CLAVE(meta.id, d.fecha)); } catch { /* nada */ }
        okAnimado(r.corregido ? 'Corrección guardada' : 'Conteo guardado');
        await recargar();
      } catch (e) { showToast(e.message, 'error', 8000); }
    }));
  }

  async function persistente(cont, c, meta) {
    const d = await get(`/planillas/${meta.id}`);
    const st = { edit: new URLSearchParams(location.search).get('editar') === '1', valores: new Map(), motivos: new Map() };
    const recargar = () => persistente(cont, c, meta);
    let borrador = null; try { borrador = JSON.parse(localStorage.getItem(CLAVE(meta.id, 'edit')) || 'null'); } catch { borrador = null; }
    if (borrador && Object.keys(borrador).length) { st.edit = true; for (const [k, v] of Object.entries(borrador)) st.valores.set(Number(k), v); }
    const TIPO = { edicion: (x) => (x.despues > x.antes ? `sumó ${num(x.despues - x.antes)}` : `sacó ${num(x.antes - x.despues)}`), alta: () => 'agregó', baja: () => 'quitó', importacion: () => 'importó desde Excel', deshacer: () => 'deshizo el cambio de', correccion: () => 'corrigió', recepcion: (x) => (x.despues >= (x.antes || 0) ? `recibió ${num(x.despues - (x.antes || 0))} de` : `corrigió la recepción (${num(x.despues - x.antes)}) de`) };
    const propioDeHoy = d.cambios[0] && d.cambios[0].tipo === 'edicion' && d.cambios[0].por === S.user.name && d.cambios[0].fecha === d.hoy;

    function pintar() {
      encabezado({
        migas: `Inventario · ${c.name}`, tituloHtml: `${h(meta.nombre)}<span class="iv-tipo pers">Se mantiene</span>`,
        acciones: st.edit
          ? `<button type="button" class="btn secondary" id="plCancelar">Cancelar</button><button type="button" class="btn py-cta" id="plGuardar">${ic('check')}Guardar cambios</button>`
          : `<button type="button" class="btn secondary" id="plImp">${ic('upload')}Importar desde Excel</button><button type="button" class="btn secondary" id="plProd">${ic('list')}Asignar productos</button>${d.items.length ? `<button type="button" class="btn secondary" id="plMover">${ic('swap')}Mover productos</button><button type="button" class="btn secondary" id="plTr">${ic('swap')}Transferir</button>` : ''}${d.items.length ? `<button type="button" class="btn py-cta" id="plEditar">${ic('edit')}Editar</button>` : ''}`,
      });
      if (!d.items.length) {
        cont.innerHTML = tabs(c, meta.id) + PY.vacio({ icono: 'list', titulo: `${meta.nombre} todavía no tiene productos`, texto: 'Elegí qué productos se guardan acá. Lo que cargues se mantiene de un día para el otro.', accion: { id: 'add', texto: 'Asignar productos', icono: 'list' } });
        cont.querySelector('[data-accion="add"]').addEventListener('click', () => INV.asignar({ planilla: meta, alTerminar: recargar }));
      } else {
        cont.innerHTML = `${tabs(c, meta.id)}
          ${st.edit ? `<p class="iv-edit-note">${ic('edit')}<span>Modo edición: cambiá solo lo que se sacó o entró. Cada cambio queda registrado; podés anotar el motivo.</span></p>` : `<p class="note" style="margin:-4px 0 14px">${d.ultima_edicion ? `Última edición: ${cuando(d.ultima_edicion.created_at)}${d.ultima_edicion.por ? ` por ${h(d.ultima_edicion.por)}` : ''} · ` : ''}Lo guardado aparece igual mañana.</p>`}
          <div class="iv-pers"><div class="py-card py-tablewrap"><table class="py-table cards"><thead><tr><th>Producto</th><th>Categoría</th><th class="r">Cantidad</th>${st.edit ? '<th>Cambio</th>' : ''}</tr></thead><tbody>${d.items.map((i) => `
            <tr data-n="${buscable(i)}" data-pid="${i.producto_id}" data-base="${i.cantidad}"><td><b>${h(i.nombre)}</b>${i.codigo ? ` ${codigoHtml(i)}` : ''}</td><td class="inl" data-l="Categoría"><span class="iv-catchip ${cls(i.categoria)}">${h(i.categoria)}</span></td>
            <td class="r n" data-l="Cantidad">${st.edit ? `${cajasBtn(i)}<input class="iv-num" inputmode="decimal" autocomplete="off" value="${h(String(st.valores.has(i.producto_id) ? st.valores.get(i.producto_id) : num(i.cantidad)))}" aria-label="Cantidad de ${h(i.nombre)}" />` : `<span class="iv-total">${num(i.cantidad)}</span> <small style="color:var(--muted)">${h(i.unidad)}</small>`}</td>
            ${st.edit ? '<td data-cambio>—</td>' : ''}</tr>`).join('')}</tbody></table></div>
          <aside class="py-card iv-hist"><h2>Historial de cambios</h2>${d.cambios.length ? `<ol>${d.cambios.slice(0, 14).map((x) => (x.tipo === 'transferencia' ? liTransf(x) : `<li><span class="iv-ava" style="background:${multiselectColor(String(x.por || '?'))}">${h(String(x.por || '?').trim().charAt(0).toUpperCase())}</span><span><b>${h((x.por || 'Alguien').split(' ')[0])}</b> ${h((TIPO[x.tipo] || (() => x.tipo))(x))} ${h(x.producto || '')}<small>${h(cuando(x.created_at))}${(x.tipo === 'edicion' || x.tipo === 'importacion') && x.despues != null ? ` · ${x.antes != null ? num(x.antes) : 'nuevo'} → ${num(x.despues)}` : ''}${x.motivo && !/^(Producto agregado|Importación)/.test(x.motivo) ? ` · "${h(x.motivo)}"` : ''}</small></span></li>`)).join('')}</ol>` : '<p class="note">Todavía no hay cambios registrados.</p>'}
            ${!st.edit && propioDeHoy ? `<button type="button" class="btn secondary small" id="plDeshacer" style="margin-top:14px">${ic('swap')}Deshacer mi último cambio</button>` : ''}
            ${!st.edit ? `<button type="button" class="btn ghost small" id="plDesactivar" style="margin-top:8px">Desactivar esta planilla</button>` : ''}</aside></div>`;
      }
      const on = (sel, fn) => { const b = document.getElementById(sel); if (b) b.addEventListener('click', fn); };
      on('plImp', () => importar(meta, recargar));
      on('plProd', () => INV.asignar({ planilla: meta, alTerminar: recargar }));
      on('plMover', () => INV.mover({ planilla: meta, alTerminar: recargar }));
      on('plTr', () => INV.transferir({ desde: meta.id, alTerminar: recargar }));
      on('plEditar', () => { st.edit = true; pintar(); const p = cont.querySelector('.iv-num'); if (p) { p.focus(); p.select(); } });
      on('plCancelar', () => { try { localStorage.removeItem(CLAVE(meta.id, 'edit')); } catch { /* nada */ } st.edit = false; st.valores.clear(); st.motivos.clear(); pintar(); });
      on('plDeshacer', async () => { try { await post(`/planillas/${meta.id}/deshacer`); showToast('Se deshizo tu último cambio', 'success'); await recargar(); } catch (e) { showToast(e.message, 'error'); } });
      on('plDesactivar', async () => {
        if (!(await confirmDialog({ title: `¿Desactivar ${meta.nombre}?`, message: 'Deja de verse y de sumar en el stock. Sus datos se conservan y se puede volver a activar desde "Agregar gaveta o sector".', confirmText: 'Desactivar', danger: true }))) return;
        try { await patch(`/planillas/${meta.id}`, { activa: false }); await recargarMeta(); ir('inicio'); } catch (e) { showToast(e.message, 'error'); }
      });
      filtrar(cont, 'tbody tr');
      if (!st.edit || !d.items.length) return;
      teclado(cont, '.iv-num');
      const delta = (tr) => {
        const inp = tr.querySelector('.iv-num'); const base = Number(tr.dataset.base); const v = U.parseNumeroAR(inp.value); const celda = tr.querySelector('[data-cambio]'); const pid = Number(tr.dataset.pid);
        const cambio = v !== null && v >= 0 && Math.round((v - base) * 1000) / 1000;
        tr.classList.toggle('iv-cambio', !!cambio);
        if (!cambio) { celda.innerHTML = v === null || v < 0 ? '<span class="iv-delta menos">No es un número</span>' : '—'; return; }
        celda.innerHTML = `<span class="iv-delta ${cambio > 0 ? 'mas' : 'menos'}">${cambio > 0 ? '+' : '−'}${num(Math.abs(cambio))}</span><input class="iv-motivo" placeholder="Motivo (opcional)" value="${h(st.motivos.get(pid) || '')}" aria-label="Motivo del cambio" />`;
        celda.querySelector('.iv-motivo').addEventListener('input', (e) => st.motivos.set(pid, e.target.value));
      };
      cont.querySelectorAll('tbody tr').forEach(delta);
      cont.addEventListener('input', (e) => {
        if (!e.target.matches('.iv-num')) return;
        const tr = e.target.closest('tr'); st.valores.set(Number(tr.dataset.pid), e.target.value); delta(tr);
        const o = {}; cont.querySelectorAll('tr.iv-cambio').forEach((x) => { o[x.dataset.pid] = x.querySelector('.iv-num').value; });
        try { if (Object.keys(o).length) localStorage.setItem(CLAVE(meta.id, 'edit'), JSON.stringify(o)); else localStorage.removeItem(CLAVE(meta.id, 'edit')); } catch { /* sin espacio */ }
      });
      on('plGuardar', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const cambios = [...cont.querySelectorAll('tr.iv-cambio')].map((tr) => ({ producto_id: Number(tr.dataset.pid), cantidad: tr.querySelector('.iv-num').value, motivo: st.motivos.get(Number(tr.dataset.pid)) || '' }));
        if (cont.querySelector('[data-cambio] .iv-delta.menos') && [...cont.querySelectorAll('tbody tr')].some((tr) => U.parseNumeroAR(tr.querySelector('.iv-num').value) === null)) { showToast('Hay cantidades que no son números.', 'error'); return; }
        if (!cambios.length) { showToast('No cambiaste ninguna cantidad.', 'info'); return; }
        try {
          const r = await put(`/planillas/${meta.id}/items`, { cambios });
          try { localStorage.removeItem(CLAVE(meta.id, 'edit')); } catch { /* nada */ }
          okAnimado(`${r.cambios} ${r.cambios === 1 ? 'cambio guardado' : 'cambios guardados'}`);
          history.replaceState(null, '', `${location.pathname}?complejo=${c.id}&planilla=${meta.id}`);
          await recargar();
        } catch (e) { showToast(e.message, 'error', 8000); }
      }));
    }
    pintar();
    if (borrador && Object.keys(borrador).length) showToast('Recuperamos los cambios que habías empezado en este dispositivo.', 'info');
  }

  // ---------- arranque ----------
  async function iniciar() {
    const user = await requireSession();
    if (!user) return;
    if (!INV_ROLES.includes(user.role)) { window.location.href = roleHome(user.role); return; }
    S.user = user; PY.S.user = user;
    document.body.classList.add('ready');
    renderTopbar(user, '/inventario.html');
    const q = new URLSearchParams(location.search);
    S.vista = VISTAS.includes(q.get('vista')) ? q.get('vista') : (q.get('planilla') ? 'planilla' : 'inicio');
    document.getElementById('ivView').innerHTML = PY.esqueleto('grid', 6);
    try { await recargarMeta(); } catch (e) { document.getElementById('ivView').innerHTML = PY.errorHtml(e); return; }
    const pedido = q.get('complejo'); const guardado = pedido || await getPreferredComplejo(user.id);
    const ids = S.meta.complejos.map((c) => c.id);
    if (guardado === 'all' && S.meta.puede.global && S.vista === 'stock') S.sid = 'all';
    else S.sid = ids.includes(Number(guardado)) ? Number(guardado) : (ids[0] || null);
    if (pedido && String(S.sid) === pedido) savePreferredComplejo(user.id, S.sid);
    await render();
  }

  return { U, S, vistas, get, post, put, patch, del, complejo, hoy, num, fecha, cls, movil, cuando, spark, okAnimado, vibrar, encabezado, url, ir, render, recargarMeta, importar, iniciar, cajasBtn, liTransf, codigoHtml };
})();
