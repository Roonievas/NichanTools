// ---------------------------------------------------------------------
// Módulo Inventario: Transferir entre planillas, Productos de la planilla,
// vista Movimientos, vista Catálogo (se importa de un Excel) e importación de
// Vencimientos desde Excel.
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
  // Productos de esta planilla
  // =====================================================================
  INV.asignar = async (planilla, alTerminar) => {
    let d;
    try { d = await INV.get(`/planillas/${planilla.id}/asignacion`); } catch (e) { showToast(e.message, 'error', 8000); return; }
    const cat = new Map(d.catalogo.map((p) => [p.id, p]));
    const nombrePl = new Map(d.planillas.map((p) => [p.id, p.nombre]));
    const cant = new Map(d.asignados.map((a) => [a.id, a.cantidad]));
    const inicial = d.asignados.map((a) => a.id);
    const st = { sel: [...inicial], q: '', cat: '', solo: false };
    const categorias = [...new Set(d.catalogo.map((p) => p.categoria))].sort((a, b) => a.localeCompare(b, 'es'));
    const otras = d.planillas.filter((p) => p.id !== d.planilla.id);
    const MAX = 250;

    const dlg = PY.dialogo({
      titulo: `Productos de ${d.planilla.nombre}`, sub: 'Elegí del catálogo qué productos se ven en esta planilla y en qué orden se cuentan.', ancho: true,
      cuerpo: `<div class="as-tabs" role="tablist"><button type="button" role="tab" data-tab="cat" aria-selected="true">Catálogo</button><button type="button" role="tab" data-tab="sel" aria-selected="false">En la planilla <span id="asTabN"></span></button></div>
        <div class="as-cols" data-ver="cat">
          <section class="as-col as-cat" aria-label="Catálogo">
            <div class="py-search sm">${ic('search')}<input type="search" id="asQ" placeholder="Buscar por nombre o código" aria-label="Buscar en el catálogo por nombre o código" autocomplete="off" /></div>
            <div class="as-filtros"><select id="asCat" aria-label="Categoría"><option value="">Todas las categorías</option>${categorias.map((x) => `<option>${h(x)}</option>`).join('')}</select>
              <label class="as-solo"><input type="checkbox" id="asSolo" />Mostrar solo no asignados</label></div>
            <div class="as-acc"><button type="button" class="btn secondary small" id="asTodos"></button>
              ${otras.length ? `<select id="asCopiar" aria-label="Copiar productos de otra planilla"><option value="">Copiar productos de otra planilla…</option>${otras.map((p) => `<option value="${p.id}">${h(p.nombre)}</option>`).join('')}</select>` : ''}</div>
            <div class="as-lista" id="asLista"></div>
          </section>
          <section class="as-col as-sel-col" aria-label="Productos de la planilla">
            <header><h4>En ${h(d.planilla.nombre)}</h4><span class="as-n" id="asN"></span></header>
            <p class="as-ayuda">Arrastrá ${ic('list')} para cambiar el orden en que se cuentan.</p>
            <div class="as-orden" id="asOrden"></div>
          </section>
        </div>
        <div id="asAviso"></div>`,
      acciones: `<span class="as-pie" id="asPie"></span><button type="button" class="btn py-cta" data-ok>${ic('check')}Guardar</button>`,
    });
    dlg.el.querySelector('.modal').classList.add('as-modal');
    const $ = (s) => dlg.el.querySelector(s);
    const filtrados = () => {
      const palabras = U.palabrasBusqueda(st.q);
      return d.catalogo.filter((p) => (!st.cat || p.categoria === st.cat) && (!st.solo || !st.sel.includes(p.id)) && (!palabras.length || coincide(p, palabras)));
    };
    function pintarCatalogo() {
      const fs = filtrados(); const sel = new Set(st.sel);
      const sinAsignar = fs.filter((p) => !sel.has(p.id)).length;
      const bt = $('#asTodos'); bt.innerHTML = `${ic('plus')}Asignar todos los filtrados${sinAsignar ? ` (${num(sinAsignar)})` : ''}`; bt.disabled = !sinAsignar;
      const el = $('#asLista');
      if (!d.catalogo.length) { el.innerHTML = `<div class="as-vacio">${ic('list')}<b>El catálogo está vacío</b><span>Los productos entran con el Excel del catálogo, desde Inventario → Catálogo.</span></div>`; return; }
      if (!fs.length) { el.innerHTML = `<div class="as-vacio">${ic('search')}<b>Ningún producto coincide</b><span>Probá con otro nombre, otro código o quitá los filtros.</span></div>`; return; }
      el.innerHTML = fs.slice(0, MAX).map((p) => {
        const en = p.planillas.filter((id) => id !== d.planilla.id).map((id) => nombrePl.get(id)).filter(Boolean);
        return `<label class="as-row ${sel.has(p.id) ? 'on' : ''}"><input type="checkbox" data-id="${p.id}" ${sel.has(p.id) ? 'checked' : ''} /><span class="as-row-txt"><b>${h(p.nombre)}</b><small>${p.codigo ? `<span class="iv-cod">${h(p.codigo)}</span>` : '<span class="iv-cod sin">sin código</span>'}<span class="iv-catchip ${cls(p.categoria)}">${h(p.categoria)}</span></small></span>${en.length ? `<span class="as-chips">${en.slice(0, 3).map((n) => `<span class="as-chip">${h(n)}</span>`).join('')}${en.length > 3 ? `<span class="as-chip">+${en.length - 3}</span>` : ''}</span>` : ''}</label>`;
      }).join('') + (fs.length > MAX ? `<p class="as-mas">Se muestran ${MAX} de ${num(fs.length)}. Afiná la búsqueda para ver el resto.</p>` : '');
    }
    function pintarSeleccion() {
      const n = st.sel.length;
      $('#asN').textContent = plural(n, 'producto', 'productos'); $('#asTabN').textContent = `(${n})`;
      const cambios = n !== inicial.length || st.sel.some((id, i) => id !== inicial[i]);
      $('#asPie').innerHTML = `<b>${plural(n, 'producto', 'productos')}</b>${cambios ? ' · con cambios sin guardar' : ''}`;
      const el = $('#asOrden');
      if (!n) { el.innerHTML = `<div class="as-vacio">${ic('list')}<b>Todavía no hay productos</b><span>Tildá en el catálogo los que van en ${h(d.planilla.nombre)}.</span></div>`; return; }
      el.innerHTML = st.sel.map((id, i) => {
        const p = cat.get(id); if (!p) return '';
        const q = cant.get(id) || 0;
        return `<div class="as-sel" data-id="${id}"><button type="button" class="as-mango" aria-label="Mover ${h(p.nombre)}. Usá las flechas arriba y abajo." title="Arrastrar para ordenar">${ic('list')}</button><span class="as-pos">${i + 1}</span><span class="as-row-txt"><b>${h(p.nombre)}</b><small>${p.codigo ? `<span class="iv-cod">${h(p.codigo)}</span>` : ''}${q > 0 ? `<span class="as-stock">Hay ${num(q)}</span>` : ''}</small></span><button type="button" class="py-cont-x" data-quitar="${id}" aria-label="Quitar ${h(p.nombre)} de la planilla">${ic('x')}</button></div>`;
      }).join('');
    }
    const pintar = () => { pintarCatalogo(); pintarSeleccion(); $('#asAviso').innerHTML = ''; };

    $('#asLista').addEventListener('change', (e) => {
      const cb = e.target.closest('[data-id]'); if (!cb) return;
      const id = Number(cb.dataset.id);
      if (cb.checked) { if (!st.sel.includes(id)) st.sel.push(id); } else st.sel = st.sel.filter((x) => x !== id);
      cb.closest('.as-row').classList.toggle('on', cb.checked);
      if (st.solo) pintarCatalogo(); else { const bt = $('#asTodos'); const sel = new Set(st.sel); const s = filtrados().filter((p) => !sel.has(p.id)).length; bt.innerHTML = `${ic('plus')}Asignar todos los filtrados${s ? ` (${num(s)})` : ''}`; bt.disabled = !s; }
      pintarSeleccion(); $('#asAviso').innerHTML = '';
    });
    $('#asQ').addEventListener('input', (e) => { st.q = e.target.value; pintarCatalogo(); });
    $('#asCat').addEventListener('change', (e) => { st.cat = e.target.value; pintarCatalogo(); });
    $('#asSolo').addEventListener('change', (e) => { st.solo = e.target.checked; pintarCatalogo(); });
    $('#asTodos').addEventListener('click', () => {
      const sel = new Set(st.sel); const nuevos = filtrados().filter((p) => !sel.has(p.id)).map((p) => p.id);
      st.sel.push(...nuevos); pintar(); showToast(`${plural(nuevos.length, 'producto sumado', 'productos sumados')}. Falta guardar.`, 'info');
    });
    const copiar = $('#asCopiar');
    if (copiar) copiar.addEventListener('change', () => {
      const id = Number(copiar.value); if (!id) return;
      const sel = new Set(st.sel); const nuevos = d.catalogo.filter((p) => p.planillas.includes(id) && !sel.has(p.id)).map((p) => p.id);
      st.sel.push(...nuevos); copiar.value = ''; pintar();
      showToast(nuevos.length ? `${plural(nuevos.length, 'producto sumado', 'productos sumados')} desde ${nombrePl.get(id)}. Falta guardar.` : `${nombrePl.get(id)} no tiene productos que falten acá.`, 'info');
    });
    dlg.el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      dlg.el.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
      $('.as-cols').dataset.ver = b.dataset.tab;
    }));

    // Orden: arrastrar con mouse o dedo (el mango captura el puntero), o
    // flechas arriba/abajo con el teclado.
    const orden = $('#asOrden');
    const tomarOrden = () => { st.sel = [...orden.querySelectorAll('.as-sel')].map((x) => Number(x.dataset.id)); orden.querySelectorAll('.as-pos').forEach((x, i) => { x.textContent = i + 1; }); pintarSeleccionPie(); };
    function pintarSeleccionPie() { const n = st.sel.length; const cambios = n !== inicial.length || st.sel.some((id, i) => id !== inicial[i]); $('#asPie').innerHTML = `<b>${plural(n, 'producto', 'productos')}</b>${cambios ? ' · con cambios sin guardar' : ''}`; }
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
    orden.addEventListener('keydown', (e) => {
      const m = e.target.closest('.as-mango'); if (!m || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const fila = m.closest('.as-sel');
      if (e.key === 'ArrowUp' && fila.previousElementSibling) orden.insertBefore(fila, fila.previousElementSibling);
      if (e.key === 'ArrowDown' && fila.nextElementSibling) orden.insertBefore(fila.nextElementSibling, fila);
      tomarOrden(); m.focus();
    });
    orden.addEventListener('click', (e) => {
      const b = e.target.closest('[data-quitar]'); if (!b) return;
      const id = Number(b.dataset.quitar); st.sel = st.sel.filter((x) => x !== id); pintar();
    });

    const ok = $('[data-ok]');
    async function guardar(confirmar) {
      dlg.error('');
      try {
        const r = await INV.put(`/planillas/${planilla.id}/asignacion`, { producto_ids: st.sel, confirmar });
        dlg.cerrar();
        INV.okAnimado(`${plural(r.total, 'producto', 'productos')} en ${d.planilla.nombre}`);
        await INV.recargarMeta(); if (alTerminar) await alTerminar();
      } catch (e) {
        const con = e.data && e.data.con_stock;
        if (!con) { dlg.error(e.message); return; }
        // Quitar algo que todavía tiene stock: se confirma y se sugiere transferirlo antes.
        $('#asAviso').innerHTML = `<div class="py-warnbox as-constock">${ic('triangle')}<div><b>${con.length === 1 ? `${h(con[0].nombre)} todavía tiene ${num(con[0].cantidad)} en ${h(d.planilla.nombre)}.` : `${con.length} productos todavía tienen stock en ${h(d.planilla.nombre)}:`}</b>
          ${con.length > 1 ? `<ul>${con.slice(0, 8).map((x) => `<li>${h(x.nombre)}: ${num(x.cantidad)}</li>`).join('')}${con.length > 8 ? `<li>y ${con.length - 8} más</li>` : ''}</ul>` : ''}
          <p>Lo mejor es transferirlo antes a otra planilla. Si lo quitás igual, esas unidades dejan de contarse acá (queda en el historial).</p>
          <div class="as-constock-acc"><button type="button" class="btn py-cta small" id="asTransferir">${ic('swap')}Transferir antes</button><button type="button" class="btn secondary small" id="asVolver">Dejarlo en la planilla</button><button type="button" class="btn danger secondary small" id="asQuitar">Quitar igual</button></div></div></div>`;
        $('#asAviso').scrollIntoView({ block: 'nearest' });
        $('#asTransferir').addEventListener('click', () => { dlg.cerrar(); INV.transferir({ desde: planilla.id, alTerminar }); });
        $('#asVolver').addEventListener('click', () => { for (const x of con) if (!st.sel.includes(x.id)) st.sel.push(x.id); pintar(); });
        $('#asQuitar').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, () => guardar(true)));
      }
    }
    ok.addEventListener('click', () => PY.ocupado(ok, () => guardar(false)));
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
  // Catálogo (se importa de un Excel)
  // =====================================================================
  const leerExcel = async (data, nombre) => (await INV.post('/importar/leer', { data, nombre })).filas;
  async function mapeoRecordado(sucursalId, tipo) { try { return (await INV.get(`/importar/mapeo?sucursal_id=${sucursalId}&tipo=${tipo}`)).mapeo || {}; } catch { return {}; } }

  INV.importarCatalogo = async (alTerminar) => {
    const c = INV.complejo() || S.meta.complejos[0];
    const mapaRecordado = await mapeoRecordado(c.id, 'catalogo');
    Importador.abrir({
      titulo: 'Importar catálogo (Excel)',
      sub: 'El Excel con el catálogo de productos. Crea los nuevos, actualiza nombre y categoría de los que ya están y deja inactivos los que ya no vienen. No toca el stock ni las planillas.',
      campos: [
        { id: 'codigo', label: 'Código', obligatorio: true, alias: ['cod', 'codigovendabem', 'codigoarticulo', 'sku', 'codigoexterno', 'id'] },
        { id: 'producto', label: 'Descripción', obligatorio: true, alias: ['nombre', 'producto', 'articulo', 'descripcionarticulo', 'detalle', 'item'] },
        { id: 'categoria', label: 'Rubro o categoría', alias: ['rubro', 'categoria', 'familia', 'grupo', 'linea'] },
        { id: 'unidad', label: 'Unidad', alias: ['unidadmedida', 'um', 'medida'] },
        { id: 'unidad_compra', label: 'Se pide por', alias: ['unidadcompra', 'presentacion', 'bulto'] },
        { id: 'factor_compra', label: 'Unidades por caja', alias: ['unidadesporcaja', 'uxb', 'porcaja', 'factor'] },
      ],
      mapaRecordado, leer: leerExcel,
      enviar: (filas, modo, confirmar, mapeo) => INV.post('/catalogo/importar', { sucursal_id: c.id, filas, confirmar, mapeo }),
      etiquetas: { nueva: 'Nuevo', actualiza: 'Actualiza', igual: 'Sin cambios', inactiva: 'Queda inactivo' },
      chips: (r) => `${chip('ok', `${num(r.nuevas)} nuevos`, 'plus')}${chip('info', `${num(r.actualizan)} actualizan`, 'swap')}${chip('neutral', `${num(r.inactivas)} quedan inactivos`, 'minus')}${r.iguales ? chip('neutral plain', `${num(r.iguales)} sin cambios`, false) : ''}${r.errores ? chip('bad', `${num(r.errores)} con error (no se importan)`) : ''}`,
      total: (r) => r.nuevas + r.actualizan + r.inactivas,
      textoBoton: (r) => { const n = r.nuevas + r.actualizan + r.inactivas; return n ? `Aplicar ${plural(n, 'cambio', 'cambios')}` : 'No hay cambios para aplicar'; },
      notaPrevia: () => 'El código es la clave: nunca se cambia el stock ni en qué planillas está cada producto.',
      textoListo: (r) => `${num(r.resumen.nuevas)} nuevos, ${num(r.resumen.actualizan)} actualizados y ${num(r.resumen.inactivas)} inactivos.${r.resumen.errores ? ` ${num(r.resumen.errores)} filas con error no se importaron.` : ''}`,
      alTerminar: async () => { await INV.recargarMeta(); if (alTerminar) await alTerminar(); },
    });
  };

  // Vincular un producto cargado a mano (sin código) con uno del catálogo.
  function vincular(p, conCodigo, alTerminar) {
    const sug = p.sugerencias || [];
    const dlg = PY.dialogo({
      titulo: `Vincular "${p.nombre}"`, sub: 'Es un producto cargado antes del catálogo: todavía no tiene código.',
      cuerpo: `<p class="py-notice" style="animation:none">${ic('info')}<span><b>${h(p.nombre)}</b> conserva su stock, sus planillas y su historial, y pasa a tener el código, el nombre y la categoría del producto del Excel que elijas.</span></p>
        ${sug.length ? `<span class="label">Se parece a</span><div class="vn-ops" id="vnSug">${sug.map((x) => `<label class="py-check vn-op"><input type="radio" name="vnDest" value="${x.id}" /><span><b>${h(x.nombre)}</b><span class="iv-cod">${h(x.codigo)}</span></span></label>`).join('')}</div>` : `<p class="note" style="margin:0 0 8px">No encontramos productos del Excel con un nombre parecido. Buscalo abajo.</p>`}
        <div class="field" style="margin-top:12px"><label for="vnQ">${sug.length ? 'O buscá otro' : 'Buscar'} por nombre o código</label><input id="vnQ" type="search" autocomplete="off" placeholder="Balde pochoclo, 100234…" /></div>
        <div class="vn-ops" id="vnRes"></div>`,
      acciones: `<button type="button" class="btn py-cta" data-ok disabled>${ic('check')}Vincular</button>`,
    });
    const ok = dlg.el.querySelector('[data-ok]');
    dlg.el.addEventListener('change', (e) => { if (e.target.name === 'vnDest') ok.disabled = false; });
    dlg.el.querySelector('#vnQ').addEventListener('input', (e) => {
      const palabras = U.palabrasBusqueda(e.target.value);
      const res = palabras.length ? conCodigo.filter((x) => coincide(x, palabras) && !sug.some((s) => s.id === x.id)).slice(0, 8) : [];
      dlg.el.querySelector('#vnRes').innerHTML = res.map((x) => `<label class="py-check vn-op"><input type="radio" name="vnDest" value="${x.id}" /><span><b>${h(x.nombre)}</b><span class="iv-cod">${h(x.codigo)}</span></span></label>`).join('') || (palabras.length ? '<p class="note" style="margin:0">Ningún producto del Excel coincide.</p>' : '');
      ok.disabled = !dlg.el.querySelector('[name="vnDest"]:checked');
    });
    ok.addEventListener('click', () => PY.ocupado(ok, async () => {
      const elegido = dlg.el.querySelector('[name="vnDest"]:checked'); if (!elegido) return;
      try { await INV.post(`/catalogo/${p.id}/vincular`, { destino_id: Number(elegido.value) }); dlg.cerrar(); showToast(`${p.nombre} quedó vinculado`, 'success'); await alTerminar(); } catch (e) { dlg.error(e.message); }
    }, 'Vinculando…'));
  }

  INV.vistas.catalogo = async ({ cont }) => {
    const c = INV.complejo();
    const st = { ver: new URLSearchParams(location.search).get('ver') || 'activos', q: '', cat: '' };
    const puede = S.meta.puede.catalogo;
    INV.encabezado({ migas: `Inventario · ${c.name}`, titulo: 'Catálogo de productos', acciones: puede ? `<button type="button" class="btn py-cta" id="ctImp">${ic('upload')}Importar catálogo (Excel)</button>` : '' });
    cont.innerHTML = `<div class="iv-venc-kpis">${Array.from({ length: 3 }, () => '<div class="py-skel" style="height:96px"></div>').join('')}</div>${PY.esqueleto('lista', 8)}`;
    let d;
    const MAX = 300;
    function pintar() {
      const r = d.resumen;
      if (!d.items.length) {
        cont.innerHTML = PY.vacio({ icono: 'list', titulo: 'El catálogo todavía está vacío', texto: puede ? 'Los productos se cargan con el Excel del catálogo: subilo y revisá la vista previa antes de confirmar.' : 'Los productos se cargan con el Excel del catálogo. Pedile a tu supervisor o gerente que lo importe.', accion: puede ? { id: 'imp', texto: 'Importar catálogo (Excel)', icono: 'upload' } : null });
        const b = cont.querySelector('[data-accion="imp"]'); if (b) b.addEventListener('click', () => INV.importarCatalogo(cargar));
        return;
      }
      const base = d.items.filter((p) => (st.ver === 'inactivos' ? !p.activo : st.ver === 'sin_codigo' ? p.activo && !p.codigo : p.activo && p.codigo));
      const categorias = [...new Set(base.map((p) => p.categoria))].sort((a, b) => a.localeCompare(b, 'es'));
      if (st.cat && !categorias.includes(st.cat)) st.cat = '';
      const palabras = U.palabrasBusqueda(st.q);
      const filas = base.filter((p) => (!st.cat || p.categoria === st.cat) && (!palabras.length || coincide(p, palabras)));
      const conCodigo = d.items.filter((p) => p.activo && p.codigo);
      const vacioDe = { activos: ['Todavía no hay productos con código', 'Importá el Excel del catálogo para cargarlos.'], sin_codigo: ['No queda ningún producto sin código', 'Todos los productos tienen código.'], inactivos: ['No hay productos inactivos', 'Acá aparecen los que dejan de venir en el Excel del catálogo. Conservan su historial y se pueden reactivar.'] }[st.ver];
      cont.innerHTML = `<div class="iv-venc-kpis" role="group" aria-label="Ver productos">
          <button type="button" class="iv-vk ok" data-ver="activos" aria-pressed="${st.ver === 'activos'}"><span>${ic('check')}Activos con código</span><b>${num(r.activos)}</b><em>Vienen en el Excel del catálogo</em></button>
          <button type="button" class="iv-vk aten" data-ver="sin_codigo" aria-pressed="${st.ver === 'sin_codigo'}"><span>${ic('triangle')}Sin código</span><b>${num(r.sin_codigo)}</b><em>${r.sin_codigo ? 'Cargados a mano: falta vincularlos' : 'Nada para vincular'}</em></button>
          <button type="button" class="iv-vk inac" data-ver="inactivos" aria-pressed="${st.ver === 'inactivos'}"><span>${ic('minus')}Inactivos</span><b>${num(r.inactivos)}</b><em>Ya no vienen en el Excel</em></button></div>
        <div class="iv-tabs ct-filtros">${categorias.length > 1 ? `<select id="ctCat" aria-label="Categoría"><option value="">Todas las categorías</option>${categorias.map((x) => `<option ${st.cat === x ? 'selected' : ''}>${h(x)}</option>`).join('')}</select>` : ''}<div class="py-search sm">${ic('search')}<input type="search" id="ctQ" value="${h(st.q)}" placeholder="Buscar por nombre o código" aria-label="Buscar por nombre o código" autocomplete="off" /></div></div>
        ${st.ver === 'sin_codigo' && base.length ? `<p class="py-notice" style="animation:none">${ic('info')}<span>Estos productos se cargaron a mano antes de usar el Excel del catálogo. Vinculá cada uno con su producto del Excel para que no quede duplicado: conserva su stock y su historial.</span></p>` : ''}
        ${!base.length ? PY.vacio({ icono: st.ver === 'activos' ? 'list' : 'check', titulo: vacioDe[0], texto: vacioDe[1] })
          : !filas.length ? PY.vacio({ icono: 'search', titulo: 'Ningún producto coincide', texto: 'Probá con otro nombre, otro código u otra categoría.' })
            : `<div class="py-card py-tablewrap"><table class="py-table cards ct-tabla"><thead><tr><th>Producto</th><th>Categoría</th><th>Unidad</th><th>Planillas de ${h(c.name)}</th>${st.ver !== 'activos' && puede ? '<th></th>' : ''}</tr></thead><tbody>${filas.slice(0, MAX).map((p) => `<tr data-id="${p.id}">
              <td><b>${h(p.nombre)}</b> ${p.codigo ? `<span class="iv-cod">${h(p.codigo)}</span>` : '<span class="iv-cod sin">sin código</span>'}</td><td class="inl" data-l="Categoría"><span class="iv-catchip ${cls(p.categoria)}">${h(p.categoria)}</span></td><td data-l="Unidad">${h(p.unidad)}</td>
              <td data-l="Planillas">${p.planillas.length ? `<span class="as-chips">${p.planillas.map((n) => `<span class="as-chip">${h(n)}</span>`).join('')}</span>` : '<span style="color:var(--muted)">En ninguna</span>'}</td>
              ${st.ver === 'inactivos' && puede ? `<td class="r"><button type="button" class="btn secondary small" data-reactivar="${p.id}">Reactivar</button></td>` : ''}${st.ver === 'sin_codigo' && puede ? `<td class="r"><button type="button" class="btn secondary small" data-vincular="${p.id}">${ic('swap')}Vincular${p.sugerencias && p.sugerencias.length ? ` · ${p.sugerencias.length} ${p.sugerencias.length === 1 ? 'sugerencia' : 'sugerencias'}` : ''}</button></td>` : ''}</tr>`).join('')}</tbody></table></div>
              <p class="note" style="margin-top:8px">${filas.length > MAX ? `Se muestran ${MAX} de ${num(filas.length)}. Afiná la búsqueda para ver el resto.` : `${plural(filas.length, 'producto', 'productos')}.`} Los productos nuevos entran solo con el Excel del catálogo.</p>`}`;
      cont.querySelectorAll('[data-ver]').forEach((b) => b.addEventListener('click', () => { st.ver = b.dataset.ver; st.cat = ''; pintar(); }));
      const sc = cont.querySelector('#ctCat'); if (sc) sc.addEventListener('change', (e) => { st.cat = e.target.value; pintar(); });
      const sq = cont.querySelector('#ctQ');
      sq.addEventListener('input', () => { st.q = sq.value; const pos = sq.selectionStart; pintar(); const n = cont.querySelector('#ctQ'); n.focus(); try { n.setSelectionRange(pos, pos); } catch { /* sin selección */ } });
      cont.querySelectorAll('[data-reactivar]').forEach((b) => b.addEventListener('click', () => PY.ocupado(b, async () => {
        const p = d.items.find((x) => x.id === Number(b.dataset.reactivar));
        try { await INV.post(`/catalogo/${p.id}/reactivar`); showToast(`${p.nombre} volvió a estar activo`, 'success'); await cargar(); } catch (e) { showToast(e.message, 'error', 8000); }
      }, 'Reactivando…')));
      cont.querySelectorAll('[data-vincular]').forEach((b) => b.addEventListener('click', () => vincular(d.items.find((x) => x.id === Number(b.dataset.vincular)), conCodigo, cargar)));
    }
    async function cargar() { d = await INV.get(`/catalogo?sucursal_id=${c.id}`); await INV.recargarMeta(); pintar(); }
    const bi = document.getElementById('ctImp'); if (bi) bi.addEventListener('click', () => INV.importarCatalogo(cargar));
    d = await INV.get(`/catalogo?sucursal_id=${c.id}`);
    pintar();
  };

  // =====================================================================
  // Vencimientos: importar lotes desde Excel
  // =====================================================================
  INV.importarVencimientos = async (alTerminar) => {
    const c = INV.complejo();
    let prods = [];
    try { prods = (await INV.get(`/catalogo?sucursal_id=${c.id}`)).items.filter((p) => p.activo); } catch (e) { showToast(e.message, 'error'); return; }
    const mapaRecordado = await mapeoRecordado(c.id, 'vencimientos');
    Importador.abrir({
      titulo: 'Importar vencimientos', sub: `${c.name}. Un renglón por lote: código (o producto), fecha de vencimiento y cantidad. Bajá la plantilla si querés el formato listo.`,
      campos: [
        { id: 'codigo', label: 'Código', alias: ['codigo', 'cod', 'sku', 'codigoexterno', 'codigoarticulo'] },
        { id: 'producto', label: 'Producto', alias: ['nombre', 'descripcion', 'articulo', 'item'] },
        { id: 'vencimiento', label: 'Fecha de vencimiento', obligatorio: true, alias: ['vencimiento', 'vence', 'venc', 'vto', 'fechavto', 'fecha'] },
        { id: 'cantidad', label: 'Cantidad', obligatorio: true, alias: ['cant', 'unidades', 'stock'] },
        { id: 'lote', label: 'Lote', alias: ['nrolote', 'numerolote', 'partida'] },
        { id: 'nota', label: 'Nota', alias: ['observacion', 'observaciones', 'comentario', 'detalle'] },
      ],
      mapaRecordado, leer: leerExcel,
      modos: [{ v: 'sumar', t: 'Sumar lotes nuevos' }, { v: 'reemplazar', t: 'Reemplazar los lotes cargados de estos productos' }],
      modoLabel: 'Si esos productos ya tienen lotes cargados',
      asociar: prods.map((p) => ({ id: p.id, etiqueta: `${p.nombre}${p.codigo ? ` · ${p.codigo}` : ''}` })),
      enviar: (filas, modo, confirmar, mapeo, asociaciones) => {
        if (!mapeo.codigo && !mapeo.producto) throw new Error('Elegí la columna del código o la del producto.');
        return INV.post('/lotes/importar', { sucursal_id: c.id, filas, modo, asociaciones, confirmar, mapeo });
      },
      etiquetas: { nueva: 'Lote nuevo', igual: 'Ya estaba', sin_producto: 'Sin reconocer' },
      chips: (r) => `${chip('ok', plural(r.nuevas, 'lote nuevo', 'lotes nuevos'), 'plus')}${r.reemplazan ? chip('info', `Se ${r.reemplazan === 1 ? 'cierra 1 lote anterior' : `cierran ${num(r.reemplazan)} lotes anteriores`}`, 'swap') : ''}${r.vencidos ? chip('solid-bad', `${num(r.vencidos)} ya ${r.vencidos === 1 ? 'vencido' : 'vencidos'}`) : ''}${r.iguales ? chip('neutral', `${num(r.iguales)} ya ${r.iguales === 1 ? 'estaba' : 'estaban'} (no se duplican)`, 'minus') : ''}${r.sin_producto ? chip('warn', `${num(r.sin_producto)} sin reconocer`) : ''}${r.errores ? chip('bad', `${num(r.errores)} con error (no se importan)`) : ''}`,
      total: (r) => r.nuevas,
      textoBoton: (r) => (r.nuevas ? `Importar ${plural(r.nuevas, 'lote', 'lotes')}` : 'No hay lotes para importar'),
      notaPrevia: (r) => (r.resumen.sin_producto ? 'Las filas sin reconocer no se importan: elegí a qué producto del catálogo corresponde cada una, o dejalas afuera.' : 'Los lotes ya vencidos se importan marcados en rojo, para que no se pierdan de vista.'),
      textoListo: (r) => `${plural(r.resumen.nuevas, 'lote importado', 'lotes importados')}.${r.resumen.vencidos ? ` ${num(r.resumen.vencidos)} ya ${r.resumen.vencidos === 1 ? 'está vencido' : 'están vencidos'}.` : ''} Los colores y los avisos ya están actualizados.`,
      alTerminar: async () => { if (alTerminar) await alTerminar(); },
    });
  };
})();
