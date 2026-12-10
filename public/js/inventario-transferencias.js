// ---------------------------------------------------------------------
// Módulo Inventario: Transferir entre planillas, Asignar productos a las
// planillas, Mover productos, vista Movimientos, Importar Excel (alta de
// productos, desde Planillas) e importación de Vencimientos desde Excel.
//
// Los permisos los aplica el servidor: acá solo se ocultan los botones que
// el rol no puede usar (S.meta.puede).
// ---------------------------------------------------------------------
(() => {
  const { U, S, num, cls } = INV;
  const { ic, h, chip } = PY;
  const FLECHA = '<svg class="py-ic tr-flecha-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg>';
  const coincide = (p, palabras) => { const t = U.normBusqueda(`${p.nombre} ${p.codigo || ''}`); return palabras.every((w) => t.includes(w)); };
  const plural = (n, uno, muchos) => `${num(n)} ${n === 1 ? uno : muchos}`;
  const lista = (nombres) => (nombres.length <= 1 ? nombres.join('') : `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`);

  // =====================================================================
  // Transferir
  // =====================================================================
  INV.transferir = async ({ desde = null, alTerminar } = {}) => {
    const c = INV.complejo();
    if (!c) { showToast('Elegí un complejo para transferir.', 'info'); return; }
    let d;
    try { d = await INV.get(`/transferencias/datos?sucursal_id=${c.id}`); } catch (e) { showToast(e.message, 'error', 8000); return; }
    if (d.planillas.length < 2) { showToast('Hacen falta al menos dos planillas activas para transferir.', 'info'); return; }
    const prods = new Map(d.productos.map((p) => [p.id, p]));
    const pl = (id) => d.planillas.find((p) => p.id === Number(id)) || null;
    const conStock = (p) => Object.values(p.stock).some((v) => v > 0);
    const st = { desde: pl(desde) ? Number(desde) : (d.planillas.find(conStock) || d.planillas[0]).id, hacia: null, items: new Map(), asignar: false };

    const dlg = PY.dialogo({
      titulo: 'Transferir entre planillas', sub: `${c.name}. Sale de una planilla y entra en otra, todo junto.`, ancho: true,
      cuerpo: `<div class="tr-ruta">
          <div class="field"><label for="trDesde">Desde</label><select id="trDesde">${d.planillas.map((p) => `<option value="${p.id}" ${p.id === st.desde ? 'selected' : ''}>${h(p.nombre)}</option>`).join('')}</select></div>
          <span class="tr-flecha" aria-hidden="true">${FLECHA}</span>
          <div class="field"><label for="trHacia">Hacia</label><select id="trHacia"></select></div>
        </div>
        <div class="py-search sm tr-buscar">${ic('search')}<input type="search" id="trQ" placeholder="Buscar por nombre o código" aria-label="Buscar producto por nombre o código" autocomplete="off" /></div>
        <div class="tr-res" id="trRes"></div>
        <h4 class="py-formsec tr-sec">Productos a transferir <span id="trCuenta"></span></h4>
        <div class="tr-items" id="trItems"></div>
        <div id="trAviso"></div>
        <div class="field" style="margin-top:12px"><label for="trNota">Nota (opcional)</label><input id="trNota" maxlength="200" placeholder="Reposición del turno tarde" autocomplete="off" /></div>`,
      acciones: `<button type="button" class="btn py-cta" data-ok disabled>${ic('swap')}Transferir</button>`,
    });
    const $ = (s) => dlg.el.querySelector(s);
    const ok = $('[data-ok]');
    const hay = (pid) => Number(pl(st.desde).stock[pid]) || 0;
    const enDestino = (pid) => (st.hacia ? Number(pl(st.hacia).stock[pid]) || 0 : 0);
    const faltaAsignar = () => (st.hacia ? [...st.items.keys()].filter((pid) => !(pid in pl(st.hacia).stock)) : []);
    // Estado de un renglón: null si todavía no escribió nada.
    function leer(pid) {
      const txt = String(st.items.get(pid) || '').trim();
      if (txt === '') return { vacio: true };
      const v = U.parseNumeroAR(txt);
      if (v === null || !Number.isInteger(v) || v <= 0) return { error: 'Tiene que ser un número entero mayor a cero.' };
      if (v > hay(pid)) return { error: `No alcanza: en ${pl(st.desde).nombre} hay ${num(hay(pid))}.` };
      return { v };
    }

    function pintarHacia() {
      const otras = d.planillas.filter((p) => p.id !== st.desde);
      if (!otras.some((p) => p.id === st.hacia)) st.hacia = otras.length === 1 ? otras[0].id : null;
      $('#trHacia').innerHTML = `<option value="">Elegí la planilla</option>${otras.map((p) => `<option value="${p.id}" ${p.id === st.hacia ? 'selected' : ''}>${h(p.nombre)}${p.tipo === 'diaria' ? ' (diaria)' : ''}</option>`).join('')}`;
    }
    function pintarResultados() {
      const q = $('#trQ').value; const palabras = U.palabrasBusqueda(q);
      const origen = pl(st.desde);
      const candidatos = d.productos.filter((p) => (origen.stock[p.id] || 0) > 0 && !st.items.has(p.id));
      const res = palabras.length ? candidatos.filter((p) => coincide(p, palabras)) : candidatos;
      const el = $('#trRes');
      if (!candidatos.length && !st.items.size) { el.innerHTML = `<p class="tr-nada">${ic('info')}<span>${h(origen.nombre)} no tiene productos con stock para transferir.</span></p>`; return; }
      if (!res.length) {
        const sinStock = palabras.length ? d.productos.find((p) => !st.items.has(p.id) && coincide(p, palabras)) : null;
        el.innerHTML = palabras.length ? `<p class="tr-nada">${ic('search')}<span>${sinStock ? `${h(sinStock.nombre)} no tiene stock en ${h(origen.nombre)}.` : `Ningún producto de ${h(origen.nombre)} coincide con "${h(q.trim())}".`}</span></p>` : '';
        return;
      }
      const max = palabras.length ? 8 : 5;
      el.innerHTML = `${palabras.length ? '' : `<p class="tr-sug">Con stock en ${h(origen.nombre)}</p>`}<div class="tr-ops">${res.slice(0, max).map((p) => `<button type="button" class="tr-op" data-add="${p.id}"><span><b>${h(p.nombre)}</b>${p.codigo ? `<span class="iv-cod">${h(p.codigo)}</span>` : ''}</span><em>Hay ${num(origen.stock[p.id])}</em>${ic('plus')}</button>`).join('')}</div>${res.length > max ? `<p class="tr-sug" style="margin-top:6px">y ${res.length - max} más: escribí el nombre o el código para encontrarlo.</p>` : ''}`;
    }
    function calc(fila) {
      const pid = Number(fila.dataset.pid); const p = prods.get(pid); const r = leer(pid); const out = fila.querySelector('.tr-calc'); const inp = fila.querySelector('.iv-num');
      inp.toggleAttribute('aria-invalid', !!r.error); if (r.error) inp.setAttribute('aria-invalid', 'true');
      fila.classList.toggle('lista', !!r.v);
      if (r.error) { out.className = 'tr-calc mal'; out.textContent = r.error; return; }
      const destino = st.hacia ? pl(st.hacia) : null;
      if (r.vacio) { out.className = 'tr-calc'; out.textContent = `Escribí cuánto pasa${p.caja ? ` (o cargalo por ${p.caja.u})` : ''}.`; return; }
      out.className = 'tr-calc bien';
      out.innerHTML = `Quedan <b>${num(hay(pid) - r.v)}</b>${destino ? ` · en ${h(destino.nombre)} pasan a <b>${num(enDestino(pid) + r.v)}</b>` : ' · elegí hacia dónde va'}`;
    }
    function estado() {
      const filas = [...st.items.keys()].map(leer);
      const validas = filas.filter((r) => r.v).length;
      const faltan = faltaAsignar();
      $('#trCuenta').textContent = st.items.size ? `· ${st.items.size}` : '';
      // Productos que todavía no están en la planilla de destino: se avisa y se ofrece asignarlos.
      const aviso = $('#trAviso');
      if (faltan.length) {
        const nombres = faltan.map((pid) => prods.get(pid).nombre);
        aviso.innerHTML = `<div class="py-warnbox tr-asignar">${ic('triangle')}<div><b>${h(lista(nombres))} todavía no ${faltan.length === 1 ? 'está' : 'están'} en ${h(pl(st.hacia).nombre)}.</b><label class="iv-checkrow" style="margin:6px 0 0"><input type="checkbox" id="trAsignar" ${st.asignar ? 'checked' : ''} />Asignar${faltan.length === 1 ? 'lo' : 'los'} a ${h(pl(st.hacia).nombre)} y transferir</label></div></div>`;
        aviso.querySelector('#trAsignar').addEventListener('change', (e) => { st.asignar = e.target.checked; estado(); });
      } else aviso.innerHTML = '';
      const listo = !!st.hacia && st.items.size > 0 && validas === st.items.size && (!faltan.length || st.asignar);
      ok.disabled = !listo;
      ok.innerHTML = `${ic('swap')}${st.items.size ? `Transferir ${plural(st.items.size, 'producto', 'productos')}` : 'Transferir'}`;
    }
    function pintarItems() {
      const el = $('#trItems');
      if (!st.items.size) { el.innerHTML = `<p class="tr-vacio">${ic('swap')}<span>Buscá un producto y tocalo para sumarlo. Podés pasar varios en la misma transferencia.</span></p>`; estado(); return; }
      el.innerHTML = [...st.items.entries()].map(([pid, txt]) => {
        const p = prods.get(pid);
        return `<div class="tr-item" data-pid="${pid}"><div class="tr-item-top"><div class="tr-item-nom"><b>${h(p.nombre)}</b>${p.codigo ? `<span class="iv-cod">${h(p.codigo)}</span>` : ''}<small>Hay ${num(hay(pid))} ${h(p.unidad)}</small></div>
          <span class="tr-cant">${INV.cajasBtn(p)}<input class="iv-num" inputmode="numeric" autocomplete="off" placeholder="0" value="${h(String(txt))}" aria-label="Cantidad de ${h(p.nombre)} a transferir" /></span>
          <button type="button" class="py-cont-x" data-quitar="${pid}" aria-label="Quitar ${h(p.nombre)} de la transferencia">${ic('x')}</button></div><p class="tr-calc" aria-live="polite"></p></div>`;
      }).join('');
      el.querySelectorAll('.tr-item').forEach(calc);
      estado();
    }

    $('#trRes').addEventListener('click', (e) => {
      const b = e.target.closest('[data-add]'); if (!b) return;
      st.items.set(Number(b.dataset.add), ''); $('#trQ').value = '';
      pintarItems(); pintarResultados();
      const nuevo = $(`.tr-item[data-pid="${b.dataset.add}"] .iv-num`); if (nuevo) nuevo.focus();
    });
    $('#trItems').addEventListener('input', (e) => {
      if (!e.target.matches('.iv-num')) return;
      const fila = e.target.closest('.tr-item'); st.items.set(Number(fila.dataset.pid), e.target.value); calc(fila); estado();
    });
    $('#trItems').addEventListener('click', (e) => {
      const b = e.target.closest('[data-quitar]'); if (!b) return;
      st.items.delete(Number(b.dataset.quitar)); pintarItems(); pintarResultados();
    });
    $('#trItems').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.iv-num')) { e.preventDefault(); $('#trQ').focus(); } });
    $('#trQ').addEventListener('input', pintarResultados);
    $('#trQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const b = $('#trRes [data-add]'); if (b) b.click(); } });
    $('#trDesde').addEventListener('change', (e) => {
      const habia = st.items.size;
      st.desde = Number(e.target.value); st.items.clear(); st.asignar = false;
      if (habia) showToast('Cambiaste la planilla de origen: volvé a elegir los productos.', 'info');
      pintarHacia(); pintarItems(); pintarResultados();
    });
    $('#trHacia').addEventListener('change', (e) => { st.hacia = e.target.value ? Number(e.target.value) : null; st.asignar = false; pintarItems(); });

    ok.addEventListener('click', () => PY.ocupado(ok, async () => {
      dlg.error('');
      const items = [...st.items.keys()].map((pid) => ({ producto_id: pid, cantidad: leer(pid).v }));
      try {
        await INV.post('/transferencias', { desde_planilla_id: st.desde, hacia_planilla_id: st.hacia, nota: $('#trNota').value, items, asignar: st.asignar ? faltaAsignar() : [] });
        const destino = pl(st.hacia).nombre;
        dlg.cerrar(); INV.okAnimado(`Transferido a ${destino}`);
        if (alTerminar) await alTerminar();
      } catch (e) {
        // Otro usuario cambió algo mientras tanto: se vuelve a leer el stock.
        if (e.status === 409) { try { d = await INV.get(`/transferencias/datos?sucursal_id=${c.id}`); pintarItems(); pintarResultados(); } catch { /* se muestra el error igual */ } }
        dlg.error(e.message);
      }
    }, 'Transfiriendo…').then(estado));

    pintarHacia(); pintarItems(); pintarResultados();
  };

  // =====================================================================
  // Asignar productos a las planillas
  // =====================================================================
  // Se tildan productos, se elige la planilla y se agregan. Lo asignado queda
  // fijo. A la derecha, lo que tiene la planilla elegida: orden de conteo
  // (arrastrable) y quitar. Cada cambio se guarda en el momento.
  INV.asignar = async ({ planilla = null, filtro = null, alTerminar } = {}) => {
    const c = INV.complejo();
    if (!c) { showToast('Elegí un complejo para asignar productos.', 'info'); return; }
    let d;
    const leer = async () => { d = await INV.get(`/asignacion?sucursal_id=${c.id}`); };
    try { await leer(); } catch (e) { showToast(e.message, 'error', 8000); return; }
    if (!d.planillas.length) { showToast('Este complejo todavía no tiene planillas activas.', 'info'); return; }
    const st = {
      pl: planilla && d.planillas.some((p) => p.id === planilla.id) ? planilla.id : d.planillas[0].id,
      filtro: filtro || (d.sin_asignar ? 'sin' : 'todos'), de: '', q: '', sel: new Set(), cambios: false,
    };
    const MAX = 250;
    const pl = (id = st.pl) => d.planillas.find((p) => p.id === Number(id));
    const prod = (id) => d.productos.find((p) => p.id === id);
    const nombrePl = (id) => (pl(id) || {}).nombre;
    const opcionesPl = () => d.planillas.map((p) => `<option value="${p.id}" ${p.id === st.pl ? 'selected' : ''}>${h(p.nombre)}${p.tipo === 'diaria' ? ' (diaria)' : ''} · ${p.productos.length}</option>`).join('');

    const dlg = PY.dialogo({
      titulo: 'Asignar productos', sub: `${c.name}. Tildá productos y agregalos a una planilla. Lo asignado queda fijo: la planilla los muestra todos los días.`, ancho: true,
      cuerpo: `<div class="as-barra"><div class="field"><label for="asPl">Planilla</label><select id="asPl">${opcionesPl()}</select></div><p>Elegí la planilla, tildá sus productos y tocá <b>Agregar</b>. Después elegí otra planilla y seguí con los que faltan. Un producto puede estar en más de una.</p></div>
        <div class="as-tabs" role="tablist"><button type="button" role="tab" data-tab="cat" aria-selected="true">Productos</button><button type="button" role="tab" data-tab="sel" aria-selected="false">En esta planilla <span id="asTabN"></span></button></div>
        <div class="as-cols" data-ver="cat">
          <section class="as-col as-cat" aria-label="Productos importados">
            <div class="py-search sm">${ic('search')}<input type="search" id="asQ" placeholder="Buscar por descripción o código" aria-label="Buscar producto por descripción o código" autocomplete="off" /></div>
            <div class="as-filtros" role="group" aria-label="Qué productos ver">
              <button type="button" class="py-filter" data-filtro="sin">Sin asignar <b id="asNSin"></b></button>
              <button type="button" class="py-filter" data-filtro="todos">Todos</button>
              <select id="asDe" aria-label="Ver los productos de una planilla"></select>
            </div>
            <div class="as-lista" id="asLista"></div>
            <div class="as-accion"><label class="as-solo"><input type="checkbox" id="asTodos" />Todos</label><span id="asNSel" aria-live="polite"></span><button type="button" class="btn py-cta" id="asAgregar" disabled></button></div>
          </section>
          <section class="as-col as-sel-col" aria-label="Productos de la planilla">
            <header><h4 id="asTit"></h4><span class="as-n" id="asN"></span></header>
            <p class="as-ayuda">Arrastrá ${ic('list')} para cambiar el orden de conteo.</p>
            <div class="as-orden" id="asOrden"></div>
          </section>
        </div>
        <div id="asAviso"></div>`,
      acciones: '<span class="as-pie" id="asPie"></span>',
    });
    dlg.el.querySelector('.modal').classList.add('as-modal');
    const cerrarBtn = dlg.el.querySelector('[data-cerrar]'); cerrarBtn.textContent = 'Listo'; cerrarBtn.classList.remove('secondary'); cerrarBtn.classList.add('py-cta');
    const $ = (s) => dlg.el.querySelector(s);
    // Al cerrar (con Listo, Escape o tocando afuera) se actualiza la pantalla de atrás.
    const alCerrar = new MutationObserver(async () => {
      if (document.body.contains(dlg.el)) return;
      alCerrar.disconnect();
      if (!st.cambios) return;
      try { await INV.recargarMeta(); if (alTerminar) await alTerminar(); } catch (e) { showToast(e.message, 'error'); }
    });
    alCerrar.observe(document.body, { childList: true });
    const guardado = (texto = 'Guardado') => { st.cambios = true; $('#asPie').innerHTML = `${ic('check')}<span>${h(texto)}</span>`; };

    const filtrados = () => {
      const palabras = U.palabrasBusqueda(st.q);
      return d.productos.filter((p) => (st.filtro === 'sin' ? !p.planillas.length : st.filtro === 'de' ? p.planillas.includes(Number(st.de)) : true) && (!palabras.length || coincide(p, palabras)));
    };
    const elegibles = () => filtrados().filter((p) => !p.planillas.includes(st.pl));
    function pintarAccion() {
      const n = st.sel.size;
      $('#asNSel').textContent = n ? plural(n, 'seleccionado', 'seleccionados') : 'Tildá los productos';
      const b = $('#asAgregar'); b.disabled = !n; b.innerHTML = `${ic('plus')}Agregar a ${h(nombrePl())}`;
      const el = elegibles(); const todos = $('#asTodos');
      todos.disabled = !el.length; todos.checked = !!el.length && el.every((p) => st.sel.has(p.id));
    }
    function pintarLista() {
      dlg.el.querySelectorAll('[data-filtro]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filtro === st.filtro)));
      $('#asNSin').textContent = d.sin_asignar ? num(d.sin_asignar) : '';
      $('#asDe').innerHTML = `<option value="">De una planilla…</option>${d.planillas.map((p) => `<option value="${p.id}" ${st.filtro === 'de' && String(p.id) === String(st.de) ? 'selected' : ''}>${h(p.nombre)} · ${p.productos.length}</option>`).join('')}`;
      $('#asDe').classList.toggle('on', st.filtro === 'de');
      const fs = filtrados(); const el = $('#asLista');
      if (!d.productos.length) el.innerHTML = `<div class="as-vacio">${ic('upload')}<b>Todavía no hay productos</b><span>Se cargan con "Importar Excel", en Planillas.</span></div>`;
      else if (!fs.length) {
        el.innerHTML = st.filtro === 'sin' && !st.q.trim()
          ? `<div class="as-vacio">${ic('check')}<b>No queda ninguno sin asignar</b><span>Todos los productos ya están en alguna planilla. Mirá "Todos" para sumarlos a otra.</span></div>`
          : `<div class="as-vacio">${ic('search')}<b>Ningún producto coincide</b><span>Probá con otra descripción, otro código u otro filtro.</span></div>`;
      } else {
        el.innerHTML = fs.slice(0, MAX).map((p) => {
          const ya = p.planillas.includes(st.pl);
          return `<label class="as-row ${st.sel.has(p.id) ? 'on' : ''} ${ya ? 'ya' : ''}"><input type="checkbox" data-id="${p.id}" ${st.sel.has(p.id) ? 'checked' : ''} ${ya ? 'disabled' : ''} /><span class="as-row-txt"><b>${h(p.nombre)}</b><small>${p.codigo ? `<span class="iv-cod">${h(p.codigo)}</span>` : '<span class="iv-cod sin">sin código</span>'}</small></span>${p.planillas.length ? `<span class="as-chips">${p.planillas.slice(0, 3).map((id) => `<span class="as-chip ${id === st.pl ? 'esta' : ''}">${h(nombrePl(id) || '')}</span>`).join('')}${p.planillas.length > 3 ? `<span class="as-chip">+${p.planillas.length - 3}</span>` : ''}</span>` : '<span class="as-chips"><span class="as-chip sin">Sin asignar</span></span>'}</label>`;
        }).join('') + (fs.length > MAX ? `<p class="as-mas">Se muestran ${MAX} de ${num(fs.length)}. Afiná la búsqueda para ver el resto.</p>` : '');
      }
      pintarAccion();
    }
    function pintarPlanilla() {
      const p = pl(); const n = p.productos.length;
      $('#asTit').textContent = `En ${p.nombre}`; $('#asN').textContent = plural(n, 'producto', 'productos'); $('#asTabN').textContent = `(${n})`;
      const el = $('#asOrden');
      if (!n) { el.innerHTML = `<div class="as-vacio">${ic('list')}<b>${h(p.nombre)} todavía no tiene productos</b><span>Tildalos en la lista y tocá "Agregar a ${h(p.nombre)}".</span></div>`; return; }
      el.innerHTML = p.productos.map((x, i) => {
        const pr = prod(x.id); if (!pr) return '';
        return `<div class="as-sel" data-id="${x.id}"><button type="button" class="as-mango" aria-label="Mover ${h(pr.nombre)} en el orden. Usá las flechas arriba y abajo." title="Arrastrar para ordenar">${ic('list')}</button><span class="as-pos">${i + 1}</span><span class="as-row-txt"><b>${h(pr.nombre)}</b><small>${pr.codigo ? `<span class="iv-cod">${h(pr.codigo)}</span>` : ''}${x.cantidad > 0 ? `<span class="as-stock">Hay ${num(x.cantidad)}</span>` : ''}</small></span><button type="button" class="py-cont-x" data-quitar="${x.id}" aria-label="Quitar ${h(pr.nombre)} de ${h(p.nombre)}">${ic('x')}</button></div>`;
      }).join('');
    }
    const pintar = () => { $('#asPl').innerHTML = opcionesPl(); pintarLista(); pintarPlanilla(); };

    // ---- lista de productos ----
    $('#asLista').addEventListener('change', (e) => {
      const cb = e.target.closest('[data-id]'); if (!cb) return;
      const id = Number(cb.dataset.id);
      if (cb.checked) st.sel.add(id); else st.sel.delete(id);
      cb.closest('.as-row').classList.toggle('on', cb.checked); pintarAccion();
    });
    $('#asQ').addEventListener('input', (e) => { st.q = e.target.value; pintarLista(); });
    dlg.el.querySelectorAll('[data-filtro]').forEach((b) => b.addEventListener('click', () => { st.filtro = b.dataset.filtro; st.de = ''; pintarLista(); }));
    $('#asDe').addEventListener('change', (e) => { st.de = e.target.value; st.filtro = st.de ? 'de' : 'todos'; pintarLista(); });
    $('#asTodos').addEventListener('change', (e) => { for (const p of elegibles()) { if (e.target.checked) st.sel.add(p.id); else st.sel.delete(p.id); } pintarLista(); });
    $('#asPl').addEventListener('change', (e) => {
      st.pl = Number(e.target.value); $('#asAviso').innerHTML = '';
      // Lo tildado que ya está en la planilla nueva no se vuelve a agregar.
      for (const id of [...st.sel]) if (prod(id) && prod(id).planillas.includes(st.pl)) st.sel.delete(id);
      pintarLista(); pintarPlanilla();
    });
    $('#asAgregar').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
      dlg.error('');
      const ids = [...st.sel]; const destino = nombrePl();
      try {
        const r = await INV.post(`/planillas/${st.pl}/asignacion/agregar`, { producto_ids: ids });
        st.sel.clear(); await leer(); pintar();
        guardado(`${plural(r.agregados, 'producto agregado', 'productos agregados')} a ${destino}`);
        INV.okAnimado(`${plural(r.agregados, 'producto', 'productos')} en ${destino}`);
      } catch (e) { dlg.error(e.message); }
    }, 'Agregando…').then(pintarAccion));
    dlg.el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      dlg.el.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
      $('.as-cols').dataset.ver = b.dataset.tab;
    }));

    // ---- "En esta planilla": orden y quitar ----
    // Guarda la lista completa en el orden dado. Si se quita algo con stock,
    // el servidor pide confirmación y acá se sugiere moverlo.
    async function guardarLista(ids, confirmar = false, quitado = null) {
      dlg.error('');
      try {
        await INV.put(`/planillas/${st.pl}/asignacion`, { producto_ids: ids, confirmar });
        $('#asAviso').innerHTML = '';
        await leer(); pintar(); guardado(quitado ? `${quitado} ya no está en ${nombrePl()}` : 'Orden guardado');
      } catch (e) {
        const con = e.data && e.data.con_stock;
        if (!con) { dlg.error(e.message); await leer().catch(() => {}); pintar(); return; }
        const x = con[0]; const origen = pl();
        $('#asAviso').innerHTML = `<div class="py-warnbox as-constock">${ic('triangle')}<div><b>${h(x.nombre)} todavía tiene ${num(x.cantidad)} en ${h(origen.nombre)}.</b>
          <p>Lo mejor es moverlo a otra planilla: se lleva su cantidad. Si lo quitás igual, esas unidades dejan de contarse acá (queda en el historial).</p>
          <div class="as-constock-acc"><button type="button" class="btn py-cta small" id="asMover">${ic('swap')}Mover a otra planilla</button><button type="button" class="btn secondary small" id="asVolver">Dejarlo en ${h(origen.nombre)}</button><button type="button" class="btn danger secondary small" id="asQuitar">Quitar igual</button></div></div></div>`;
        $('#asAviso').scrollIntoView({ block: 'nearest' });
        $('#asMover').addEventListener('click', () => { st.cambios = true; dlg.cerrar(); INV.mover({ planilla: origen, ids: [x.id], alTerminar }); });
        $('#asVolver').addEventListener('click', () => { $('#asAviso').innerHTML = ''; });
        $('#asQuitar').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, () => guardarLista(ids, true, quitado)));
      }
    }
    const orden = $('#asOrden');
    const idsEnPantalla = () => [...orden.querySelectorAll('.as-sel')].map((x) => Number(x.dataset.id));
    const tomarOrden = () => {
      const ids = idsEnPantalla();
      orden.querySelectorAll('.as-pos').forEach((x, i) => { x.textContent = i + 1; });
      if (ids.every((id, i) => id === pl().productos[i].id)) return;
      return guardarLista(ids);
    };
    let arrastrada = null;
    orden.addEventListener('pointerdown', (e) => {
      const m = e.target.closest('.as-mango'); if (!m) return;
      arrastrada = m.closest('.as-sel'); arrastrada.classList.add('arrastrando');
      try { m.setPointerCapture(e.pointerId); } catch { /* sin captura */ }
      e.preventDefault();
    });
    orden.addEventListener('pointermove', (e) => {
      if (!arrastrada) return;
      const sig = [...orden.querySelectorAll('.as-sel:not(.arrastrando)')].find((o) => { const r = o.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
      if (sig) { if (arrastrada.nextElementSibling !== sig) orden.insertBefore(arrastrada, sig); } else if (orden.lastElementChild !== arrastrada) orden.appendChild(arrastrada);
      const r = orden.getBoundingClientRect();
      if (e.clientY < r.top + 36) orden.scrollTop -= 14; else if (e.clientY > r.bottom - 36) orden.scrollTop += 14;
    });
    const soltar = () => { if (!arrastrada) return; arrastrada.classList.remove('arrastrando'); arrastrada = null; tomarOrden(); };
    orden.addEventListener('pointerup', soltar); orden.addEventListener('pointercancel', soltar);
    orden.addEventListener('keydown', async (e) => {
      const m = e.target.closest('.as-mango'); if (!m || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const fila = m.closest('.as-sel'); const id = fila.dataset.id;
      if (e.key === 'ArrowUp' && fila.previousElementSibling) orden.insertBefore(fila, fila.previousElementSibling);
      if (e.key === 'ArrowDown' && fila.nextElementSibling) orden.insertBefore(fila.nextElementSibling, fila);
      await tomarOrden();
      const otra = orden.querySelector(`.as-sel[data-id="${id}"] .as-mango`); if (otra) otra.focus();
    });
    orden.addEventListener('click', (e) => {
      const b = e.target.closest('[data-quitar]'); if (!b) return;
      const id = Number(b.dataset.quitar);
      guardarLista(pl().productos.map((x) => x.id).filter((x) => x !== id), false, prod(id).nombre);
    });
    pintar();
  };

  // =====================================================================
  // Mover productos (cambian de planilla)
  // =====================================================================
  // Distinto de Transferir: el producto deja de estar en la planilla de
  // origen y pasa a la de destino con toda su cantidad.
  INV.mover = async ({ planilla, ids = [], alTerminar } = {}) => {
    const c = INV.complejo();
    let d;
    try { d = await INV.get(`/asignacion?sucursal_id=${c.id}`); } catch (e) { showToast(e.message, 'error', 8000); return; }
    const origen = d.planillas.find((p) => p.id === planilla.id);
    const otras = d.planillas.filter((p) => p.id !== planilla.id);
    if (!origen || !otras.length) { showToast('Hace falta otra planilla activa para mover productos.', 'info'); return; }
    if (!origen.productos.length) { showToast(`${origen.nombre} no tiene productos para mover.`, 'info'); return; }
    const info = new Map(d.productos.map((p) => [p.id, p]));
    const st = { hacia: otras.length === 1 ? otras[0].id : null, q: '', sel: new Set(ids.filter((id) => origen.productos.some((x) => x.id === id))) };
    const dlg = PY.dialogo({
      titulo: `Mover productos de ${origen.nombre}`, sub: `${c.name}. Para cuando la mercadería cambia de lugar.`, ancho: true,
      cuerpo: `<p class="py-notice mv-ayuda" style="animation:none">${ic('info')}<span><b>Mover</b> cambia dónde vive el producto: sale de ${h(origen.nombre)} con toda su cantidad y pasa a la otra planilla. Para pasar solo una parte y que siga en las dos, usá <b>Transferir</b>.</span></p>
        <div class="tr-ruta"><div class="field"><label for="mvDesde">Desde</label><input id="mvDesde" value="${h(origen.nombre)}" readonly /></div><span class="tr-flecha" aria-hidden="true">${FLECHA}</span>
          <div class="field"><label for="mvHacia">Hacia</label><select id="mvHacia"><option value="">Elegí la planilla</option>${otras.map((p) => `<option value="${p.id}" ${p.id === st.hacia ? 'selected' : ''}>${h(p.nombre)}${p.tipo === 'diaria' ? ' (diaria)' : ''}</option>`).join('')}</select></div></div>
        <div class="py-search sm tr-buscar">${ic('search')}<input type="search" id="mvQ" placeholder="Buscar por descripción o código" aria-label="Buscar producto por descripción o código" autocomplete="off" /></div>
        <div class="as-lista mv-lista" id="mvLista"></div>
        <p class="mv-resumen" id="mvResumen" aria-live="polite"></p>`,
      acciones: `<button type="button" class="btn py-cta" data-ok disabled>${ic('swap')}Mover</button>`,
    });
    const $ = (s) => dlg.el.querySelector(s);
    const ok = $('[data-ok]');
    const destino = () => otras.find((p) => p.id === st.hacia) || null;
    function estado() {
      const n = st.sel.size; const dst = destino();
      const unidades = origen.productos.filter((x) => st.sel.has(x.id)).reduce((s, x) => s + Math.max(0, x.cantidad), 0);
      ok.disabled = !n || !dst;
      ok.innerHTML = `${ic('swap')}${n && dst ? `Mover ${plural(n, 'producto', 'productos')} a ${h(dst.nombre)}` : 'Mover'}`;
      $('#mvResumen').innerHTML = !n ? 'Tildá los productos que cambian de planilla.' : !dst ? `${plural(n, 'producto elegido', 'productos elegidos')}. Elegí hacia dónde van.`
        : `${n === 1 ? 'Deja' : 'Dejan'} de estar en <b>${h(origen.nombre)}</b> y ${n === 1 ? 'pasa' : 'pasan'} a <b>${h(dst.nombre)}</b>${unidades ? `, con ${num(unidades)} ${unidades === 1 ? 'unidad' : 'unidades'}` : ''}.`;
    }
    function pintar() {
      const palabras = U.palabrasBusqueda(st.q); const dst = destino();
      const enDestino = new Map((dst ? dst.productos : []).map((x) => [x.id, x.cantidad]));
      const filas = origen.productos.map((x) => ({ ...x, p: info.get(x.id) })).filter((x) => x.p && (!palabras.length || coincide(x.p, palabras)));
      $('#mvLista').innerHTML = filas.length ? filas.map((x) => `<label class="as-row ${st.sel.has(x.id) ? 'on' : ''}"><input type="checkbox" data-id="${x.id}" ${st.sel.has(x.id) ? 'checked' : ''} /><span class="as-row-txt"><b>${h(x.p.nombre)}</b><small>${x.p.codigo ? `<span class="iv-cod">${h(x.p.codigo)}</span>` : ''}<span class="${x.cantidad > 0 ? 'as-stock' : 'mv-cero'}">${x.cantidad > 0 ? `Hay ${num(x.cantidad)} ${h(x.p.unidad)}` : 'Sin cantidad'}</span></small></span>${enDestino.has(x.id) ? `<span class="as-chips"><span class="as-chip">Ya está en ${h(dst.nombre)}: se suman</span></span>` : ''}</label>`).join('')
        : `<div class="as-vacio">${ic('search')}<b>Ningún producto coincide</b><span>Probá con otra descripción u otro código.</span></div>`;
      estado();
    }
    $('#mvLista').addEventListener('change', (e) => {
      const cb = e.target.closest('[data-id]'); if (!cb) return;
      const id = Number(cb.dataset.id); if (cb.checked) st.sel.add(id); else st.sel.delete(id);
      cb.closest('.as-row').classList.toggle('on', cb.checked); estado();
    });
    $('#mvQ').addEventListener('input', (e) => { st.q = e.target.value; pintar(); });
    $('#mvHacia').addEventListener('change', (e) => { st.hacia = e.target.value ? Number(e.target.value) : null; pintar(); });
    ok.addEventListener('click', () => PY.ocupado(ok, async () => {
      dlg.error('');
      const dst = destino();
      try {
        const r = await INV.post(`/planillas/${origen.id}/mover`, { hacia_planilla_id: dst.id, producto_ids: [...st.sel] });
        dlg.cerrar(); INV.okAnimado(`${plural(r.movidos, 'producto movido', 'productos movidos')} a ${dst.nombre}`);
        await INV.recargarMeta(); if (alTerminar) await alTerminar();
      } catch (e) { dlg.error(e.message); }
    }, 'Moviendo…').then(estado));
    pintar();
  };

  // =====================================================================
  // Movimientos (transferencias del complejo)
  // =====================================================================
  INV.vistas.movimientos = async ({ cont }) => {
    const c = INV.complejo(); const hoy = INV.hoy();
    const q0 = new URLSearchParams(location.search);
    const st = { from: U.sumarDias(hoy, -29), to: hoy, planilla: q0.get('planilla_id') || '', producto: '', usuario: '' };
    INV.encabezado({
      migas: `Inventario · ${c.name}`, titulo: 'Movimientos',
      acciones: `<a class="btn secondary" id="mvExp" href="#">${ic('upload')}Exportar a Excel</a><button type="button" class="btn py-cta" id="mvNueva">${ic('swap')}Transferir</button>`,
    });
    const fechaInp = 'style="border:0;background:none;font:inherit;min-height:0;padding:0"';
    cont.innerHTML = `<div class="py-rowbar tr-filtros"><label class="btn secondary" style="gap:6px">Desde <input type="date" id="mvFrom" value="${st.from}" max="${hoy}" ${fechaInp} /></label><label class="btn secondary" style="gap:6px">Hasta <input type="date" id="mvTo" value="${st.to}" max="${hoy}" ${fechaInp} /></label>
        <select id="mvPl" aria-label="Planilla"><option value="">Todas las planillas</option>${c.planillas.map((p) => `<option value="${p.id}" ${String(p.id) === st.planilla ? 'selected' : ''}>${h(p.nombre)}</option>`).join('')}</select>
        <select id="mvProd" aria-label="Producto"><option value="">Todos los productos</option></select><select id="mvUsr" aria-label="Quién transfirió"><option value="">Todos los usuarios</option></select></div>
      <div id="mvLista">${PY.esqueleto('lista', 5)}</div>`;
    const el = cont.querySelector('#mvLista');
    async function cargar() {
      const qs = `sucursal_id=${c.id}&from=${st.from}&to=${st.to}&planilla_id=${st.planilla}&producto_id=${st.producto}&usuario=${st.usuario}`;
      document.getElementById('mvExp').href = `/api/reports/export?module=inv_transferencias&sucursal_id=${c.id}&from=${st.from}&to=${st.to}`;
      const d = await INV.get(`/transferencias?${qs}`);
      const sel = (id, opts, valor, vacio) => { cont.querySelector(id).innerHTML = `<option value="">${vacio}</option>${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(valor) ? 'selected' : ''}>${h(l)}</option>`).join('')}`; };
      sel('#mvProd', d.productos.map((p) => [p.id, p.nombre]), st.producto, 'Todos los productos'); sel('#mvUsr', d.usuarios.map((u) => [u.id, u.name]), st.usuario, 'Todos los usuarios');
      if (!d.items.length) {
        const filtrando = st.planilla || st.producto || st.usuario;
        el.innerHTML = PY.vacio({ icono: 'swap', titulo: filtrando ? 'Ninguna transferencia con esos filtros' : 'Todavía no hay transferencias en ese período', texto: filtrando ? 'Probá con otras fechas, otra planilla u otro producto.' : 'Cuando pases mercadería de una planilla a otra (por ejemplo del Depósito a Candy), queda registrada acá con quién y cuándo.', accion: filtrando ? null : { id: 'nueva', texto: 'Transferir', icono: 'swap' } });
        const b = el.querySelector('[data-accion="nueva"]'); if (b) b.addEventListener('click', () => INV.transferir({ alTerminar: cargar }));
        return;
      }
      const vigentes = d.items.filter((t) => !t.anulada && !t.es_anulacion);
      const unidades = vigentes.reduce((s, t) => s + t.items.reduce((x, i) => x + i.cantidad, 0), 0);
      el.innerHTML = `<div class="py-chips" style="margin-bottom:12px">${chip('neutral plain', plural(vigentes.length, 'transferencia vigente', 'transferencias vigentes'), false)}${chip('neutral plain', `${num(unidades)} unidades movidas`, false)}${d.items.length - vigentes.length ? chip('neutral', `${d.items.length - vigentes.length} anuladas o de anulación`, 'minus') : ''}</div>
        <div class="tr-movs">${d.items.map((t) => `<article class="py-card tr-mov ${t.anulada ? 'anulada' : ''} ${t.es_anulacion ? 'inversa' : ''}" data-id="${t.id}">
          <header><div class="tr-mov-ruta"><b>${h(t.desde.nombre)}</b>${FLECHA}<b>${h(t.hacia.nombre)}</b></div>
            <div class="tr-mov-meta"><span class="iv-ava" style="background:${multiselectColor(String(t.por || '?'))}">${h(String(t.por || '?').trim().charAt(0).toUpperCase())}</span><span>${h((t.por || 'Alguien').split(' ')[0])} · ${h(INV.fecha(t.fecha))}${t.hora ? ` ${h(t.hora)}` : ''}</span></div></header>
          <ul class="tr-mov-items">${t.items.map((i) => `<li><b>${num(i.cantidad)}</b><span>${h(i.nombre)}${i.codigo ? ` <span class="iv-cod">${h(i.codigo)}</span>` : ''}</span></li>`).join('')}</ul>
          ${t.nota ? `<p class="tr-mov-nota">${h(t.nota)}</p>` : ''}
          <footer>${t.anulada ? chip('neutral', `Anulada${t.anulada_por ? ` por ${t.anulada_por.split(' ')[0]}` : ''}`, 'x') : t.es_anulacion ? chip('warn', 'Movimiento de anulación', 'swap') : chip('ok', 'Vigente', 'check')}${t.puede_anular ? `<button type="button" class="btn secondary small" data-anular="${t.id}">Anular</button>` : ''}</footer></article>`).join('')}</div>`;
      el.querySelectorAll('[data-anular]').forEach((b) => b.addEventListener('click', async () => {
        const t = d.items.find((x) => x.id === Number(b.dataset.anular));
        if (!(await confirmDialog({ title: '¿Anular esta transferencia?', message: `Se genera el movimiento inverso: ${t.items.map((i) => `${num(i.cantidad)} ${i.nombre}`).join(', ')} ${t.items.length === 1 ? 'vuelve' : 'vuelven'} de ${t.hacia.nombre} a ${t.desde.nombre}. La transferencia original no se borra: queda marcada como anulada.`, confirmText: 'Anular transferencia', danger: true }))) return;
        try { await INV.post(`/transferencias/${t.id}/anular`); showToast('Transferencia anulada: se generó el movimiento inverso', 'success'); await cargar(); } catch (e) { showToast(e.message, 'error', 8000); }
      }));
    }
    for (const [id, k] of [['#mvFrom', 'from'], ['#mvTo', 'to'], ['#mvPl', 'planilla'], ['#mvProd', 'producto'], ['#mvUsr', 'usuario']]) cont.querySelector(id).addEventListener('change', async (e) => { st[k] = e.target.value; try { await cargar(); } catch (err) { showToast(err.message, 'error'); } });
    document.getElementById('mvNueva').addEventListener('click', () => INV.transferir({ alTerminar: cargar }));
    await cargar();
  };

  // =====================================================================
  // Importar Excel (Planillas): alta y actualización de productos
  // =====================================================================
  const leerExcel = (data, nombre) => INV.post('/importar/leer', { data, nombre });
  async function mapeoRecordado(sucursalId, tipo) { try { return (await INV.get(`/importar/mapeo?sucursal_id=${sucursalId}&tipo=${tipo}`)).mapeo || {}; } catch { return {}; } }

  // El Excel trae Código / Descripción / Conteo (con filas de título arriba).
  // Código nuevo: se crea el producto, sin planilla. Código que ya existe:
  // se actualiza la descripción. El Conteo se ignora, salvo que se elija
  // cargarlo como cantidad de una planilla.
  INV.importarExcel = async (alTerminar) => {
    const c = INV.complejo() || S.meta.complejos[0];
    const mapaRecordado = await mapeoRecordado(c.id, 'productos');
    const fijas = c.planillas.filter((p) => p.activa && p.tipo === 'persistente');
    const terminar = async () => { await INV.recargarMeta(); if (alTerminar) await alTerminar(); };
    Importador.abrir({
      titulo: 'Importar Excel',
      sub: `${c.name}. El Excel con Código, Descripción y Conteo. Crea los productos nuevos y actualiza la descripción de los que ya están. No toca el stock ni en qué planillas está cada uno.`,
      campos: [
        { id: 'codigo', label: 'Código', obligatorio: true, alias: ['cod', 'codigoarticulo', 'codigoproducto', 'sku', 'codigoexterno', 'plu'] },
        { id: 'descripcion', label: 'Descripción', obligatorio: true, alias: ['nombre', 'producto', 'articulo', 'descripcionarticulo', 'detalle', 'item'] },
        { id: 'conteo', label: 'Conteo', alias: ['cantidad', 'cant', 'stock', 'existencia', 'contado', 'unidades'] },
      ],
      mapaRecordado, leer: leerExcel,
      opciones: fijas.length ? {
        html: (x) => `<div class="im-conteo"><label class="iv-checkrow"><input type="checkbox" id="imUsar" ${x.planilla_id ? 'checked' : ''} />Usar Conteo como cantidad en la planilla</label>
          <div class="im-conteo-mas" id="imConteoMas" ${x.planilla_id ? '' : 'hidden'}><select id="imPl" aria-label="Planilla donde se carga el Conteo">${fijas.map((p) => `<option value="${p.id}" ${Number(x.planilla_id) === p.id ? 'selected' : ''}>${h(p.nombre)}</option>`).join('')}</select>
            <div class="iv-modo iv-mot"><label><input type="radio" name="imCModo" value="reemplazar" ${x.modo === 'sumar' ? '' : 'checked'} />Reemplazar cantidades</label><label><input type="radio" name="imCModo" value="sumar" ${x.modo === 'sumar' ? 'checked' : ''} />Sumar a las actuales</label></div></div>
          <p class="note" id="imConteoNota">Sin tildar, el Conteo se ignora: el Excel solo carga la lista de productos.</p></div>`,
        iniciar: (cuerpo) => {
          const cb = cuerpo.querySelector('#imUsar');
          const ver = () => { cuerpo.querySelector('#imConteoMas').hidden = !cb.checked; cuerpo.querySelector('#imConteoNota').textContent = cb.checked ? 'Los productos con Conteo se agregan a esa planilla con esa cantidad. Las planillas diarias se cuentan desde su pantalla.' : 'Sin tildar, el Conteo se ignora: el Excel solo carga la lista de productos.'; };
          cb.addEventListener('change', ver); ver();
        },
        leer: (cuerpo) => (cuerpo.querySelector('#imUsar').checked ? { planilla_id: Number(cuerpo.querySelector('#imPl').value), modo: (cuerpo.querySelector('[name="imCModo"]:checked') || {}).value || 'reemplazar' } : {}),
      } : null,
      enviar: (filas, modo, confirmar, mapeo, asociaciones, extra) => {
        if (extra.planilla_id && !mapeo.conteo) throw new Error('Para cargar cantidades, elegí qué columna es el Conteo.');
        return INV.post('/productos/importar', { sucursal_id: c.id, filas, confirmar, mapeo, planilla_id: extra.planilla_id || null, modo: extra.modo || 'reemplazar' });
      },
      etiquetas: { nueva: 'Nuevo', actualiza: 'Actualiza', igual: 'Sin cambios' },
      chips: (r) => `${chip('ok', `${num(r.nuevas)} nuevos`, 'plus')}${chip('info', `${num(r.actualizan)} actualizan`, 'swap')}${r.iguales ? chip('neutral plain', `${num(r.iguales)} sin cambios`, false) : ''}${r.con_cantidad ? chip('neutral', `${num(r.con_cantidad)} con cantidad`, 'list') : ''}${r.errores ? chip('bad', `${num(r.errores)} con error (no se importan)`) : ''}`,
      total: (r) => r.total,
      textoBoton: (r) => (r.total ? `Importar ${plural(r.total, 'producto', 'productos')}` : 'No hay productos para importar'),
      notaPrevia: (r) => (r.planilla ? `El código es la clave. Las cantidades se cargan en ${r.planilla.nombre}; el resto del stock no se toca.` : 'El código es la clave. No se toca el stock ni en qué planillas está cada producto; lo que no viene en el Excel queda como está.'),
      textoListo: (r) => `Se importaron ${plural(r.resumen.total, 'producto', 'productos')} (${num(r.resumen.nuevas)} ${r.resumen.nuevas === 1 ? 'nuevo' : 'nuevos'}).${r.resumen.errores ? ` ${plural(r.resumen.errores, 'fila con error no se importó', 'filas con error no se importaron')}.` : ''}${r.sin_asignar ? ' Ahora asignalos a sus planillas.' : ''}`,
      accionFinal: (r) => (r.sin_asignar ? { texto: `Asignar productos (${num(r.sin_asignar)} sin asignar)`, icono: 'list', fn: () => INV.asignar({ filtro: 'sin', alTerminar }) } : null),
      alTerminar: terminar,
    });
  };

  // =====================================================================
  // Vencimientos: importar lotes desde Excel
  // =====================================================================
  // El Excel trae el producto y, como mucho, el código. Solo hacen falta el
  // producto (o su código) y la fecha; la cantidad, si no viene, es 1.
  INV.importarVencimientos = async (alTerminar) => {
    const c = INV.complejo();
    let prods = [];
    try { prods = (await INV.get(`/asignacion?sucursal_id=${c.id}`)).productos; } catch (e) { showToast(e.message, 'error'); return; }
    if (!prods.length) { showToast('Todavía no hay productos: se cargan con "Importar Excel", en Planillas.', 'info'); return; }
    const mapaRecordado = await mapeoRecordado(c.id, 'vencimientos');
    Importador.abrir({
      titulo: 'Importar vencimientos', sub: `${c.name}. Un renglón por vencimiento: el producto (o su código) y la fecha. Si no hay cantidad, se carga 1.`,
      campos: [
        { id: 'producto', label: 'Producto', alias: ['nombre', 'descripcion', 'articulo', 'item', 'detalle'] },
        { id: 'codigo', label: 'Código', alias: ['cod', 'sku', 'codigoexterno', 'codigoarticulo', 'plu'] },
        { id: 'vencimiento', label: 'Fecha de vencimiento', obligatorio: true, alias: ['vencimiento', 'vence', 'venc', 'vto', 'fechavto', 'fechadevencimiento', 'caducidad', 'fecha'] },
        { id: 'cantidad', label: 'Cantidad', alias: ['cant', 'unidades', 'stock'] },
      ],
      mapaRecordado, leer: leerExcel,
      modos: [{ v: 'sumar', t: 'Sumar lotes nuevos' }, { v: 'reemplazar', t: 'Reemplazar los lotes cargados de estos productos' }],
      modoLabel: 'Si esos productos ya tienen lotes cargados',
      asociar: prods.map((p) => ({ id: p.id, etiqueta: `${p.nombre}${p.codigo ? ` · ${p.codigo}` : ''}` })),
      enviar: (filas, modo, confirmar, mapeo, asociaciones) => {
        if (!mapeo.codigo && !mapeo.producto) throw new Error('Elegí la columna del producto (o la del código).');
        return INV.post('/lotes/importar', { sucursal_id: c.id, filas, modo, asociaciones, confirmar, mapeo });
      },
      etiquetas: { nueva: 'OK', igual: 'Ya estaba', sin_producto: 'Sin reconocer', error: (f) => (/^Fecha inválida/.test(f.detalle || '') ? 'Fecha inválida' : 'Con error') },
      chips: (r) => `${chip('ok', `${num(r.nuevas)} OK`, 'check')}${r.sin_producto ? chip('warn', `${num(r.sin_producto)} sin reconocer`) : ''}${r.fechas_invalidas ? chip('bad', `${num(r.fechas_invalidas)} con fecha inválida`) : ''}${r.errores - (r.fechas_invalidas || 0) > 0 ? chip('bad', `${num(r.errores - (r.fechas_invalidas || 0))} con error`) : ''}${r.reemplazan ? chip('info', `Se ${r.reemplazan === 1 ? 'cierra 1 lote anterior' : `cierran ${num(r.reemplazan)} lotes anteriores`}`, 'swap') : ''}${r.vencidos ? chip('solid-bad', `${num(r.vencidos)} ya ${r.vencidos === 1 ? 'vencido' : 'vencidos'}`) : ''}${r.iguales ? chip('neutral', `${num(r.iguales)} ya ${r.iguales === 1 ? 'estaba' : 'estaban'} (no se duplican)`, 'minus') : ''}`,
      total: (r) => r.nuevas,
      textoBoton: (r) => (r.nuevas ? `Importar ${plural(r.nuevas, 'vencimiento', 'vencimientos')}` : 'No hay nada para importar'),
      notaPrevia: (r) => (r.resumen.sin_producto ? 'Las filas sin reconocer no se importan: elegí a qué producto corresponde cada una (queda recordado para la próxima), o dejalas afuera.' : 'Los que ya están vencidos se importan marcados en rojo, para que no se pierdan de vista.'),
      textoListo: (r) => `${plural(r.resumen.nuevas, 'vencimiento importado', 'vencimientos importados')}.${r.resumen.vencidos ? ` ${num(r.resumen.vencidos)} ya ${r.resumen.vencidos === 1 ? 'está vencido' : 'están vencidos'}.` : ''} Los colores y los avisos ya están actualizados.`,
      alTerminar: async () => { if (alTerminar) await alTerminar(); },
    });
  };
})();
