// ---------------------------------------------------------------------
// Módulo Inventario: vistas Stock general, Desperdicios, Vencimientos y
// Notas del equipo.
// ---------------------------------------------------------------------
(() => {
  const { U, S, num, fecha, cls } = INV;
  const { ic, h, chip } = PY;
  // Un color fijo por planilla (o por complejo) para la barra de reparto;
  // el nombre va siempre en el encabezado de la columna.
  const PALETA = ['#2a78d6', '#d18f00', '#8e6bd8', '#1a9a4b', '#d9534f', '#12909f', '#c2569b', '#6b7385', '#8a6d3b', '#3f51b5'];

  // =====================================================================
  // Stock general
  // =====================================================================
  INV.vistas.stock = async ({ cont }) => {
    const c = INV.complejo();
    const st = { q: '', cat: '', bajo: false, orden: 'nombre' };
    INV.encabezado({
      migas: `Inventario · ${c ? c.name : 'Todos los complejos'}`, titulo: 'Stock general', conTodos: true,
      acciones: `${c ? `<button type="button" class="btn py-cta" id="stTr">${ic('swap')}Transferir</button>` : ''}<a class="btn secondary" id="stExp" href="/api/reports/export?module=inv_stock${c ? `&sucursal_id=${c.id}` : ''}">${ic('upload')}Exportar a Excel</a>`,
    });
    const bt = document.getElementById('stTr'); if (bt) bt.addEventListener('click', () => INV.transferir({ alTerminar: INV.render }));
    cont.innerHTML = PY.esqueleto('lista', 8);
    const d = await INV.get(`/stock?sucursal_id=${S.sid}`);
    if (!d.filas.length) {
      cont.innerHTML = PY.vacio({ icono: 'list', titulo: c ? `Todavía no hay stock cargado en ${c.name}` : 'Todavía no hay stock cargado', texto: 'El stock es la suma de todas las planillas. Empezá cargando una gaveta o el conteo de Candy.', accion: c ? { id: 'ir', texto: 'Ir a las planillas', icono: 'list' } : null });
      const b = cont.querySelector('[data-accion="ir"]'); if (b) b.addEventListener('click', () => INV.ir('inicio'));
      return;
    }
    const cats = [...new Set(d.filas.map((f) => f.categoria))].sort((a, b) => a.localeCompare(b, 'es'));
    const hayBajo = d.filas.some((f) => f.bajo);
    cont.innerHTML = `
      <div class="iv-tabs" role="group" aria-label="Filtros"><button type="button" class="py-filter" data-cat="" aria-pressed="true">Todos</button>${cats.map((x) => `<button type="button" class="py-filter" data-cat="${h(x)}" aria-pressed="false">${h(x)}</button>`).join('')}${hayBajo ? '<button type="button" class="py-filter" data-bajo aria-pressed="false">Stock bajo</button>' : ''}
        <div class="py-search sm">${ic('search')}<input type="search" id="stQ" placeholder="Buscar producto" aria-label="Buscar producto" autocomplete="off" /></div></div>
      <div class="py-card py-tablewrap"><div class="table-scroll"><table class="py-table cards iv-stock"><thead><tr><th>Producto</th>${d.columnas.map((col, i) => `<th class="r"><span class="iv-leg" style="background:${PALETA[i % PALETA.length]}"></span>${h(col.nombre)}</th>`).join('')}<th class="r"><button type="button" class="iv-th-btn" id="stOrden" title="Ordenar por total">Total ${ic('swap', 'py-ic')}</button></th><th>Reparto</th></tr></thead><tbody id="stBody"></tbody></table></div></div>
      <p class="note" id="stPie" style="margin-top:8px"></p>
      <section class="iv-desp-hoy"><header><h2>Desperdicio de hoy · ${fecha(d.hoy)}</h2><span>Solo informativo: no se resta del stock</span></header>
        ${d.desperdicio_hoy.length ? `<div class="py-chips">${d.desperdicio_hoy.map((x) => `<span class="iv-pill"><b>${num(x.cantidad)}${x.unidad !== 'un.' ? ` ${h(x.unidad)}` : ''}</b> ${h(x.producto_texto)}</span>`).join('')}</div>` : '<p class="note" style="margin:0">Hoy no se cargó ningún desperdicio.</p>'}</section>`;
    const pintar = () => {
      let filas = d.filas.filter((f) => (!st.cat || f.categoria === st.cat) && (!st.bajo || f.bajo) && (!st.q || U.normBusqueda(f.nombre).includes(st.q)));
      if (st.orden === 'total') filas = [...filas].sort((a, b) => b.total - a.total);
      cont.querySelector('#stBody').innerHTML = filas.map((f) => `<tr><td><b>${h(f.nombre)}</b>${f.bajo ? ` ${chip('bad', `Stock bajo · mínimo ${num(f.minimo)}`)}` : ''}${f.spark.length > 1 ? ` ${INV.spark(f.spark, 'iv-mini', `Conteos de Candy de los últimos días: ${f.spark.map((s) => s.v).join(', ')}`)}` : ''}</td>
        ${d.columnas.map((col) => `<td class="r n" data-l="${h(col.nombre)}">${col.id in f.por ? num(f.por[col.id]) : '<span style="color:var(--muted)">—</span>'}</td>`).join('')}
        <td class="r n" data-l="Total"><span class="iv-total ${f.bajo ? 'iv-bajo' : ''}">${num(f.total)}</span> <small style="color:var(--muted)">${h(f.unidad)}</small></td>
        <td data-l="Reparto"><div class="iv-reparto" role="img" aria-label="${h(d.columnas.filter((col) => f.por[col.id]).map((col) => `${col.nombre} ${f.total ? Math.round((f.por[col.id] / f.total) * 100) : 0}%`).join(', ') || 'Sin stock')}">${f.total ? d.columnas.map((col, i) => (f.por[col.id] ? `<i style="width:${(f.por[col.id] / f.total) * 100}%;background:${PALETA[i % PALETA.length]}" title="${h(col.nombre)}: ${num(f.por[col.id])}"></i>` : '')).join('') : ''}</div></td></tr>`).join('')
        || `<tr><td colspan="${d.columnas.length + 3}"><div class="empty-state">Ningún producto coincide con el filtro.</div></td></tr>`;
      cont.querySelector('#stPie').textContent = `${filas.length} de ${d.filas.length} productos${d.todos ? ' · consolidado de todos los complejos' : ' · Candy toma el último conteo guardado'}`;
    };
    cont.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => { st.cat = b.dataset.cat; st.bajo = false; cont.querySelectorAll('.py-filter').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); pintar(); }));
    const bb = cont.querySelector('[data-bajo]'); if (bb) bb.addEventListener('click', () => { st.bajo = true; st.cat = ''; cont.querySelectorAll('.py-filter').forEach((x) => x.setAttribute('aria-pressed', String(x === bb))); pintar(); });
    cont.querySelector('#stQ').addEventListener('input', (e) => { st.q = U.normBusqueda(e.target.value); pintar(); });
    cont.querySelector('#stOrden').addEventListener('click', () => { st.orden = st.orden === 'total' ? 'nombre' : 'total'; pintar(); });
    pintar();
  };

  // =====================================================================
  // Desperdicios
  // =====================================================================
  function formDesperdicio(id) {
    return `<div class="field"><label for="${id}Prod">Producto</label><input id="${id}Prod" list="${id}Lista" autocomplete="off" placeholder="Combo chico, Coca 500 ml…" /><datalist id="${id}Lista"></datalist></div>
      <div class="py-grid3"><div class="field"><label for="${id}Cant">Cantidad</label><input id="${id}Cant" inputmode="decimal" autocomplete="off" placeholder="3" /></div>
      <div class="field"><label for="${id}Uni">Unidad</label><select id="${id}Uni">${S.meta.unidades.map((x) => `<option>${h(x)}</option>`).join('')}</select></div>
      <div class="field"><label for="${id}Cat">Categoría</label><select id="${id}Cat"><option value="">Según el producto</option>${S.meta.categorias.map((x) => `<option>${h(x)}</option>`).join('')}</select></div></div>
      <div class="field"><span class="label">Motivo</span><div class="iv-mot" role="radiogroup" aria-label="Motivo">${S.meta.motivos.map((m, i) => `<label><input type="radio" name="${id}Mot" value="${h(m)}" ${i === 0 ? 'checked' : ''} />${h(m)}</label>`).join('')}</div></div>
      <div class="field"><span class="label">Clasificación</span><div class="iv-mot"><label><input type="radio" name="${id}Cla" value="insumo" checked />Insumo</label><label><input type="radio" name="${id}Cla" value="insumo_contenido" />Insumo y contenido</label></div></div>
      <div class="field"><label for="${id}Nota">Nota (opcional)</label><input id="${id}Nota" placeholder="Ej: avant premiere" /></div>
      <label class="iv-checkrow"><input type="checkbox" id="${id}Fis" />Ya está en la planilla física</label>
      <p class="note" style="margin:0 0 10px">Fecha: hoy · lo carga ${h(S.user.name)} (automático). No se resta del stock.</p>
      <button type="button" class="btn py-cta block" id="${id}Ok" style="min-height:50px">${ic('plus')}Agregar desperdicio</button><p class="py-err" id="${id}Err" role="alert"></p>`;
  }
  async function conectarDesperdicio(root, id, c, alGuardar) {
    const prod = root.querySelector(`#${id}Prod`);
    try { const r = await INV.get('/productos'); root.querySelector(`#${id}Lista`).innerHTML = r.items.map((p) => `<option value="${h(p.nombre)}">`).join(''); } catch { /* sin autocompletar */ }
    const ok = root.querySelector(`#${id}Ok`);
    const guardar = () => PY.ocupado(ok, async () => {
      const err = root.querySelector(`#${id}Err`); err.textContent = '';
      try {
        await INV.post('/desperdicios', { sucursal_id: c.id, producto: prod.value, cantidad: root.querySelector(`#${id}Cant`).value, unidad: root.querySelector(`#${id}Uni`).value === 'un.' ? undefined : root.querySelector(`#${id}Uni`).value, categoria: root.querySelector(`#${id}Cat`).value, motivo: root.querySelector(`[name="${id}Mot"]:checked`).value, clasificacion: root.querySelector(`[name="${id}Cla"]:checked`).value, nota: root.querySelector(`#${id}Nota`).value, en_planilla_fisica: root.querySelector(`#${id}Fis`).checked });
        INV.vibrar(); showToast('Desperdicio cargado', 'success');
        prod.value = ''; root.querySelector(`#${id}Cant`).value = ''; root.querySelector(`#${id}Nota`).value = ''; prod.focus();
        alGuardar();
      } catch (e) { err.textContent = e.message; }
    }, 'Guardando…');
    ok.addEventListener('click', guardar);
    [prod, root.querySelector(`#${id}Cant`)].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (i === prod) root.querySelector(`#${id}Cant`).focus(); else guardar(); } }));
  }

  INV.vistas.desperdicios = async ({ cont }) => {
    const c = INV.complejo(); const hoy = INV.hoy();
    const st = { from: U.sumarDias(hoy, -6), to: hoy, categoria: '', usuario: '', en: '' };
    if (INV.movil()) document.getElementById('ivRoot').classList.add('iv-movil');
    INV.encabezado({ migas: `Inventario · ${c.name}`, titulo: 'Desperdicios' });
    document.getElementById('ivRoot').classList.add('py-has-fab');
    cont.innerHTML = `<div class="py-with-side"><div>
        <div class="py-rowbar"><label class="btn secondary" style="gap:6px">Desde <input type="date" id="dsFrom" value="${st.from}" max="${hoy}" style="border:0;background:none;font:inherit;min-height:0;padding:0" /></label><label class="btn secondary" style="gap:6px">Hasta <input type="date" id="dsTo" value="${st.to}" max="${hoy}" style="border:0;background:none;font:inherit;min-height:0;padding:0" /></label>
          <select id="dsCat" aria-label="Categoría"><option value="">Todas las categorías</option></select><select id="dsUsr" aria-label="Quién cargó"><option value="">Todos</option></select><select id="dsEn" aria-label="En planilla física"><option value="">En planilla: todos</option><option value="1">Ya pasados</option><option value="0">Falta pasar</option></select></div>
        <div id="dsLista">${PY.esqueleto('lista', 5)}</div></div>
      <aside class="py-card py-side"><h2>Cargar desperdicio</h2><p>Se guarda por día. No se resta del stock.</p>${formDesperdicio('dp')}</aside></div>
      <button type="button" class="py-fab" id="dsFab">${ic('plus')}Cargar desperdicio</button>`;
    async function cargar() {
      const d = await INV.get(`/desperdicios?sucursal_id=${c.id}&from=${st.from}&to=${st.to}&categoria=${encodeURIComponent(st.categoria)}&usuario=${st.usuario}&en_planilla=${st.en}`);
      const sel = (id, opts, valor, vacio) => { cont.querySelector(id).innerHTML = `<option value="">${vacio}</option>${opts.map(([v, l]) => `<option value="${h(String(v))}" ${String(v) === String(valor) ? 'selected' : ''}>${h(l)}</option>`).join('')}`; };
      sel('#dsCat', d.categorias.map((x) => [x, x]), st.categoria, 'Todas las categorías'); sel('#dsUsr', d.usuarios.map((u) => [u.id, u.name]), st.usuario, 'Todos');
      const el = cont.querySelector('#dsLista');
      if (!d.items.length) {
        el.innerHTML = PY.vacio({ icono: 'trash', titulo: 'No hay desperdicios en ese período', texto: 'Cuando algo se quema, se cae o vence, cargalo acá en segundos. Queda guardado por día.' });
        return;
      }
      const dias = new Map();
      for (const i of d.items) { if (!dias.has(i.fecha)) dias.set(i.fecha, []); dias.get(i.fecha).push(i); }
      const nombreDia = (f) => { const t = new Intl.DateTimeFormat('es-AR', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${f}T12:00:00Z`)); return `${t.charAt(0).toUpperCase()}${t.slice(1)} ${fecha(f)}`; };
      el.innerHTML = `<div class="py-chips" style="margin-bottom:12px">${chip('neutral plain', `${d.totales.registros} ${d.totales.registros === 1 ? 'registro' : 'registros'}`, false)}${Object.entries(d.totales.por_categoria).map(([k, v]) => `<span class="iv-catchip ${cls(k)}">${h(k)}: ${v}</span>`).join('')}${Object.entries(d.totales.por_motivo).map(([k, v]) => chip('neutral plain', `${k}: ${v}`, false)).join('')}</div>
        ${[...dias.entries()].map(([f, items]) => {
          const un = items.filter((i) => i.unidad === 'un.').reduce((t, i) => t + i.cantidad, 0);
          const otros = items.filter((i) => i.unidad !== 'un.').map((i) => `${num(i.cantidad)} ${i.unidad}`);
          return `<section class="py-card iv-dia"><header><b>${h(nombreDia(f))}</b><span>${items.length} ${items.length === 1 ? 'registro' : 'registros'} · ${[un ? `${num(un)} un.` : null, ...otros].filter(Boolean).join(' + ')}</span></header>${items.map((i) => `
            <div class="iv-drow"><span class="q">${num(i.cantidad)}${i.unidad !== 'un.' ? ` <small>${h(i.unidad)}</small>` : ''}</span><span class="p"><b>${h(i.producto_texto)}</b><small>${i.categoria ? `<span class="iv-catchip ${cls(i.categoria)}">${h(i.categoria)}</span> ` : ''}${i.clasificacion === 'insumo_contenido' ? 'Insumo y contenido' : 'Insumo'}</small></span>
            <span class="m">${chip('neutral plain', i.motivo, false)}${i.nota ? ` <small style="color:var(--muted)">${h(i.nota)}</small>` : ''}</span><span class="u" style="font-size:var(--fs-sm);color:var(--py-ink-2)">${h(i.por || '—')}${i.hora ? ` · ${h(i.hora)}` : ''}</span>
            <span class="e">${i.en_planilla_fisica ? chip('ok', 'Pasado', 'check') : `<button type="button" class="btn secondary small" data-pasar="${i.id}" style="min-height:34px">Falta pasar</button>`}</span>
            <span class="x">${i.puede_borrar ? `<button type="button" class="py-cont-x" data-borrar="${i.id}" aria-label="Borrar ${h(i.producto_texto)}">${ic('trash')}</button>` : ''}</span></div>`).join('')}</section>`;
        }).join('')}`;
      el.querySelectorAll('[data-pasar]').forEach((b) => b.addEventListener('click', async () => { try { await INV.patch(`/desperdicios/${b.dataset.pasar}`, { en_planilla_fisica: true }); showToast('Marcado como pasado a la planilla física', 'success'); cargar(); } catch (e) { showToast(e.message, 'error'); } }));
      el.querySelectorAll('[data-borrar]').forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: '¿Borrar este desperdicio?', message: 'Se quita del registro del día.', confirmText: 'Borrar', danger: true }))) return;
        try { await INV.del(`/desperdicios/${b.dataset.borrar}`); showToast('Desperdicio borrado', 'success'); cargar(); } catch (e) { showToast(e.message, 'error'); }
      }));
    }
    for (const [id, k] of [['#dsFrom', 'from'], ['#dsTo', 'to'], ['#dsCat', 'categoria'], ['#dsUsr', 'usuario'], ['#dsEn', 'en']]) cont.querySelector(id).addEventListener('change', (e) => { st[k] = e.target.value; cargar(); });
    await conectarDesperdicio(cont.querySelector('.py-side'), 'dp', c, cargar);
    // Celular: formulario a pantalla completa, con lo cargado hoy debajo.
    const abrirMovil = () => {
      const dlg = PY.dialogo({ titulo: 'Cargar desperdicio', sub: `${c.name} · hoy. No se resta del stock.`, cuerpo: `${formDesperdicio('dm')}<h3 class="iv-h2" style="margin-top:14px">Cargado hoy</h3><div class="iv-hoylist" id="dmHoy"></div>` });
      dlg.el.querySelector('[data-cerrar]').textContent = 'Listo';
      const hoyLista = async () => {
        const r = await INV.get(`/desperdicios?sucursal_id=${c.id}&from=${hoy}&to=${hoy}`);
        dlg.el.querySelector('#dmHoy').innerHTML = r.items.map((i) => `<div class="iv-hoyitem"><b>${num(i.cantidad)}</b><span><b>${h(i.producto_texto)}</b><small>${h(i.motivo)} · ${h((i.por || '').split(' ')[0])}${i.hora ? ` · ${h(i.hora)}` : ''}</small></span></div>`).join('') || '<p class="note">Todavía no se cargó nada hoy.</p>';
      };
      conectarDesperdicio(dlg.el, 'dm', c, () => { hoyLista(); cargar(); }); hoyLista();
    };
    cont.querySelector('#dsFab').addEventListener('click', abrirMovil);
    await cargar();
    if (new URLSearchParams(location.search).get('accion') === 'cargar' && INV.movil()) abrirMovil();
  };

  // =====================================================================
  // Vencimientos
  // =====================================================================
  INV.vistas.vencimientos = async ({ cont }) => {
    const c = INV.complejo();
    const st = { estado: '', cat: '' };
    INV.encabezado({ migas: `Inventario · ${c.name}`, titulo: 'Vencimientos', acciones: `<a class="btn secondary" id="vcPlantilla" href="/api/inventario/lotes/plantilla" download>${ic('list')}Descargar plantilla</a><button type="button" class="btn secondary" id="vcImp">${ic('upload')}Importar Excel</button><button type="button" class="btn py-cta" id="vcLote">${ic('plus')}Cargar lote</button>` });
    cont.innerHTML = `<div class="iv-venc-kpis">${Array.from({ length: 4 }, () => '<div class="py-skel" style="height:96px"></div>').join('')}</div>${PY.esqueleto('grid', 6)}`;
    let d;
    async function cargarLote(pre) {
      const prods = (await INV.get('/productos')).items;
      if (!prods.length) { showToast('Todavía no hay productos: se cargan con "Importar Excel", en Planillas.', 'info'); return; }
      const dlg = PY.dialogo({
        titulo: 'Cargar lote', sub: 'Un producto puede tener varios lotes con distinta fecha de vencimiento.',
        cuerpo: `<div class="field"><label for="vlProd">Producto</label><select id="vlProd">${prods.map((p) => `<option value="${p.id}" ${pre === p.id ? 'selected' : ''}>${h(p.nombre)}</option>`).join('')}</select></div>
          <div class="py-grid2"><div class="field"><label for="vlFecha">Vence el</label><input type="date" id="vlFecha" /></div><div class="field"><label for="vlCant">Cantidad</label><input id="vlCant" inputmode="decimal" placeholder="24" /></div></div>
          <div class="field"><label for="vlLote">Lote (opcional)</label><input id="vlLote" placeholder="L2291" autocomplete="off" /></div>
          <div class="field"><label for="vlPl">Dónde está (opcional)</label><select id="vlPl"><option value="">Sin indicar</option>${c.planillas.filter((p) => p.activa).map((p) => `<option value="${p.id}">${h(p.nombre)}</option>`).join('')}</select></div>
          <div class="field"><label for="vlNota">Nota (opcional)</label><input id="vlNota" /></div>`,
        acciones: '<button type="button" class="btn py-cta" data-ok>Guardar lote</button>',
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try { await INV.post('/lotes', { sucursal_id: c.id, producto_id: Number(dlg.el.querySelector('#vlProd').value), fecha_venc: dlg.el.querySelector('#vlFecha').value, cantidad: dlg.el.querySelector('#vlCant').value, planilla_id: dlg.el.querySelector('#vlPl').value || null, lote: dlg.el.querySelector('#vlLote').value, nota: dlg.el.querySelector('#vlNota').value }); dlg.cerrar(); showToast('Lote cargado', 'success'); cargar(); } catch (e) { dlg.error(e.message); }
      }));
    }
    function pintar() {
      const k = d.kpis;
      const visibles = d.lotes.filter((l) => (!st.estado || l.estado === st.estado || (st.estado === 'critico' && l.estado === 'vencido')) && (!st.cat || l.categoria === st.cat));
      const dv = d.dias;
      const prods = new Map();
      for (const l of visibles) { if (!prods.has(l.producto_id)) prods.set(l.producto_id, []); prods.get(l.producto_id).push(l); }
      const peso = { vencido: 0, critico: 1, atencion: 2, proximo: 3, ok: 4 };
      const orden = [...prods.values()].sort((a, b) => (peso[a[0].estado] - peso[b[0].estado]) || a[0].fecha_venc.localeCompare(b[0].fecha_venc));
      const cats = [...new Set(d.lotes.map((l) => l.categoria))].sort((a, b) => a.localeCompare(b, 'es'));
      cont.innerHTML = `<div class="iv-venc-kpis" role="group" aria-label="Filtrar por estado">
          <button type="button" class="iv-vk crit" data-e="critico" aria-pressed="${st.estado === 'critico'}"><span>${ic('alert')}Crítico · ${dv.critico} días o menos</span><b>${k.criticos + k.vencidos} ${k.criticos + k.vencidos === 1 ? 'lote' : 'lotes'}</b><em>${k.vencidos ? `${k.vencidos} ya ${k.vencidos === 1 ? 'venció' : 'vencieron'} · ` : ''}Vender con prioridad</em></button>
          <button type="button" class="iv-vk aten" data-e="atencion" aria-pressed="${st.estado === 'atencion'}"><span>${ic('triangle')}Atención · ${dv.critico + 1} a ${dv.atencion} días</span><b>${k.atencion} ${k.atencion === 1 ? 'lote' : 'lotes'}</b><em>Empezar a rotar</em></button>
          <button type="button" class="iv-vk prox" data-e="proximo" aria-pressed="${st.estado === 'proximo'}"><span>${ic('calendar')}Próximo · ${dv.atencion + 1} a ${dv.proximo} días</span><b>${k.proximos} ${k.proximos === 1 ? 'lote' : 'lotes'}</b><em>Planificar promos y pedidos</em></button>
          <button type="button" class="iv-vk ok" data-e="ok" aria-pressed="${st.estado === 'ok'}"><span>${ic('check')}Sin apuro · más de ${dv.proximo} días</span><b>${k.ok} ${k.ok === 1 ? 'lote' : 'lotes'}</b><em>${k.productos_ok} ${k.productos_ok === 1 ? 'producto' : 'productos'}</em></button></div>
        ${cats.length > 1 ? `<div class="py-filters"><button type="button" class="py-filter" data-cat="" aria-pressed="${!st.cat}">Todas</button>${cats.map((x) => `<button type="button" class="py-filter" data-cat="${h(x)}" aria-pressed="${st.cat === x}">${h(x)}</button>`).join('')}</div>` : ''}
        ${!d.lotes.length ? PY.vacio({ icono: 'calendar', titulo: `Todavía no hay lotes cargados en ${c.name}`, texto: `Cargá cada lote con su fecha de vencimiento, o importá todos juntos desde un Excel: la app avisa ${dv.proximo}, ${dv.atencion} y ${dv.critico} días antes.`, accion: { id: 'lote', texto: 'Cargar lote' } })
          : (orden.length ? `<div class="iv-lotes">${orden.map((ls) => `<section class="py-card iv-prod ${ls[0].estado}"><header><h2>${h(ls[0].producto)}</h2><span>${num(ls.reduce((t, l) => t + l.cantidad, 0))} ${h(ls[0].unidad)}</span></header>${ls.map((l) => `
            <div class="iv-lote ${l.estado}"><time datetime="${l.fecha_venc}">${U.fechaCorta(l.fecha_venc).replace(/^(\d+)\/(\d+)$/, '$1/$2')}/${l.fecha_venc.slice(0, 4)}</time><span>${num(l.cantidad)} ${h(l.unidad)}${l.lote ? ` · lote ${h(l.lote)}` : ''}${l.planilla ? ` · ${h(l.planilla)}` : ''}</span>${l.estado === 'vencido' ? chip('solid-bad', l.texto, 'alert') : l.estado === 'critico' ? chip('solid-bad', l.texto, 'alert') : l.estado === 'atencion' ? chip('warn', l.texto, 'triangle') : l.estado === 'proximo' ? chip('info', l.texto, 'calendar') : chip('ok', l.texto, 'check')}
              <div class="iv-lote-acc">${l.estado === 'vencido' ? `<button type="button" class="btn small py-red" data-desp="${l.id}">${ic('trash')}Pasar a desperdicio</button>` : ''}<button type="button" class="btn secondary small" data-agot="${l.id}">Ya no queda</button></div></div>`).join('')}</section>`).join('')}</div>`
            : PY.vacio({ icono: 'search', titulo: 'Ningún lote con ese filtro', texto: 'Probá con otro estado o categoría.' }))}
        ${d.pasados_a_desperdicio.length ? `<p class="note" style="margin-top:16px">Vencidos pasados a desperdicio: ${d.pasados_a_desperdicio.slice(0, 5).map((p) => `${h(p.producto)} (${num(p.cantidad)})`).join(', ')}${d.pasados_a_desperdicio.length > 5 ? '…' : ''}</p>` : ''}`;
      cont.querySelectorAll('[data-e]').forEach((b) => b.addEventListener('click', () => { st.estado = st.estado === b.dataset.e ? '' : b.dataset.e; pintar(); }));
      cont.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => { st.cat = b.dataset.cat; pintar(); }));
      const bl = cont.querySelector('[data-accion="lote"]'); if (bl) bl.addEventListener('click', () => cargarLote());
      cont.querySelectorAll('[data-desp]').forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: '¿Pasar este lote a desperdicio?', message: 'Se crea el registro en Desperdicios con motivo "Vencido" y el lote se cierra.', confirmText: 'Pasar a desperdicio', danger: true }))) return;
        try { await INV.post(`/lotes/${b.dataset.desp}/desperdicio`); showToast('Lote pasado a desperdicio', 'success'); cargar(); } catch (e) { showToast(e.message, 'error'); }
      }));
      cont.querySelectorAll('[data-agot]').forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: '¿Ya no queda nada de este lote?', message: 'Se cierra el lote (se vendió o se usó). No pasa a desperdicio.', confirmText: 'Cerrar lote' }))) return;
        try { await INV.patch(`/lotes/${b.dataset.agot}`, { agotado: true }); showToast('Lote cerrado', 'success'); cargar(); } catch (e) { showToast(e.message, 'error'); }
      }));
    }
    async function cargar() {
      d = await INV.get(`/lotes?sucursal_id=${c.id}`);
      const acc = document.getElementById('vcPlantilla');
      if (d.puede_configurar && acc && !document.getElementById('vcDias')) {
        acc.insertAdjacentHTML('beforebegin', `<button type="button" class="btn ghost" id="vcDias" title="Cambiar los días de cada nivel">${ic('gear')}Días de aviso</button>`);
        document.getElementById('vcDias').addEventListener('click', configurarDias);
      }
      pintar();
    }
    // Días de cada nivel, para todos los complejos.
    function configurarDias() {
      const dv = d.dias;
      const fila = (k, nombre, clase, ayuda) => `<div class="iv-dias-fila ${clase}"><label for="vd_${k}"><b>${nombre}</b><small>${ayuda}</small></label><div class="iv-dias-in"><input id="vd_${k}" type="number" inputmode="numeric" min="1" max="365" step="1" value="${dv[k]}" /><span>días</span></div></div>`;
      const dlg = PY.dialogo({
        titulo: 'Días de aviso de vencimientos', sub: 'Valen para todos los complejos. Cada nivel empieza cuando faltan esos días o menos.',
        cuerpo: `<div class="iv-dias">${fila('proximo', 'Próximo', 'prox', 'Se avisa una vez por lote al entrar')}${fila('atencion', 'Atención', 'aten', 'Empezar a rotar')}${fila('critico', 'Crítico', 'crit', 'Aviso diario hasta resolverlo')}</div>
          <p class="note" id="vdPrev" aria-live="polite" style="margin:10px 0 0"></p>`,
        acciones: '<button type="button" class="btn ghost" id="vdFab">Volver a 60 / 30 / 15</button><span class="spacer"></span><button type="button" class="btn py-cta" data-ok>Guardar</button>',
      });
      const $ = (s) => dlg.el.querySelector(s);
      const leer = () => ({ proximo: Number($('#vd_proximo').value), atencion: Number($('#vd_atencion').value), critico: Number($('#vd_critico').value) });
      const prev = () => { const v = leer(); const ok = v.critico > 0 && v.critico < v.atencion && v.atencion < v.proximo; $('#vdPrev').textContent = ok ? `Crítico: ${v.critico} días o menos · Atención: ${v.critico + 1} a ${v.atencion} · Próximo: ${v.atencion + 1} a ${v.proximo}.` : 'Tienen que ir de menor a mayor: Crítico < Atención < Próximo.'; };
      dlg.el.querySelectorAll('input').forEach((i) => i.addEventListener('input', prev)); prev();
      $('#vdFab').addEventListener('click', () => { $('#vd_proximo').value = 60; $('#vd_atencion').value = 30; $('#vd_critico').value = 15; prev(); });
      $('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try { await api('/api/inventario/config/vencimientos', { method: 'PUT', body: JSON.stringify(leer()) }); dlg.cerrar(); showToast('Días de aviso guardados', 'success'); await cargar(); } catch (e) { dlg.error(e.message); }
      }));
    }
    document.getElementById('vcLote').addEventListener('click', () => cargarLote());
    document.getElementById('vcImp').addEventListener('click', () => INV.importarVencimientos(cargar));
    const pedido = new URLSearchParams(location.search).get('estado'); if (pedido) st.estado = pedido;
    await cargar();
  };

  // =====================================================================
  // Notas del equipo
  // =====================================================================
  const COLORES = { azul: '#0066ff', violeta: '#8a2be2', verde: '#1a9a4b', ambar: '#dd7a0c', rojo: '#d43131', gris: '#8792ab' };
  INV.vistas.notas = async ({ cont }) => {
    const c = INV.complejo();
    const st = { carpeta: '', q: '' };
    INV.encabezado({ migas: `Inventario · ${c.name} · lo ven todos los autorizados`, titulo: 'Notas del equipo', acciones: `<button type="button" class="btn py-cta" id="ntNueva">${ic('plus')}Nueva nota</button>` });
    cont.innerHTML = PY.esqueleto('grid', 4);
    let d;
    function formNota(n) {
      let adjunto; // undefined = sin tocar
      const dlg = PY.dialogo({
        titulo: n ? 'Editar nota' : 'Nueva nota', sub: `La ven todos los que tienen acceso a Inventario en ${c.name}.`, ancho: true,
        cuerpo: `<div class="field"><label for="nfTit">Título</label><input id="nfTit" value="${n ? h(n.titulo) : ''}" placeholder="Quedan pocas tapas 32 oz en candy" /></div>
          <div class="field"><label for="nfTxt">Texto</label><textarea id="nfTxt" rows="5">${n && n.texto ? h(n.texto) : ''}</textarea></div>
          <div class="py-grid2"><div class="field"><label for="nfCarp">Carpeta</label><select id="nfCarp"><option value="">Sin carpeta</option>${d.carpetas.map((x) => `<option value="${x.id}" ${(n ? n.carpeta_id : Number(st.carpeta)) === x.id ? 'selected' : ''}>${h(x.nombre)}</option>`).join('')}</select></div>
          <div class="field"><span class="label">Color</span><div class="iv-colors" role="radiogroup" aria-label="Color">${Object.entries(COLORES).map(([k, v]) => `<label style="background:${v}" title="${k}"><input type="radio" name="nfColor" value="${k}" ${(n ? n.color : 'azul') === k ? 'checked' : ''} aria-label="${k}" /></label>`).join('')}</div></div></div>
          <label class="iv-checkrow"><input type="checkbox" id="nfFijar" ${n && n.fijada ? 'checked' : ''} />Fijar arriba</label>
          <div class="field"><span class="label">Foto adjunta (opcional)</span><div class="py-photo"><button type="button" class="btn secondary" id="nfFoto">${ic('camera')}${n && n.adjunto ? 'Cambiar foto' : 'Adjuntar foto'}</button><span id="nfPrev">${n && n.adjunto ? `${h(n.adjunto_nombre || 'Foto adjunta')} <button type="button" class="py-link" id="nfQuitar">Quitar</button>` : ''}</span></div></div>`,
        acciones: `<button type="button" class="btn py-cta" data-ok>${n ? 'Guardar cambios' : 'Guardar nota'}</button>`,
      });
      const quitar = () => { adjunto = null; dlg.el.querySelector('#nfPrev').innerHTML = ''; };
      const bq = dlg.el.querySelector('#nfQuitar'); if (bq) bq.addEventListener('click', quitar);
      dlg.el.querySelector('#nfFoto').addEventListener('click', async () => {
        const file = await PY.elegirArchivo('image/*'); if (!file) return;
        try { const r = await prepareImageForUpload(file, { maxSide: 1400, maxBytes: 700 * 1024 }); adjunto = { data: r.dataUrl, nombre: file.name }; dlg.el.querySelector('#nfPrev').innerHTML = `<img src="${r.dataUrl}" alt="Foto adjunta" /> <button type="button" class="py-link" id="nfQuitar2">Quitar</button>`; dlg.el.querySelector('#nfQuitar2').addEventListener('click', quitar); } catch (e) { dlg.error(e.message); }
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const body = { sucursal_id: c.id, titulo: dlg.el.querySelector('#nfTit').value, texto: dlg.el.querySelector('#nfTxt').value, carpeta_id: dlg.el.querySelector('#nfCarp').value || null, color: dlg.el.querySelector('[name="nfColor"]:checked').value, fijada: dlg.el.querySelector('#nfFijar').checked };
        if (adjunto !== undefined) { body.adjunto = adjunto ? adjunto.data : null; body.adjunto_nombre = adjunto ? adjunto.nombre : null; }
        try { if (n) await INV.patch(`/notas/${n.id}`, body); else await INV.post('/notas', body); dlg.cerrar(); showToast(n ? 'Nota guardada' : 'Nota publicada', 'success'); cargar(); } catch (e) { dlg.error(e.message); }
      }));
    }
    async function abrir(n) {
      const pn = PY.panel({ titulo: n.titulo, cuerpo: `<p style="font-size:var(--fs-sm);color:var(--muted);margin:0 0 12px">${h(n.autor || '—')} · ${h(INV.cuando(n.created_at))}${n.updated_at ? ' · editada' : ''}</p><p style="white-space:pre-line;font-size:var(--fs-lg);line-height:1.55;margin:0">${h(n.texto || '')}</p><div id="nvAdj" style="margin-top:14px"></div>${n.puede_editar ? `<div class="py-detail-foot" style="justify-content:space-between"><button type="button" class="btn danger secondary" id="nvBorrar">${ic('trash')}Borrar</button><button type="button" class="btn" id="nvEditar">${ic('edit')}Editar</button></div>` : ''}` });
      if (n.adjunto) { try { const r = await INV.get(`/notas/${n.id}/adjunto`); pn.el.querySelector('#nvAdj').innerHTML = `<img src="${r.adjunto}" alt="${h(r.nombre || 'Foto adjunta')}" style="max-width:100%;border-radius:12px;border:1px solid var(--border)" />`; } catch { /* sin adjunto */ } }
      const be = pn.el.querySelector('#nvEditar'); if (be) be.addEventListener('click', () => { pn.cerrar(); formNota(n); });
      const bb = pn.el.querySelector('#nvBorrar');
      if (bb) bb.addEventListener('click', async () => { if (!(await confirmDialog({ title: `¿Borrar "${n.titulo}"?`, message: 'No se puede deshacer.', confirmText: 'Borrar', danger: true }))) return; try { await INV.del(`/notas/${n.id}`); pn.cerrar(); showToast('Nota borrada', 'success'); cargar(); } catch (e) { showToast(e.message, 'error'); } });
    }
    async function cargar() {
      d = await INV.get(`/notas?sucursal_id=${c.id}&carpeta=${st.carpeta}&q=${encodeURIComponent(st.q)}`);
      const carpetaActual = d.carpetas.find((x) => String(x.id) === String(st.carpeta));
      if (!cont.querySelector('#ntQ')) {
        cont.innerHTML = `<div class="iv-notas"><div><nav class="iv-carp" id="ntCarp" aria-label="Carpetas"></nav></div><div><div class="py-search sm" style="margin-bottom:14px">${ic('search')}<input type="search" id="ntQ" placeholder="Buscar en notas" aria-label="Buscar en notas" autocomplete="off" /></div><div id="ntLista"></div></div></div>`;
        cont.querySelector('#ntQ').addEventListener('input', debounce((e) => { st.q = e.target.value.trim(); cargar(); }, 220));
      }
      cont.querySelector('#ntCarp').innerHTML = `<button type="button" data-c="" aria-current="${st.carpeta === ''}"><span>Todas</span><span>${d.total}</span></button><button type="button" data-c="fijadas" aria-current="${st.carpeta === 'fijadas'}"><span>Fijadas</span><span>${d.fijadas}</span></button>${d.carpetas.map((x) => `<button type="button" data-c="${x.id}" aria-current="${String(st.carpeta) === String(x.id)}"><span>${h(x.nombre)}</span><span>${x.cantidad}</span></button>`).join('')}
        <button type="button" id="ntNuevaCarp" style="color:var(--link)"><span>${ic('plus')} Nueva carpeta</span><span></span></button>${carpetaActual ? `<button type="button" id="ntRenombrar" style="color:var(--link)"><span>${ic('edit')} Renombrar "${h(carpetaActual.nombre)}"</span><span></span></button>` : ''}`;
      cont.querySelectorAll('#ntCarp [data-c]').forEach((b) => b.addEventListener('click', () => { st.carpeta = b.dataset.c; cargar(); }));
      const pedirNombre = async (titulo, valor) => promptDialog({ title: titulo, label: 'Nombre de la carpeta', value: valor || '' });
      cont.querySelector('#ntNuevaCarp').addEventListener('click', async () => { const nombre = await pedirNombre('Nueva carpeta'); if (!nombre) return; try { await INV.post('/carpetas', { sucursal_id: c.id, nombre }); showToast('Carpeta creada', 'success'); cargar(); } catch (e) { showToast(e.message, 'error'); } });
      const br = cont.querySelector('#ntRenombrar'); if (br) br.addEventListener('click', async () => { const nombre = await pedirNombre('Renombrar carpeta', carpetaActual.nombre); if (!nombre) return; try { await INV.patch(`/carpetas/${carpetaActual.id}`, { nombre }); showToast('Carpeta renombrada', 'success'); cargar(); } catch (e) { showToast(e.message, 'error'); } });
      const el = cont.querySelector('#ntLista');
      if (!d.notas.length) {
        el.innerHTML = d.total && (st.q || st.carpeta) ? PY.vacio({ icono: 'search', titulo: 'Ninguna nota coincide', texto: 'Probá con otra carpeta o con otra búsqueda.' })
          : PY.vacio({ icono: 'note', titulo: `Todavía no hay notas en ${c.name}`, texto: 'Dejá avisos para el equipo: faltantes, pedidos que llegaron, recuentos pendientes.', accion: { id: 'nueva', texto: 'Nueva nota' } });
        const b = el.querySelector('[data-accion="nueva"]'); if (b) b.addEventListener('click', () => formNota(null));
        return;
      }
      el.innerHTML = `<div class="iv-notegrid">${d.notas.map((n) => { const carp = d.carpetas.find((x) => x.id === n.carpeta_id); return `<button type="button" class="py-card iv-note ${n.color}" data-id="${n.id}"><div class="iv-note-top"><span class="iv-ava" style="background:${multiselectColor(String(n.autor || '?'))}">${h(String(n.autor || '?').charAt(0).toUpperCase())}</span><span><b>${h((n.autor || '—').split(' ')[0])}</b> · ${h(INV.cuando(n.created_at))}</span>${n.fijada ? chip('info', 'Fijada', 'check') : (carp ? chip('neutral plain', carp.nombre, false) : '')}</div><h3>${h(n.titulo)}</h3><p>${h(n.texto || '')}</p>${n.adjunto ? `<footer>${ic('camera')} ${h(n.adjunto_nombre || 'Foto adjunta')}</footer>` : ''}</button>`; }).join('')}</div>`;
      el.querySelectorAll('.iv-note').forEach((b) => b.addEventListener('click', () => abrir(d.notas.find((n) => n.id === Number(b.dataset.id)))));
    }
    document.getElementById('ntNueva').addEventListener('click', () => formNota(null));
    await cargar();
  };
})();
