// ---------------------------------------------------------------------
// Inventario > Pedidos: vendido (sistema) vs. pedido vs. recibido, por
// proveedor y por semana. Sobre la API /api/inventario/pedidos (y /ventas,
// /proveedores). El servidor valida rol y complejo en cada llamada: armar,
// enviar y recibir es de Supervisor para arriba; el resto solo consulta.
// Depende de inventario.js (INV), proyeccion.js (PY) e importador.js.
// ---------------------------------------------------------------------
(() => {
  const { U, S, num, fecha } = INV;
  const { ic, h, chip } = PY;
  const EST = { armado: ['info', 'Armado'], enviado: ['warn', 'Enviado'], parcial: ['bad', 'Recibido parcial'], recibido: ['ok', 'Recibido'] };
  const estChip = (e) => (e ? chip(EST[e][0], EST[e][1]) : '<span class="py-chip plain neutral">Sin pedido</span>');
  const plural = (n, uno, muchos) => `${num(n)} ${n === 1 ? uno : muchos}`;
  // "4 cajas", "1 caja", "3 bib". Sin unidad de compra cargada: "4".
  const enCompra = (n, i) => (n == null ? '—' : `${num(n)}${i.unidad_compra ? ` ${n === 1 ? i.unidad_compra : (/[aeiou]$/i.test(i.unidad_compra) ? `${i.unidad_compra}s` : i.unidad_compra)}` : ''}`);
  const equiv = (n, i) => (n != null && i.factor_compra && i.factor_compra !== 1 ? `= ${num(n * i.factor_compra)} ${h(i.unidad_stock === 'un.' ? 'u' : i.unidad_stock)}` : '');
  const DIF = { ok: ['ok', 'OK'], faltan: ['bad', 'Faltan'], de_mas: ['warn', 'De más'] };

  INV.vistas.pedidos = async ({ cont }) => {
    const c = INV.complejo();
    const q0 = new URLSearchParams(location.search);
    const st = { semana: q0.get('semana') || '', prov: Number(q0.get('proveedor')) || null, lista: null, ped: null, modo: 'ver', rec: new Map(), foto: null, sucio: false };

    async function cargar() {
      st.lista = await INV.get(`/pedidos?sucursal_id=${c.id}${st.semana ? `&semana=${st.semana}` : ''}`);
      st.semana = st.lista.semana;
      const activos = st.lista.proveedores;
      if (!activos.some((p) => p.id === st.prov)) st.prov = activos.length ? activos[0].id : null;
      const pv = activos.find((p) => p.id === st.prov);
      st.ped = pv && pv.pedido ? await INV.get(`/pedidos/${pv.pedido.id}`) : null;
      st.modo = 'ver'; st.rec = new Map(); st.foto = null; st.sucio = false;
      pintar();
    }
    const puede = () => st.lista.puede.armar;
    const prov = () => st.lista.proveedores.find((p) => p.id === st.prov) || null;

    function cabecera() {
      const L = st.lista;
      INV.encabezado({
        migas: `Inventario · ${c.name}`, titulo: 'Pedidos',
        acciones: `<div class="pd-semana" role="group" aria-label="Semana"><button type="button" class="btn secondary small" id="pdAnt" aria-label="Semana anterior">‹</button><span><small>${L.semana === L.semana_actual ? 'Esta semana' : 'Semana del'}</small><b>${fecha(L.semana)} al ${fecha(L.semana_fin)}</b></span><button type="button" class="btn secondary small" id="pdSig" aria-label="Semana siguiente">›</button></div>
          ${puede() ? `<button type="button" class="btn secondary" id="pdProv">${ic('plus')}Proveedor</button><button type="button" class="btn py-cta" id="pdImp">${ic('upload')}Importar ventas del sistema</button>` : ''}`,
      });
      const mover = (n) => { st.semana = U.sumarDias(st.semana, n); cargar(); };
      document.getElementById('pdAnt').addEventListener('click', () => mover(-7));
      document.getElementById('pdSig').addEventListener('click', () => mover(7));
      const bp = document.getElementById('pdProv'); if (bp) bp.addEventListener('click', () => proveedorDlg(null));
      const bi = document.getElementById('pdImp'); if (bi) bi.addEventListener('click', importarVentas);
    }

    function pintar() {
      cabecera();
      const L = st.lista; const pv = prov(); const P = st.ped;
      if (!L.proveedores.length) {
        cont.innerHTML = PY.vacio({ icono: 'list', titulo: 'Todavía no hay proveedores', texto: 'Cargá el primero para empezar a armar pedidos.', accion: puede() ? { id: 'prov', texto: 'Agregar proveedor', icono: 'plus' } : null });
        const b = cont.querySelector('[data-accion]'); if (b) b.addEventListener('click', () => proveedorDlg(null));
        return;
      }
      const pend = L.pendientes.length ? `<div class="pd-pend" role="status">${ic('alert')}<span><b>${plural(L.pendientes.length, 'producto del Excel sin reconocer', 'productos del Excel sin reconocer')}</b> Asocialos a un producto para que entren en el pedido.</span>${puede() ? '<button type="button" class="btn small" id="pdResolver">Resolver</button>' : ''}</div>` : '';
      const tabs = `<div class="pd-tabs" role="tablist" aria-label="Proveedores">${L.proveedores.map((p) => `<button type="button" role="tab" class="pd-tab" aria-selected="${p.id === st.prov}" data-prov="${p.id}"><b>${h(p.nombre)}</b>${estChip(p.pedido ? p.pedido.estado : null)}</button>`).join('')}</div>`;
      cont.innerHTML = `${pend}${tabs}<div id="pdCuerpo"></div>`;
      cont.querySelectorAll('[data-prov]').forEach((b) => b.addEventListener('click', () => { if (st.sucio && !confirm('Hay cambios sin guardar en este pedido. ¿Salir igual?')) return; st.prov = Number(b.dataset.prov); cargar(); }));
      const br = cont.querySelector('#pdResolver'); if (br) br.addEventListener('click', resolver);
      const box = cont.querySelector('#pdCuerpo');
      const provInfo = `<p class="pd-provinfo">${pv.dia_pedido ? `${ic('calendar')}Se pide los ${h(pv.dia_pedido.toLowerCase())}` : ''}${pv.contacto ? `<span>${ic('note')}${h(pv.contacto)}</span>` : ''}<span>${plural(pv.productos, 'producto', 'productos')}</span>${puede() ? `<button type="button" class="pd-link" id="pdUnid">${ic('gear')}Productos y unidades por caja</button><button type="button" class="pd-link" id="pdEditProv">${ic('edit')}Editar proveedor</button>` : ''}</p>`;
      if (!P) {
        box.innerHTML = `${provInfo}${PY.vacio({ icono: 'list', titulo: pv.productos ? `Todavía no hay pedido de ${pv.nombre} para esta semana` : `${pv.nombre} todavía no tiene productos`, texto: pv.productos ? 'Se arma con lo vendido en la semana: importá las ventas del sistema o tipealas a mano.' : 'Asociá sus productos y cargá cuánto trae cada caja para que la app sugiera el pedido.', accion: puede() ? (pv.productos ? { id: 'nuevo', texto: 'Nuevo pedido', icono: 'plus' } : { id: 'unid', texto: 'Asociar productos', icono: 'plus' }) : null })}`;
        const b = box.querySelector('[data-accion="nuevo"]'); if (b) b.addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, nuevo));
        const b2 = box.querySelector('[data-accion="unid"]'); if (b2) b2.addEventListener('click', unidades);
      } else if (st.modo === 'recibir') pintarRecepcion(box, provInfo);
      else pintarPedido(box, provInfo);
      const bu = box.querySelector('#pdUnid'); if (bu) bu.addEventListener('click', unidades);
      const be = box.querySelector('#pdEditProv'); if (be) be.addEventListener('click', () => proveedorDlg(pv));
    }

    const kpis = (r) => `<div class="iv-kpis pd-kpis">
      <div class="py-card iv-kpi"><span>Vendido en la semana</span><b>${num(r.vendido)}</b><em>según el sistema de ventas</em></div>
      <div class="py-card iv-kpi pd-violeta"><span>Pedido</span><b>${num(r.pedido)}</b><em>${plural(r.productos, 'producto', 'productos')}</em></div>
      <div class="py-card iv-kpi"><span>Recibido</span><b>${r.recibido == null ? '—' : num(r.recibido)}</b><em>${r.recibido == null ? 'todavía no llegó' : (r.faltan ? plural(r.faltan, 'producto con faltante', 'productos con faltante') : 'sin faltantes')}</em></div>
      <div class="py-card iv-kpi ${r.cumplimiento == null ? '' : r.cumplimiento >= 100 ? 'ok' : r.cumplimiento >= 80 ? 'warn' : 'bad'}"><span>Cumplimiento</span><b>${r.cumplimiento == null ? '—' : `${r.cumplimiento}<small>%</small>`}</b><em>de lo pedido que llegó</em>${r.cumplimiento == null ? '' : PY.barra(r.cumplimiento, r.cumplimiento >= 100 ? '' : r.cumplimiento >= 80 ? 'warn' : 'bad')}</div></div>`;
    const pasos = (P) => {
      const n = { armado: 1, enviado: 2, parcial: 3, recibido: 3 }[P.estado];
      const paso = (i, t, sub) => `<li class="${i < n || P.estado === 'recibido' ? 'hecho' : i === n ? 'actual' : ''}${i === 3 && P.estado === 'parcial' ? ' parcial' : ''}"><i>${i < n || P.estado === 'recibido' ? ic('check') : i}</i><span><b>${t}</b><small>${sub}</small></span></li>`;
      return `<ol class="pd-pasos" aria-label="Estado del pedido: ${h(P.estado_label)}">${paso(1, 'Armado', 'Vendido y cantidades')}${paso(2, 'Enviado', P.enviado_en ? `${INV.cuando(P.enviado_en)}${P.enviado_por ? ` · ${h(P.enviado_por)}` : ''}` : 'Falta enviarlo')}${paso(3, P.estado === 'parcial' ? 'Recibido parcial' : 'Recibido', P.recibido_en ? `${INV.cuando(P.recibido_en)}${P.recibido_por ? ` · ${h(P.recibido_por)}` : ''}` : 'Falta recibirlo')}</ol>`;
    };

    function pintarPedido(box, provInfo) {
      const P = st.ped; const armado = P.estado === 'armado'; const edit = puede() && armado; const hayRec = P.resumen.recibido != null;
      const sinFactor = P.items.filter((i) => i.falta_factor).length;
      box.innerHTML = `${provInfo}${kpis(P.resumen)}${pasos(P)}
        ${sinFactor ? `<p class="pd-aviso">${ic('alert')}<span><b>Falta cargar unidades por caja</b> en ${plural(sinFactor, 'producto', 'productos')}: esas filas no calculan el sugerido.${puede() ? ' <button type="button" class="pd-link" id="pdUnid2">Cargarlas ahora</button>' : ''}</span></p>` : ''}
        ${P.items.length ? `<div class="py-card py-tablewrap"><div class="table-scroll"><table class="py-table cards pd-tabla"><thead><tr><th>Producto</th><th class="r">Vendido (sistema)</th><th class="r">Pedido</th>${hayRec ? '<th class="r">Recibido</th><th>Diferencia</th>' : ''}</tr></thead><tbody>${P.items.map((i) => `
          <tr data-pid="${i.producto_id}" class="${i.editado ? 'editado' : ''}"><td><b>${h(i.nombre)}</b><small class="pd-sub">${i.falta_factor ? '<span class="pd-falta">Falta cargar unidades por caja</span>' : `${h(i.unidad_compra || 'unidad')} de ${num(i.factor_compra)} ${h(i.unidad_stock === 'un.' ? 'u' : i.unidad_stock)}`}</small></td>
            <td class="r n" data-l="Vendido (sistema)">${edit ? `<input class="iv-num pd-in" data-k="vendido" inputmode="decimal" autocomplete="off" placeholder="—" value="${i.vendido == null ? '' : h(num(i.vendido))}" aria-label="Vendido de ${h(i.nombre)}" />` : `<span class="iv-total">${i.vendido == null ? '—' : num(i.vendido)}</span>`}</td>
            <td class="r n" data-l="Pedido"><span class="pd-pedido">${i.sugerido == null ? '' : `<span class="pd-sug" title="Sugerido según lo vendido">sugerido ${num(i.sugerido)}</span>`}${edit ? `<input class="iv-num pd-in pd-ped" data-k="pedido" data-sug="${i.sugerido == null ? '' : i.sugerido}" inputmode="numeric" autocomplete="off" placeholder="0" value="${i.pedido == null ? '' : i.pedido}" aria-label="Pedido de ${h(i.nombre)}" />` : `<span class="iv-total">${enCompra(i.pedido, i)}</span>`}<small class="pd-eq" data-eq>${equiv(i.pedido, i)}</small></span></td>
            ${hayRec ? `<td class="r n" data-l="Recibido"><span class="iv-total">${enCompra(i.recibido, i)}</span><small class="pd-eq">${equiv(i.recibido, i)}</small></td><td data-l="Diferencia">${i.estado_dif ? chip(DIF[i.estado_dif][0], i.diferencia === 0 ? 'OK' : `${DIF[i.estado_dif][1]} ${num(Math.abs(i.diferencia))}`) : '—'}</td>` : ''}</tr>`).join('')}</tbody></table></div></div>`
    : PY.vacio({ icono: 'list', titulo: 'Este proveedor no tiene productos', texto: 'Asociá sus productos para armar el pedido.' })}
        ${P.historial.length > 1 ? `<details class="pd-hist"><summary>Historial del pedido (${P.historial.length})</summary><ul>${P.historial.map((x) => `<li><b>${INV.cuando(x.created_at)}</b>${x.por ? ` · ${h(x.por)}` : ''}<span>${h(x.detalle || '')}</span></li>`).join('')}</ul></details>` : ''}
        <div class="pd-barra"><span class="pd-barra-txt">${estChip(P.estado)}<span id="pdSucio"></span></span><span class="spacer"></span>
          ${P.items.length ? `<button type="button" class="btn secondary" id="pdCopiar">${ic('list')}Copiar pedido</button><button type="button" class="btn secondary" id="pdPdf">${ic('upload')}Descargar PDF</button>` : ''}
          ${P.tiene_remito ? `<button type="button" class="btn secondary" id="pdRemito">${ic('camera')}Ver remito</button>` : ''}
          ${edit && P.items.length ? `<button type="button" class="btn secondary" id="pdGuardar">Guardar borrador</button><button type="button" class="btn py-cta" id="pdEnviar">${ic('check')}Marcar como enviado</button>` : ''}
          ${puede() && !armado ? `<button type="button" class="btn py-cta" id="pdRecibir">${ic('check')}${P.estado === 'enviado' ? 'Recibir' : P.estado === 'parcial' ? 'Recibir lo que faltaba' : 'Corregir recepción'}</button>` : ''}</div>`;
      const marcar = () => { st.sucio = true; const s = box.querySelector('#pdSucio'); if (s) s.textContent = 'Cambios sin guardar'; };
      box.querySelectorAll('.pd-ped').forEach((inp) => inp.addEventListener('input', () => {
        const tr = inp.closest('tr'); const i = P.items.find((x) => x.producto_id === Number(tr.dataset.pid)); const v = U.parseNumeroAR(inp.value);
        tr.classList.toggle('editado', inp.value.trim() !== '' && String(v) !== inp.dataset.sug);
        tr.querySelector('[data-eq]').textContent = v == null ? '' : equiv(v, i).replace(/<[^>]+>/g, '');
        inp.removeAttribute('aria-invalid'); marcar();
      }));
      box.querySelectorAll('[data-k="vendido"]').forEach((inp) => inp.addEventListener('input', marcar));
      const leer = () => [...box.querySelectorAll('tr[data-pid]')].map((tr) => { const o = { producto_id: Number(tr.dataset.pid) }; tr.querySelectorAll('.pd-in').forEach((x) => { o[x.dataset.k] = x.value.trim(); }); return o; });
      const guardar = async () => { st.ped = (await INV.put(`/pedidos/${P.id}`, { items: leer() })).pedido; st.sucio = false; };
      const on = (id, fn) => { const b = box.querySelector(`#${id}`); if (b) b.addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => { try { await fn(); } catch (e) { showToast(e.message, 'error'); } })); };
      on('pdGuardar', async () => { await guardar(); showToast('Borrador guardado', 'success'); await refrescarLista(); pintar(); });
      on('pdEnviar', async () => { await guardar(); st.ped = (await INV.post(`/pedidos/${P.id}/enviar`)).pedido; INV.okAnimado('Pedido enviado'); await refrescarLista(); pintar(); });
      on('pdCopiar', async () => { await navigator.clipboard.writeText(textoPedido(st.ped)); showToast('Pedido copiado: pegalo en WhatsApp o en un mail', 'success'); });
      on('pdPdf', async () => imprimir(st.ped));
      on('pdRemito', async () => { const r = await INV.get(`/pedidos/${P.id}/remito`); PY.dialogo({ titulo: 'Remito', sub: `${P.proveedor.nombre} · semana del ${fecha(P.semana)}`, ancho: true, cuerpo: `<img src="${h(r.foto)}" alt="Foto del remito" style="max-width:100%;border-radius:12px" />`, acciones: '' }); });
      on('pdRecibir', async () => { st.modo = 'recibir'; st.rec = new Map(P.items.map((i) => [i.producto_id, i.recibido])); st.foto = null; pintar(); });
      const b2 = box.querySelector('#pdUnid2'); if (b2) b2.addEventListener('click', unidades);
      if (edit) teclas(box);
    }

    // Recepción: pensada para hacerla en la puerta, con el celular.
    function pintarRecepcion(box, provInfo) {
      const P = st.ped; const items = P.items.filter((i) => (i.pedido || 0) > 0 || i.recibido != null);
      box.innerHTML = `${provInfo}<div class="pd-rec-head"><div><h2>Recibir pedido de ${h(P.proveedor.nombre)}</h2><p>Cargá lo que llegó de verdad. Lo que falte queda como recibido parcial.</p></div><button type="button" class="btn secondary" id="prTodo">${ic('check')}Llegó todo como se pidió</button></div>
        <div class="pd-rec">${items.map((i) => { const v = st.rec.get(i.producto_id); return `
          <div class="py-card pd-reci" data-pid="${i.producto_id}"><div class="pd-reci-txt"><b>${h(i.nombre)}</b><small>Pedido ${h(enCompra(i.pedido, i))}${i.recibido != null ? ` · ya recibido ${h(enCompra(i.recibido, i))}` : ''}</small><small class="pd-eq" data-eq></small></div>
            <span class="iv-ctrl"><button type="button" class="iv-step" data-paso="-1" aria-label="Restar uno">−</button><input class="iv-num" inputmode="numeric" autocomplete="off" placeholder="0" value="${v == null ? '' : v}" aria-label="Recibido de ${h(i.nombre)}" /><button type="button" class="iv-step mas" data-paso="1" aria-label="Sumar uno">+</button></span><span class="pd-reci-est" data-est></span></div>`; }).join('')}</div>
        <div class="py-card pad pd-rec-pie"><div class="field"><label for="prPlanilla">La mercadería se suma al stock de</label><select id="prPlanilla">${P.planilla_id ? '' : '<option value="">Elegí una planilla</option>'}${P.planillas.map((p) => `<option value="${p.id}" ${p.id === P.planilla_id ? 'selected' : ''}>${h(p.nombre)}</option>`).join('')}</select></div>
          <div class="field"><span class="label">Foto del remito (opcional)</span><div class="py-photo"><button type="button" class="btn secondary" id="prFoto">${ic('camera')}${P.tiene_remito ? 'Cambiar foto' : 'Adjuntar remito'}</button><span id="prPrev">${P.tiene_remito ? 'Ya hay una foto guardada' : ''}</span></div></div></div>
        <div class="pd-barra"><span class="pd-barra-txt" id="prCuenta"></span><span class="spacer"></span><button type="button" class="btn secondary" id="prCancelar">Cancelar</button><button type="button" class="btn py-cta" id="prOk">${ic('check')}Confirmar recepción</button></div>`;
      const filas = [...box.querySelectorAll('.pd-reci')];
      const refrescar = () => {
        let n = 0;
        for (const f of filas) {
          const i = P.items.find((x) => x.producto_id === Number(f.dataset.pid)); const inp = f.querySelector('.iv-num'); const v = inp.value.trim() === '' ? null : U.parseNumeroAR(inp.value);
          st.rec.set(i.producto_id, v); const est = f.querySelector('[data-est]'); f.classList.remove('ok', 'faltan', 'de_mas');
          f.querySelector('[data-eq]').textContent = v == null ? '' : equiv(v, i).replace(/<[^>]+>/g, '');
          if (v == null) { est.innerHTML = ''; continue; }
          n += 1; const d = v - (i.pedido || 0); const k = d === 0 ? 'ok' : d < 0 ? 'faltan' : 'de_mas'; f.classList.add(k);
          est.innerHTML = chip(DIF[k][0], d === 0 ? 'OK' : `${DIF[k][1]} ${num(Math.abs(d))}`);
        }
        box.querySelector('#prCuenta').textContent = `${n} de ${filas.length} cargados`;
      };
      box.querySelector('.pd-rec').addEventListener('input', (e) => { if (e.target.matches('.iv-num')) { e.target.removeAttribute('aria-invalid'); refrescar(); } });
      box.querySelector('.pd-rec').addEventListener('click', (e) => { const b = e.target.closest('[data-paso]'); if (!b) return; const inp = b.closest('.pd-reci').querySelector('.iv-num'); inp.value = Math.max(0, (U.parseNumeroAR(inp.value) || 0) + Number(b.dataset.paso)); INV.vibrar(); refrescar(); });
      box.querySelector('#prTodo').addEventListener('click', () => { for (const f of filas) { const i = P.items.find((x) => x.producto_id === Number(f.dataset.pid)); f.querySelector('.iv-num').value = i.pedido || 0; } refrescar(); showToast('Copié lo pedido: corregí solo lo distinto', 'success'); });
      box.querySelector('#prCancelar').addEventListener('click', () => { st.modo = 'ver'; pintar(); });
      box.querySelector('#prFoto').addEventListener('click', async () => {
        const file = await PY.elegirArchivo('image/*'); if (!file) return;
        try { st.foto = await compressImage(file, 1400, 0.7); box.querySelector('#prPrev').innerHTML = `<img src="${h(st.foto)}" alt="Remito" class="pd-mini" />`; } catch (e) { showToast(e.message || 'No se pudo leer la foto', 'error'); }
      });
      box.querySelector('#prOk').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const mal = filas.find((f) => { const t = f.querySelector('.iv-num').value.trim(); const v = U.parseNumeroAR(t); return t !== '' && (v === null || v < 0 || !Number.isInteger(v)); });
        if (mal) { const inp = mal.querySelector('.iv-num'); inp.setAttribute('aria-invalid', 'true'); inp.focus(); showToast('Las cantidades tienen que ser números enteros', 'error'); return; }
        const planilla = box.querySelector('#prPlanilla').value;
        if (!planilla) { box.querySelector('#prPlanilla').focus(); showToast('Elegí a qué planilla se suma la mercadería', 'error'); return; }
        try {
          const r = await INV.post(`/pedidos/${P.id}/recibir`, { planilla_id: Number(planilla), foto: st.foto || undefined, items: filas.map((f) => ({ producto_id: Number(f.dataset.pid), recibido: f.querySelector('.iv-num').value.trim() })) });
          st.ped = r.pedido; st.modo = 'ver'; INV.okAnimado(r.estado === 'recibido' ? 'Recepción confirmada' : 'Recibido parcial'); await refrescarLista(); pintar();
        } catch (e) { showToast(e.message, 'error'); }
      }));
      refrescar(); teclas(box);
    }

    // Enter y flechas recorren los campos de la misma columna.
    function teclas(box) {
      box.addEventListener('keydown', (e) => {
        if (!e.target.matches('.iv-num') || !['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
        const k = e.target.dataset.k; const todos = [...box.querySelectorAll(k ? `.iv-num[data-k="${k}"]` : '.iv-num')]; const i = todos.indexOf(e.target);
        const d = todos[i + (e.key === 'ArrowUp' ? -1 : 1)]; if (d) { e.preventDefault(); d.focus(); d.select(); }
      });
    }
    async function refrescarLista() { const sem = st.semana; st.lista = await INV.get(`/pedidos?sucursal_id=${c.id}&semana=${sem}`); }
    async function nuevo() { try { st.ped = (await INV.post('/pedidos', { sucursal_id: c.id, proveedor_id: st.prov, semana: st.semana })).pedido; await refrescarLista(); pintar(); } catch (e) { showToast(e.message, 'error'); } }

    // "Pedido Arcor – Ruta 20 – 1/12: Mogul 100 gr x 3 cajas…"
    function textoPedido(P) {
      const lineas = P.items.filter((i) => (i.pedido || 0) > 0).map((i) => `• ${i.nombre} x ${enCompra(i.pedido, i)}`);
      return `Pedido ${P.proveedor.nombre} – ${c.name} – ${fecha(P.semana)}\n${lineas.join('\n')}${P.nota ? `\n\n${P.nota}` : ''}`;
    }
    // PDF: hoja de impresión propia (el navegador ofrece "Guardar como PDF").
    function imprimir(P) {
      let hoja = document.getElementById('pdPrint'); if (!hoja) { hoja = document.createElement('div'); hoja.id = 'pdPrint'; document.body.appendChild(hoja); }
      const items = P.items.filter((i) => (i.pedido || 0) > 0 || i.recibido != null);
      const rec = P.resumen.recibido != null;
      hoja.innerHTML = `<header><h1>Pedido ${h(P.proveedor.nombre)}</h1><p>${h(c.name)} · semana del ${fecha(P.semana)} al ${fecha(P.semana_fin)} · ${h(P.estado_label)}</p></header>
        <table><thead><tr><th>Producto</th><th>Vendido</th><th>Pedido</th><th>Equivale a</th>${rec ? '<th>Recibido</th><th>Diferencia</th>' : ''}</tr></thead><tbody>${items.map((i) => `<tr><td>${h(i.nombre)}</td><td>${i.vendido == null ? '' : num(i.vendido)}</td><td>${h(enCompra(i.pedido, i))}</td><td>${equiv(i.pedido, i).replace('= ', '')}</td>${rec ? `<td>${h(enCompra(i.recibido, i))}</td><td>${i.estado_dif ? (i.diferencia === 0 ? 'OK' : `${DIF[i.estado_dif][1]} ${num(Math.abs(i.diferencia))}`) : ''}</td>` : ''}</tr>`).join('')}</tbody></table>
        <footer>${P.enviado_en ? `Enviado ${INV.cuando(P.enviado_en)}${P.enviado_por ? ` por ${h(P.enviado_por)}` : ''}. ` : ''}${P.recibido_en ? `Recibido ${INV.cuando(P.recibido_en)}${P.recibido_por ? ` por ${h(P.recibido_por)}` : ''}. Cumplimiento ${P.resumen.cumplimiento}%.` : ''}</footer>`;
      document.body.classList.add('pd-imprimiendo');
      const fin = () => { document.body.classList.remove('pd-imprimiendo'); window.removeEventListener('afterprint', fin); };
      window.addEventListener('afterprint', fin);
      window.print();
    }

    // ---------------- Importar ventas del sistema ----------------
    function importarVentas() {
      Importador.abrir({
        titulo: 'Importar ventas del sistema', sub: `${c.name} · semana del ${fecha(st.semana)} al ${fecha(st.lista.semana_fin)}. Un mismo archivo sirve para todos los proveedores.`,
        campos: [{ id: 'producto', label: 'Producto', alias: ['nombre', 'descripcion', 'articulo', 'item', 'detalle'] }, { id: 'codigo', label: 'Código', alias: ['cod', 'sku', 'codigoexterno', 'plu'] }, { id: 'cantidad', label: 'Cantidad vendida', obligatorio: true, alias: ['cantidad', 'cant', 'vendido', 'unidades', 'ventas'] }],
        mapaRecordado: st.lista.mapeo_ventas || {},
        etiquetas: { nueva: 'Sin reconocer', actualiza: 'Reconocido' }, textos: { nuevas: 'sin reconocer', actualizan: 'reconocidos' },
        textoListo: (r) => `${r.reconocidos} productos con su vendido cargado.${r.pendientes ? ` ${r.pendientes} sin reconocer: asocialos para que entren en el pedido.` : ''}`,
        leer: async (data, nombre) => (await INV.post('/importar/leer', { data, nombre })).filas,
        enviar: (filas, modo, confirmar, mapeo) => {
          if (!filas.some((f) => String(f.producto).trim() || String(f.codigo).trim())) throw new Error('Elegí qué columna es el producto o el código.');
          return INV.post('/ventas/importar', { sucursal_id: c.id, semana: st.semana, filas, confirmar, mapeo });
        },
        alTerminar: async (r) => { await cargar(); if (r.pendientes) resolver(); },
      });
    }

    // Lo que el Excel trajo y la app no reconoció: asociar, crear o descartar.
    async function resolver() {
      const prods = (await INV.get('/pedidos/productos')).items;
      const provs = st.lista.proveedores.filter((p) => p.activo);
      const dlg = PY.dialogo({
        titulo: 'Productos sin reconocer', sub: 'Elegí a qué producto corresponde cada uno. La app lo recuerda para la próxima importación.', ancho: true,
        cuerpo: `<datalist id="rsLista">${prods.map((p) => `<option value="${h(p.nombre)}">`).join('')}</datalist><div class="pd-res">${st.lista.pendientes.map((x) => `
          <div class="pd-resi" data-id="${x.id}"><div><b>${h(x.nombre || x.codigo)}</b><small>Vendido ${num(x.cantidad)}${x.codigo ? ` · código ${h(x.codigo)}` : ''}</small></div>
            <select data-que aria-label="Qué hacer con ${h(x.nombre || x.codigo)}"><option value="asociar">Asociar a producto existente</option><option value="crear">Crear producto nuevo</option><option value="descartar">No importarlo</option></select>
            <input data-prod list="rsLista" placeholder="Buscar producto" autocomplete="off" aria-label="Producto existente" />
            <select data-prov hidden aria-label="Proveedor del producto nuevo">${provs.map((p) => `<option value="${p.id}" ${p.id === st.prov ? 'selected' : ''}>${h(p.nombre)}</option>`).join('')}</select></div>`).join('')}</div>`,
        acciones: '<button type="button" class="btn py-cta" data-ok>Guardar</button>',
      });
      dlg.el.querySelectorAll('[data-que]').forEach((s) => s.addEventListener('change', () => { const f = s.closest('.pd-resi'); f.querySelector('[data-prod]').hidden = s.value !== 'asociar'; f.querySelector('[data-prov]').hidden = s.value !== 'crear'; }));
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const items = [];
        for (const f of dlg.el.querySelectorAll('.pd-resi')) {
          const que = f.querySelector('[data-que]').value; const id = Number(f.dataset.id); const pend = st.lista.pendientes.find((x) => x.id === id);
          if (que === 'descartar') items.push({ id, descartar: true });
          else if (que === 'crear') items.push({ id, crear: { nombre: pend.nombre, proveedor_id: Number(f.querySelector('[data-prov]').value) || null } });
          else { const t = f.querySelector('[data-prod]').value.trim(); if (!t) continue; const p = prods.find((x) => U.normBusqueda(x.nombre) === U.normBusqueda(t)); if (!p) { dlg.error(`No encuentro el producto "${t}". Elegilo de la lista.`); return; } items.push({ id, producto_id: p.id }); }
        }
        if (!items.length) { dlg.error('Elegí qué hacer con al menos un producto.'); return; }
        try { const r = await INV.post('/ventas/asociar', { sucursal_id: c.id, items }); dlg.cerrar(); showToast(`${r.asociados + r.creados} asociados${r.descartados ? `, ${r.descartados} descartados` : ''}`, 'success'); await cargar(); } catch (e) { dlg.error(e.message); }
      }));
    }

    // ---------------- Proveedores ----------------
    function proveedorDlg(p) {
      const L = st.lista;
      const dlg = PY.dialogo({
        titulo: p ? 'Editar proveedor' : 'Nuevo proveedor', sub: p ? '' : 'Después asociale sus productos y cargá cuánto trae cada caja.',
        cuerpo: `<div class="field"><label for="pvNombre">Nombre</label><input id="pvNombre" required maxlength="80" value="${h(p ? p.nombre : '')}" placeholder="Arcor" /></div>
          <div class="py-grid2"><div class="field"><label for="pvDia">Día habitual de pedido</label><select id="pvDia"><option value="">Sin día fijo</option>${L.dias.map((d) => `<option ${p && p.dia_pedido === d ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
          ${p ? '' : `<div class="field"><label for="pvSuc">Complejo</label><select id="pvSuc"><option value="${c.id}">Solo ${h(c.name)}</option>${L.puede.global ? '<option value="">Todos los complejos</option>' : ''}</select></div>`}</div>
          <div class="field"><label for="pvCont">Contacto</label><input id="pvCont" maxlength="200" value="${h(p ? p.contacto : '')}" placeholder="Vendedor, teléfono o mail" /></div>
          ${p ? `<label class="py-check"><input type="checkbox" id="pvActivo" ${p.activo ? 'checked' : ''} /> Proveedor activo</label>` : ''}`,
        acciones: `<button type="button" class="btn py-cta" data-ok>${p ? 'Guardar' : 'Agregar proveedor'}</button>`,
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const d = { nombre: dlg.el.querySelector('#pvNombre').value, dia_pedido: dlg.el.querySelector('#pvDia').value, contacto: dlg.el.querySelector('#pvCont').value };
        try {
          if (p) { await INV.patch(`/proveedores/${p.id}`, { ...d, activo: dlg.el.querySelector('#pvActivo').checked }); } else { const r = await INV.post('/proveedores', { ...d, sucursal_id: dlg.el.querySelector('#pvSuc').value || null }); st.prov = r.id; }
          dlg.cerrar(); showToast(p ? 'Proveedor guardado' : 'Proveedor agregado', 'success'); await cargar();
        } catch (e) { dlg.error(e.message); }
      }));
    }

    // Ficha de unidades: qué productos son del proveedor y cuánto trae cada caja.
    async function unidades() {
      const pv = prov(); let prods = (await INV.get('/pedidos/productos')).items;
      const dlg = PY.dialogo({ titulo: `Productos de ${pv.nombre}`, sub: 'Cómo se pide cada producto y cuántas unidades trae. Con eso la app calcula el sugerido.', ancho: true, cuerpo: '<div id="unCuerpo"></div>', acciones: '<button type="button" class="btn py-cta" data-ok>Guardar</button>' });
      const box = dlg.el.querySelector('#unCuerpo');
      const fila = (p) => `<tr data-pid="${p.id}"><td><b>${h(p.nombre)}</b><small class="pd-sub">Se cuenta por ${h(p.unidad_stock)}</small></td>
        <td data-l="Se pide por"><input data-k="unidad_compra" list="unCompra" value="${h(p.unidad_compra)}" placeholder="caja" aria-label="Se pide por, ${h(p.nombre)}" /></td>
        <td data-l="Unidades por caja"><input data-k="factor_compra" inputmode="decimal" value="${p.factor_compra == null ? '' : num(p.factor_compra)}" placeholder="12" aria-label="Unidades por caja, ${h(p.nombre)}" /></td>
        <td data-l="Rinde para la venta"><input data-k="factor_venta" inputmode="decimal" value="${p.factor_venta == null ? '' : num(p.factor_venta)}" placeholder="1" aria-label="Rinde para la venta, ${h(p.nombre)}" /></td>
        <td data-l="Código"><input data-k="codigo_externo" value="${h(p.codigo_externo)}" placeholder="—" aria-label="Código en el sistema de ventas, ${h(p.nombre)}" /></td>
        <td><button type="button" class="pd-link" data-quitar title="Quitar de este proveedor">Quitar</button></td></tr>`;
      const pintarU = () => {
        const mios = prods.filter((p) => p.proveedor_id === pv.id); const libres = prods.filter((p) => p.proveedor_id !== pv.id);
        box.innerHTML = `<datalist id="unCompra"><option value="caja"><option value="bib"><option value="pack"><option value="unidad"><option value="bolsa"></datalist><datalist id="unLibres">${libres.map((p) => `<option value="${h(p.nombre)}">`).join('')}</datalist>
          <div class="pd-add"><div class="py-search sm">${ic('search')}<input type="search" id="unBuscar" list="unLibres" placeholder="Sumar un producto a ${h(pv.nombre)}" autocomplete="off" aria-label="Producto para sumar" /></div><button type="button" class="btn secondary" id="unSumar">${ic('plus')}Sumar</button></div>
          ${mios.length ? `<div class="table-scroll"><table class="py-table cards pd-unid"><thead><tr><th>Producto</th><th>Se pide por</th><th>Unidades por caja</th><th>Rinde para la venta</th><th>Código</th><th></th></tr></thead><tbody>${mios.map(fila).join('')}</tbody></table></div><p class="hint">Unidades por caja: cuántas unidades de stock trae lo que se pide (nachos, caja = 22). Rinde para la venta: solo si se vende distinto de como se cuenta. Si se pide por unidad, poné 1.</p>` : '<p class="note">Todavía no tiene productos. Buscá uno arriba y sumalo.</p>'}`;
        box.querySelector('#unSumar').addEventListener('click', async () => {
          const t = box.querySelector('#unBuscar').value.trim(); const p = prods.find((x) => U.normBusqueda(x.nombre) === U.normBusqueda(t));
          if (!p) { dlg.error(t ? `No encuentro "${t}". Elegilo de la lista: los productos nuevos entran con el Excel del catálogo (Inventario → Catálogo).` : 'Escribí el producto que querés sumar.'); return; }
          try { leerU(); await INV.put(`/pedidos/productos/${p.id}`, { proveedor_id: pv.id }); p.proveedor_id = pv.id; dlg.error(''); pintarU(); } catch (e) { dlg.error(e.message); }
        });
        box.querySelectorAll('[data-quitar]').forEach((b) => b.addEventListener('click', async () => { const p = prods.find((x) => x.id === Number(b.closest('tr').dataset.pid)); try { leerU(); await INV.put(`/pedidos/productos/${p.id}`, { proveedor_id: null }); p.proveedor_id = null; pintarU(); } catch (e) { dlg.error(e.message); } }));
      };
      // Pasa lo tipeado a la lista en memoria (para no perderlo al redibujar).
      const leerU = () => box.querySelectorAll('tr[data-pid]').forEach((tr) => { const p = prods.find((x) => x.id === Number(tr.dataset.pid)); tr.querySelectorAll('[data-k]').forEach((i) => { const k = i.dataset.k; const v = i.value.trim(); if (k === 'factor_compra' || k === 'factor_venta') { p[`_${k}`] = v; p[k] = v === '' ? null : (U.parseNumeroAR(v) ?? p[k]); } else p[k] = v; }); });
      pintarU();
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try {
          for (const tr of box.querySelectorAll('tr[data-pid]')) { const d = {}; tr.querySelectorAll('[data-k]').forEach((i) => { d[i.dataset.k] = i.value.trim(); }); await INV.put(`/pedidos/productos/${tr.dataset.pid}`, d); }
          dlg.cerrar(); showToast('Productos y unidades guardados', 'success'); await cargar();
        } catch (e) { dlg.error(e.message); }
      }));
    }

    cont.innerHTML = PY.esqueleto('lista', 6);
    await cargar();
  };
})();
