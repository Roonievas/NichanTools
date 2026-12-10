// ---------------------------------------------------------------------
// Módulo Proyección: vistas Trailers, Publicidades, Trailers por disco y
// Contenido de servidores.
// ---------------------------------------------------------------------
(() => {
  const { U, S, ic, h, chip, num, fecha } = PY;
  const lista = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);
  const nombreComplejo = (id) => (S.meta.todos.find((c) => c.id === Number(id)) || {}).name || 'otro complejo';

  // =====================================================================
  // Trailers y duraciones
  // =====================================================================
  const FORMATOS = [['2D|sub', '2D · Subt.'], ['2D|dob', '2D · Dob.'], ['2D|', '2D'], ['3D|sub', '3D · Subt.'], ['3D|dob', '3D · Dob.'], ['3D|', '3D']];
  const FILTROS = [['', 'Todos'], ['2d', '2D'], ['3d', '3D'], ['sub', 'Subtitulado'], ['dob', 'Doblado'], ['mes', 'Cargados este mes']];

  function formTrailer(c) {
    return `
      <div class="field"><label for="trDcp">Nombre del DCP</label><input id="trDcp" class="upper-input" autocomplete="off" spellcheck="false" placeholder="NOCHEESTR_TLR-2_F_ES-XX_51_2K" /></div>
      <div class="field"><label for="trTit">Título para mostrar</label><input id="trTit" autocomplete="off" placeholder="Noche estrellada – Trailer 2" /></div>
      <div class="py-grid2"><div class="field"><label for="trDur">Duración</label><input id="trDur" inputmode="numeric" autocomplete="off" placeholder="2:14" /></div>
      <div class="field"><label for="trFmt">Formato</label><select id="trFmt">${FORMATOS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div></div>
      <p class="py-detect none" id="trDet" aria-live="polite">Pegá el DCP y se completa solo lo que se pueda leer.</p>
      <button type="button" class="btn py-cta block" id="trGuardar">Guardar en ${h(c.name)}</button>`;
  }
  // Conecta el formulario: detección al escribir, sugerencia si el DCP ya
  // existe en otro complejo, y guardado.
  function conectarFormTrailer(root, c, alGuardar, error) {
    const dcp = root.querySelector('#trDcp'); const tit = root.querySelector('#trTit'); const dur = root.querySelector('#trDur'); const fmt = root.querySelector('#trFmt'); const det = root.querySelector('#trDet'); const btn = root.querySelector('#trGuardar');
    let tocoFmt = false; let turno = 0; let existente = null;
    fmt.addEventListener('change', () => { tocoFmt = true; });
    const revisar = debounce(async () => {
      const valor = U.normDcp(dcp.value); const mio = ++turno;
      existente = null; tit.disabled = false; btn.textContent = `Guardar en ${c.name}`;
      if (!valor) { det.className = 'py-detect none'; det.textContent = 'Pegá el DCP y se completa solo lo que se pueda leer.'; return; }
      const p = U.parseDcp(valor);
      if (!tocoFmt) fmt.value = `${p.dimension || '2D'}|${p.version || ''}`;
      det.className = p.detectado.length ? 'py-detect' : 'py-detect none';
      det.innerHTML = p.detectado.length ? `${ic('check')}<span>Detectado: ${h(p.detectado.join(' · '))}</span>` : 'No se pudo leer nada del nombre. Completá el formato a mano.';
      try {
        const r = await PY.get(`/trailers/sugerir?dcp=${encodeURIComponent(valor)}`);
        if (mio !== turno || !r.existe) return;
        existente = r.trailer;
        const aca = r.trailer.complejos.includes(c.id);
        tit.value = r.trailer.titulo; tit.disabled = true;
        if (r.trailer.duracion_seg != null && !dur.value) dur.value = U.fmtDuracion(r.trailer.duracion_seg);
        fmt.value = `${r.trailer.dimension || '2D'}|${r.trailer.version || ''}`;
        det.className = 'py-detect dup';
        det.innerHTML = `${ic('info')}<span>${aca ? `Ya está cargado en ${h(c.name)}.` : `Ya lo cargó ${h(lista(r.trailer.complejos.map(nombreComplejo)))}: solo se suma a ${h(c.name)}, sin cargarlo de nuevo.`}</span>`;
        btn.textContent = aca ? `Ya está en ${c.name}` : `Sumar a ${c.name}`;
      } catch { /* la sugerencia es una ayuda: si falla, se puede guardar igual */ }
    }, 220);
    dcp.addEventListener('input', revisar);
    const guardar = () => PY.ocupado(btn, async () => {
      error('');
      const [dimension, version] = fmt.value.split('|');
      try {
        const r = await PY.post('/trailers', { sucursal_id: c.id, dcp: dcp.value, titulo: tit.value, duracion: dur.value, dimension, version });
        showToast(r.creado ? `Trailer cargado en ${c.name}` : `Trailer sumado a ${c.name}`, 'success');
        dcp.value = ''; tit.value = ''; dur.value = ''; tit.disabled = false; tocoFmt = false; revisar();
        alGuardar();
        dcp.focus();
      } catch (e) { error(e.message); }
    });
    btn.addEventListener('click', guardar);
    [dcp, tit, dur].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); guardar(); } }));
  }

  PY.vistas.trailers = async ({ cont }) => {
    const c = PY.complejo(); const p = PY.puede();
    const q0 = new URLSearchParams(location.search);
    const st = { q: q0.get('q') || '', filtro: '', items: [], total: 0, aviso: null, turno: 0, enComplejo: null, todos: q0.get('todos') === '1' };
    PY.encabezado({ migas: 'Proyección › Contenido', titulo: 'Trailers y duraciones' });
    const puedeCargar = p.editar && c;
    if (puedeCargar) document.getElementById('pyRoot').classList.add('py-has-fab');
    cont.innerHTML = `
      <div class="${puedeCargar ? 'py-with-side' : ''}">
        <div>
          <div class="py-search" id="trBuscar">${ic('search')}<input type="search" id="trQ" placeholder="Buscar por título o nombre de DCP" aria-label="Buscar trailers" autocomplete="off" value="${h(st.q)}" /><span class="py-spin"></span></div>
          ${c ? `<label class="py-todos"><input type="checkbox" id="trTodos" ${st.todos ? 'checked' : ''} /><span>Buscar en todos los complejos</span><small>Solo para consultar: cargar y editar sigue siendo en ${h(c.name)}.</small></label>` : ''}
          <div class="py-filters" role="group" aria-label="Filtros rápidos">${FILTROS.map(([v, l]) => `<button type="button" class="py-filter" data-f="${v}" aria-pressed="${v === ''}">${l}</button>`).join('')}</div>
          <div id="trAviso"></div>
          <div id="trLista">${PY.esqueleto('lista', 6)}</div>
        </div>
        ${puedeCargar ? `<aside class="py-card py-side"><h2>Cargar trailer</h2><p>Pegá el nombre del DCP: la app completa formato e idioma sola.</p>${formTrailer(c)}<p class="py-err" id="trErr" role="alert"></p><button type="button" class="py-dashed" id="trVarios">Cargar varios (lista o Excel)</button></aside>` : ''}
      </div>
      ${puedeCargar ? `<button type="button" class="py-fab" id="trFab">${ic('plus')}Cargar trailer</button>` : ''}`;
    const listaEl = cont.querySelector('#trLista'); const avisoEl = cont.querySelector('#trAviso'); const buscador = cont.querySelector('#trBuscar');

    function sigs(t) {
      return `<div class="py-sigs">${S.meta.todos.map((x) => { const si = t.complejos.includes(x.id); return `<span class="py-sig ${si ? 'si' : ''} ${c && x.id === c.id ? 'actual' : ''}" title="${h(x.name)}: ${si ? 'lo tiene' : 'no lo tiene'}">${h(x.sigla)}<span class="py-sr"> ${si ? 'lo tiene' : 'no lo tiene'}</span></span>`; }).join('')}</div>`;
    }
    function pintar() {
      avisoEl.innerHTML = '';
      if (st.aviso && c) {
        const propio = st.aviso.tienen.map((id) => S.meta.complejos.find((x) => x.id === id)).find(Boolean);
        avisoEl.innerHTML = `<div class="py-notice" role="status">${ic('info')}<p><strong>«${h(st.aviso.titulo)}» no está en ${h(c.name)}.</strong> ${st.aviso.tienen.length === 1 ? 'Lo tiene' : 'Lo tienen'} <strong>${h(lista(st.aviso.tienen.map(nombreComplejo)))}</strong>.</p>${propio ? `<button type="button" class="btn" id="trVerEn">Ver en ${h(propio.name)}</button>` : ''}</div>`;
        const b = avisoEl.querySelector('#trVerEn');
        if (b) b.addEventListener('click', () => PY.ir('trailers', { sid: propio.id, params: { q: st.q } }));
      }
      if (!st.items.length) {
        const sinNada = !st.q && !st.filtro;
        listaEl.innerHTML = sinNada
          ? PY.vacio({ icono: 'play', titulo: c && !st.todos ? `Todavía no hay trailers cargados en ${c.name}` : 'Todavía no hay trailers cargados en ningún complejo', texto: 'Cargá el primero pegando el nombre del DCP. Si otro complejo ya lo cargó, solo se suma al tuyo.', accion: puedeCargar ? { id: 'cargar', texto: 'Cargar trailer' } : null })
          : PY.vacio({ icono: 'search', titulo: 'Ningún trailer coincide', texto: st.q ? `No hay resultados para «${st.q}»${c ? ' en ningún complejo' : ''}. Probá con otra parte del título o del DCP.` : 'Ningún trailer cumple ese filtro.' });
        const b = listaEl.querySelector('[data-accion="cargar"]'); if (b) b.addEventListener('click', abrirCarga);
        return;
      }
      listaEl.innerHTML = `<div class="py-card py-tablewrap"><table class="py-table cards"><thead><tr><th>Trailer</th><th>Duración</th><th>Formato</th><th>Disponible en</th><th>Cargado</th></tr></thead><tbody>${st.items.map((t) => `
        <tr class="click" data-id="${t.id}" tabindex="0" role="button" aria-label="Ver ${h(t.titulo)}">
          <td><div class="t1">${h(t.titulo)}</div><div class="t2">${h(t.dcp)}</div></td>
          <td class="inl" data-l="Duración"><span class="num">${U.fmtDuracion(t.duracion_seg)}</span></td>
          <td class="inl" data-l="Formato"><span class="py-chip plain neutral">${h(t.formato)}</span></td>
          <td data-l="Disponible en">${sigs(t)}</td>
          <td data-l="Cargado"><span style="color:var(--muted);font-size:var(--fs-sm)">${t.cargado ? `${h(nombreComplejo(t.cargado.sucursal_id))} · ${fecha(t.cargado.fecha)}` : '—'}</span></td>
        </tr>`).join('')}</tbody></table></div>
        <div class="py-more"><span class="note" style="margin:0 12px 0 0;align-self:center">${st.items.length} de ${num(st.total)}</span>${st.items.length < st.total ? '<button type="button" class="btn secondary" id="trMas">Cargar más</button>' : ''}</div>`;
      listaEl.querySelectorAll('tr.click').forEach((tr) => { const abrir = () => detalle(Number(tr.dataset.id)); tr.addEventListener('click', abrir); });
      const mas = listaEl.querySelector('#trMas'); if (mas) mas.addEventListener('click', () => PY.ocupado(mas, () => buscar(true), 'Cargando…'));
    }
    async function buscar(mas = false) {
      const mio = ++st.turno;
      buscador.classList.add('busy');
      try {
        const r = await PY.get(`/trailers?sucursal_id=${S.sid}&q=${encodeURIComponent(st.q)}&filtro=${st.filtro}&limit=50&offset=${mas ? st.items.length : 0}${st.todos && c ? '&todos=1' : ''}`);
        if (mio !== st.turno) return;
        st.items = mas ? [...st.items, ...r.items] : r.items; st.total = r.total; st.aviso = r.aviso; st.enComplejo = r.en_complejo;
        pintar();
      } catch (e) {
        if (mio === st.turno) listaEl.innerHTML = PY.errorHtml(e);
      } finally { if (mio === st.turno) buscador.classList.remove('busy'); }
    }
    const inp = cont.querySelector('#trQ');
    inp.addEventListener('input', debounce(() => { st.q = inp.value.trim(); PY.url({ q: st.q, todos: st.todos ? '1' : '' }); buscar(); }, 240));
    const chkTodos = cont.querySelector('#trTodos');
    if (chkTodos) chkTodos.addEventListener('change', () => { st.todos = chkTodos.checked; PY.url({ q: st.q, todos: st.todos ? '1' : '' }); buscar(); });
    cont.querySelectorAll('.py-filter').forEach((b) => b.addEventListener('click', () => {
      st.filtro = b.dataset.f;
      cont.querySelectorAll('.py-filter').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      buscar();
    }));

    function abrirCarga() {
      if (matchMedia('(min-width: 1101px)').matches) { cont.querySelector('#trDcp').focus(); return; }
      const dlg = PY.dialogo({ titulo: 'Cargar trailer', sub: 'Pegá el nombre del DCP: la app completa formato e idioma sola.', cuerpo: `${formTrailer(c)}<button type="button" class="py-dashed" id="trVarios2">Cargar varios (lista o Excel)</button>` });
      conectarFormTrailer(dlg.el, c, () => buscar(), dlg.error);
      dlg.el.querySelector('#trVarios2').addEventListener('click', () => { dlg.cerrar(); varios(); });
    }
    function varios() {
      const dlg = PY.dialogo({
        titulo: 'Cargar varios trailers', sub: `${c.name}. Un trailer por línea.`, ancho: true,
        cuerpo: `<div class="field"><label for="trTxt">Pegá la lista</label><textarea id="trTxt" rows="8" spellcheck="false" placeholder="NOCHEESTR_TLR-2_F_ES-XX_51_2K; Noche estrellada – Trailer 2; 2:14&#10;NOCHVER_TLR_S_ES-XX_51_4K 1:48"></textarea><span class="hint">Formato de cada línea: DCP, o «DCP duración», o «DCP; título; duración».</span></div>
          <button type="button" class="py-dashed" id="trXls">${ic('upload')} O elegí un Excel con columnas DCP, TÍTULO y DURACIÓN</button><div id="trPrev"></div>`,
        acciones: '<button type="button" class="btn secondary" id="trPrevBtn">Ver vista previa</button><button type="button" class="btn py-cta" data-ok disabled>Cargar</button>',
      });
      let cuerpo = null;
      const ok = dlg.el.querySelector('[data-ok]');
      const ACC = { crear: 'Se carga', sumar: 'Ya existe: se suma a este complejo', ya_esta: 'Ya está en este complejo', omitir: 'No se carga' };
      const mostrar = (r) => {
        dlg.el.querySelector('#trPrev').innerHTML = `<p class="note" style="margin:12px 0 0"><strong>${r.resumen.crear}</strong> nuevos, <strong>${r.resumen.sumar}</strong> que ya existen y se suman, ${r.resumen.ya_esta} que ya están, ${r.resumen.omitir} sin cargar.</p><div class="py-prev"><table><thead><tr><th>DCP</th><th>Título</th><th>Duración</th><th>Qué se hace</th></tr></thead><tbody>${r.filas.map((f) => `<tr class="${f.accion === 'omitir' || f.accion === 'ya_esta' ? 'omitir' : ''}"><td>${h(f.dcp)}</td><td>${h(f.titulo || '—')}</td><td>${U.fmtDuracion(f.duracion)}</td><td>${ACC[f.accion]}${f.accion === 'omitir' && f.problema ? `: ${h(f.problema)}` : ''}</td></tr>`).join('')}</tbody></table></div>`;
        ok.disabled = !(r.resumen.crear + r.resumen.sumar);
        ok.textContent = `Cargar ${r.resumen.crear + r.resumen.sumar}`;
      };
      const previa = async (body) => { dlg.error(''); try { const r = await PY.post('/trailers/lote', { sucursal_id: c.id, ...body }); cuerpo = body; mostrar(r); } catch (e) { dlg.error(e.message); } };
      dlg.el.querySelector('#trPrevBtn').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, () => previa({ texto: dlg.el.querySelector('#trTxt').value }), 'Leyendo…'));
      dlg.el.querySelector('#trXls').addEventListener('click', async () => { const f = await PY.elegirArchivo(); if (f) await previa({ data: await PY.archivoBase64(f), nombre: f.name }); });
      ok.addEventListener('click', () => PY.ocupado(ok, async () => {
        try { const r = await PY.post('/trailers/lote', { sucursal_id: c.id, ...cuerpo, confirmar: true }); dlg.cerrar(); showToast(`Cargados: ${r.creados} nuevos y ${r.sumados} sumados a ${c.name}`, 'success'); buscar(); } catch (e) { dlg.error(e.message); }
      }, 'Cargando…'));
    }

    async function detalle(id) {
      const pn = PY.panel({ titulo: 'Trailer', cuerpo: PY.esqueleto('lista', 3) });
      const body = pn.el.querySelector('.py-body');
      let d;
      try { d = await PY.get(`/trailers/${id}`); } catch (e) { body.innerHTML = PY.errorHtml(e); return; }
      const t = d.trailer;
      const mio = c && d.complejos.some((x) => Number(x.sucursal_id) === c.id);
      const editable = p.editar && (p.global || d.complejos.some((x) => S.meta.complejos.some((y) => y.id === Number(x.sucursal_id))));
      pn.el.querySelector('.drawer-header h2').textContent = t.titulo;
      body.innerHTML = `
        <p class="t2" style="font-family:ui-monospace,Consolas,monospace;font-size:var(--fs-sm);overflow-wrap:anywhere;color:var(--muted);margin:0 0 12px">${h(t.dcp)}</p>
        <div class="py-chips"><span class="py-chip plain neutral">${ic('clock')}${U.fmtDuracion(t.duracion_seg)}</span><span class="py-chip plain neutral">${h(t.formato)}</span>${t.detectado.map((x) => `<span class="py-chip plain neutral">${h(x)}</span>`).join('')}</div>
        <div class="drawer-section"><h3>Disponible en</h3><ol class="py-tl">${d.complejos.map((x) => `<li><time>${fecha(x.fecha)}</time><span>${h(x.sucursal)}<small>${x.por ? `Lo cargó ${h(x.por)}` : ''}${x.disco_codigo ? `${x.por ? ' · ' : ''}Llegó en el disco ${h(x.disco_codigo)}${x.disco_descripcion ? ` (${h(x.disco_descripcion)})` : ''}` : ''}</small></span></li>`).join('')}</ol></div>
        ${d.discos.length ? `<div class="drawer-section"><h3>Discos en los que llegó</h3><ol class="py-tl">${d.discos.map((x) => `<li><time>${fecha(x.fecha_ingreso)}</time><span>Disco ${h(x.codigo)} · ${h(x.sucursal)}<small>${x.estado === 'si' ? 'Se descargó' : x.estado === 'no' ? 'No se descargó' : 'Pendiente'}</small></span></li>`).join('')}</ol></div>` : ''}
        ${editable ? `<div class="drawer-section"><h3>Corregir</h3>
          <div class="field"><label for="tdTit">Título para mostrar</label><input id="tdTit" value="${h(t.titulo)}" /></div>
          <div class="py-grid2"><div class="field"><label for="tdDur">Duración</label><input id="tdDur" inputmode="numeric" value="${t.duracion_seg != null ? U.fmtDuracion(t.duracion_seg) : ''}" placeholder="2:14" /></div><div class="field"><label for="tdFmt">Formato</label><select id="tdFmt">${FORMATOS.map(([v, l]) => `<option value="${v}" ${v === `${t.dimension || '2D'}|${t.version || ''}` ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
          <p class="py-err" role="alert"></p>
          <div class="py-detail-foot" style="justify-content:space-between">${mio ? `<button type="button" class="btn danger secondary" id="tdQuitar">Quitar de ${h(c.name)}</button>` : '<span></span>'}<button type="button" class="btn" id="tdGuardar">Guardar cambios</button></div></div>` : ''}`;
      const err = (m) => { body.querySelector('.py-err').textContent = m || ''; };
      const bg = body.querySelector('#tdGuardar');
      if (bg) bg.addEventListener('click', () => PY.ocupado(bg, async () => {
        const [dimension, version] = body.querySelector('#tdFmt').value.split('|');
        try { await PY.patch(`/trailers/${id}`, { titulo: body.querySelector('#tdTit').value, duracion: body.querySelector('#tdDur').value, dimension, version }); pn.cerrar(); showToast('Cambios guardados', 'success'); buscar(); } catch (e) { err(e.message); }
      }));
      const bq = body.querySelector('#tdQuitar');
      if (bq) bq.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: `¿Quitar «${t.titulo}» de ${c.name}?`, message: d.complejos.length > 1 ? 'Los otros complejos que lo tienen lo conservan.' : 'Ningún otro complejo lo tiene: se borra del catálogo.', confirmText: 'Quitar', danger: true });
        if (!ok) return;
        try { await PY.del(`/trailers/${id}/complejos/${c.id}`); pn.cerrar(); showToast(`Trailer quitado de ${c.name}`, 'success'); buscar(); } catch (e) { err(e.message); }
      });
    }

    if (puedeCargar) {
      conectarFormTrailer(cont.querySelector('.py-side'), c, () => buscar(), (m) => { cont.querySelector('#trErr').textContent = m || ''; });
      cont.querySelector('#trVarios').addEventListener('click', varios);
      cont.querySelector('#trFab').addEventListener('click', abrirCarga);
    }
    await buscar();
  };

  // =====================================================================
  // Publicidades
  // =====================================================================
  const PUB_BARRA = { vencida: 'bad', por_vencer: 'warn', vigente: '', programada: 'blue' };
  const maxPub = () => (S.meta.config && S.meta.config.pub_max_seg) || 15;
  const chipExcede = (pb) => (pb.excede ? `<span class="py-chip solid-bad">${ic('alert')}${pb.duracion_seg}" · excede ${maxPub()}"</span>` : '');
  function chipPub(pb) {
    if (pb.retirada) return chip('neutral', 'Retirada de la playlist', 'check');
    if (pb.estado === 'vencida') return chip('solid-bad', pb.texto, 'alert');
    if (pb.estado === 'por_vencer') return chip('warn', pb.texto, 'triangle');
    if (pb.estado === 'programada') return chip('info', pb.texto, 'calendar');
    return chip('ok', pb.texto, 'check');
  }
  function dondePub(pb, c) {
    const mio = c ? pb.complejos.find((x) => x.sucursal_id === c.id) : null;
    const salas = (x) => (x && x.salas ? `${x.salas.length === 1 ? 'Sala' : 'Salas'} ${lista(x.salas.map(String))}` : 'Todas las salas');
    const donde = pb.complejos.length === 1 ? pb.complejos[0].sucursal : (pb.complejos.length === S.meta.todos.length ? `${pb.complejos.length} complejos` : lista(pb.complejos.map((x) => x.sucursal)));
    return [pb.anunciante, salas(mio || (pb.complejos.length === 1 ? pb.complejos[0] : null)), donde].filter(Boolean).join(' · ');
  }

  PY.vistas.publicidades = async ({ cont }) => {
    const c = PY.complejo(); const p = PY.puede();
    const st = { q: '', estado: new URLSearchParams(location.search).get('estado') || '', anunciante: '', turno: 0, data: null };
    PY.encabezado({ migas: 'Proyección', titulo: 'Publicidades', acciones: `${p.config_general ? `<button type="button" class="btn secondary" id="pbMax">${ic('gear')}Máximo: ${maxPub()}"</button>` : ''}${p.editar ? `<button type="button" class="btn py-cta" id="pbNueva">${ic('plus')}Nueva publicidad</button>` : ''}` });
    cont.innerHTML = `<div id="pbCont"><div class="py-counters cinco">${Array.from({ length: 5 }, () => '<div class="py-skel" style="height:78px"></div>').join('')}</div>${PY.esqueleto('lista', 5)}</div>`;
    const box = cont.querySelector('#pbCont');
    let armado = false;

    function armar() {
      box.innerHTML = `
        <div class="py-counters cinco" role="group" aria-label="Filtrar por estado">
          <button type="button" class="py-counter" data-e=""><span>Todas</span><b data-n="todas">0</b></button>
          <button type="button" class="py-counter ok" data-e="vigentes"><span>${ic('check')}Vigentes</span><b data-n="vigentes">0</b></button>
          <button type="button" class="py-counter warn" data-e="por_vencer"><span>${ic('triangle')}Vencen en 7 días o menos</span><b data-n="por_vencer">0</b></button>
          <button type="button" class="py-counter bad" data-e="vencidas"><span>${ic('x')}Vencidas</span><b data-n="vencidas">0</b></button>
          <button type="button" class="py-counter excede" data-e="exceden"><span>${ic('alert')}<i data-maxlabel style="font-style:normal">Exceden ${maxPub()}"</i></span><b data-n="exceden">0</b></button>
        </div>
        <div class="py-rowbar"><div class="py-search sm">${ic('search')}<input type="search" id="pbQ" placeholder="Buscar publicidad o anunciante" aria-label="Buscar publicidades" autocomplete="off" /><span class="py-spin"></span></div>
          <select id="pbAn" aria-label="Filtrar por anunciante"><option value="">Todos los anunciantes</option></select></div>
        <div id="pbLista"></div>
        <p class="py-footnote py-card pad" style="align-items:center;border-style:dashed;box-shadow:none">${ic('bell')}<span>Aviso automático: 7 días antes del vencimiento (en la app) y cuando vence (una notificación a proyeccionistas, supervisores y gerencia del complejo). Al marcarla retirada de la playlist deja de avisar.</span></p>`;
      box.querySelectorAll('.py-counter').forEach((b) => b.addEventListener('click', () => { st.estado = b.dataset.e; PY.url({ estado: st.estado }); cargar(); }));
      const inp = box.querySelector('#pbQ');
      inp.addEventListener('input', debounce(() => { st.q = inp.value.trim(); cargar(); }, 220));
      box.querySelector('#pbAn').addEventListener('change', (e) => { st.anunciante = e.target.value; cargar(); });
      armado = true;
    }
    async function cargar() {
      const mio = ++st.turno;
      const r = await PY.get(`/publicidades?sucursal_id=${S.sid}&q=${encodeURIComponent(st.q)}&estado=${st.estado}&anunciante=${encodeURIComponent(st.anunciante)}`);
      if (mio !== st.turno) return;
      st.data = r;
      if (!armado) armar();
      S.meta.config = { ...(S.meta.config || {}), pub_max_seg: r.max_seg };
      for (const k of ['todas', 'vigentes', 'por_vencer', 'vencidas', 'exceden']) box.querySelector(`[data-n="${k}"]`).textContent = r.contadores[k];
      box.querySelector('[data-maxlabel]').textContent = `Exceden ${r.max_seg}"`;
      box.querySelector('.py-counter.excede').classList.toggle('cero', !r.contadores.exceden);
      box.querySelector('.py-counter.bad').classList.toggle('cero', !r.contadores.vencidas);
      box.querySelectorAll('.py-counter').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.e === st.estado)));
      const sel = box.querySelector('#pbAn');
      sel.innerHTML = `<option value="">Todos los anunciantes</option>${r.anunciantes.map((a) => `<option ${a === st.anunciante ? 'selected' : ''}>${h(a)}</option>`).join('')}`;
      const el = box.querySelector('#pbLista');
      if (!r.items.length) {
        const sinNada = !st.q && !st.estado && !st.anunciante;
        el.innerHTML = sinNada
          ? PY.vacio({ icono: 'megaphone', titulo: c ? `Todavía no hay publicidades cargadas en ${c.name}` : 'Todavía no hay publicidades cargadas', texto: 'Cargá cada publicidad con su vigencia: la app avisa antes de que venza.', accion: p.editar ? { id: 'nueva', texto: 'Nueva publicidad' } : null })
          : PY.vacio({ icono: 'search', titulo: 'Ninguna publicidad coincide', texto: 'Probá con otro filtro o con otra búsqueda.' });
        const b = el.querySelector('[data-accion="nueva"]'); if (b) b.addEventListener('click', () => formulario(null));
        return;
      }
      el.innerHTML = `<div class="py-pubs">${r.items.map((pb) => `
        <button type="button" class="py-pub ${pb.retirada ? 'retirada' : pb.estado} ${pb.excede ? 'excede' : ''}" data-id="${pb.id}">
          <span class="py-dur">${pb.duracion_seg != null ? `${pb.duracion_seg}"` : '—'}</span>
          <span class="py-pub-name"><b>${h(pb.nombre)}</b><small>${h(dondePub(pb, c))}</small></span>
          <span class="py-vig"><span class="py-vig-dates"><span>${fecha(pb.desde)}</span><span>${fecha(pb.hasta)}</span></span>${PY.barra(pb.avance * 100, pb.retirada ? 'gris' : PUB_BARRA[pb.estado])}</span>
          <span class="py-pub-chips">${chipExcede(pb)}${chipPub(pb)}</span>
        </button>`).join('')}</div>`;
      el.querySelectorAll('.py-pub').forEach((b) => b.addEventListener('click', () => detalle(Number(b.dataset.id))));
    }

    function formulario(pb) {
      const mios = S.meta.complejos;
      const marcados = new Map((pb ? pb.complejos : (c ? [{ sucursal_id: c.id, salas: null }] : [])).map((x) => [x.sucursal_id, x.salas]));
      const dlg = PY.dialogo({
        titulo: pb ? 'Editar publicidad' : 'Nueva publicidad', ancho: true,
        cuerpo: `
          <div class="py-grid2"><div class="field"><label for="pfNom">Nombre</label><input id="pfNom" value="${pb ? h(pb.nombre) : ''}" placeholder="Spot gaseosa verano" /></div>
          <div class="field"><label for="pfAn">Anunciante</label><input id="pfAn" list="pfAnL" value="${pb && pb.anunciante ? h(pb.anunciante) : ''}" /><datalist id="pfAnL">${(st.data ? st.data.anunciantes : []).map((a) => `<option value="${h(a)}">`).join('')}</datalist></div></div>
          <div class="py-grid3"><div class="field"><label for="pfDur">Duración (segundos)</label><input id="pfDur" list="pfDurL" inputmode="numeric" value="${pb && pb.duracion_seg != null ? pb.duracion_seg : ''}" placeholder="30" /><datalist id="pfDurL"><option value="15"><option value="20"><option value="30"><option value="45"><option value="60"></datalist><span class="hint">Se acepta 15, 0:15 o 15". Máximo permitido: ${maxPub()}".</span></div>
          <div class="field"><label for="pfDesde">Inicio de vigencia</label><input type="date" id="pfDesde" value="${pb ? pb.desde : PY.hoy()}" /></div>
          <div class="field"><label for="pfHasta">Fin de vigencia</label><input type="date" id="pfHasta" value="${pb ? pb.hasta : ''}" /></div></div>
          <div class="field"><span class="label">Dónde se exhibe</span>
            ${mios.length > 1 ? '<button type="button" class="py-link" id="pfTodos" style="align-self:flex-start;margin-bottom:6px">Marcar todos los complejos</button>' : ''}
            <div class="py-complejos">${mios.map((x) => { const on = marcados.has(x.id); const salas = marcados.get(x.id); return `<div class="py-complejo-row"><label><input type="checkbox" data-suc="${x.id}" ${on ? 'checked' : ''} />${h(x.name)}</label><div class="py-salas-pick" ${on ? '' : 'hidden'}>${x.salas.filter((s) => s.activa).map((s) => `<label><input type="checkbox" data-sala="${s.numero}" ${!salas || salas.includes(s.numero) ? 'checked' : ''} />${h(s.nombre)}</label>`).join('') || '<span class="hint">Este complejo no tiene salas cargadas.</span>'}</div></div>`; }).join('')}</div></div>
          <div class="field"><label for="pfDcp">Archivo o DCP</label><input id="pfDcp" value="${pb && pb.dcp ? h(pb.dcp) : ''}" spellcheck="false" /></div>
          <div class="field"><label for="pfObs">Observaciones</label><textarea id="pfObs" rows="2">${pb && pb.observaciones ? h(pb.observaciones) : ''}</textarea></div>
          <p class="py-warnbox" id="pfExcede" role="status" hidden>${ic('alert')}<span>Esta publicidad excede los ${maxPub()} segundos permitidos. Se puede guardar igual: queda marcada en rojo para que Dirección la vea.</span></p>`,
        acciones: `<button type="button" class="btn py-cta" data-ok>${pb ? 'Guardar cambios' : 'Guardar publicidad'}</button>`,
      });
      const durIn = dlg.el.querySelector('#pfDur');
      const avisarDur = () => { const seg = U.parseDuracion(durIn.value); dlg.el.querySelector('#pfExcede').hidden = !(seg !== null && seg > maxPub()); };
      durIn.addEventListener('input', avisarDur); avisarDur();
      dlg.el.querySelectorAll('[data-suc]').forEach((cb) => cb.addEventListener('change', () => { cb.closest('.py-complejo-row').querySelector('.py-salas-pick').hidden = !cb.checked; }));
      const bt = dlg.el.querySelector('#pfTodos');
      if (bt) bt.addEventListener('click', () => dlg.el.querySelectorAll('[data-suc]').forEach((cb) => { cb.checked = true; cb.dispatchEvent(new Event('change')); }));
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const complejos = [...dlg.el.querySelectorAll('[data-suc]:checked')].map((cb) => ({ sucursal_id: Number(cb.dataset.suc), salas: [...cb.closest('.py-complejo-row').querySelectorAll('[data-sala]:checked')].map((s) => Number(s.dataset.sala)) }));
        const body = { nombre: dlg.el.querySelector('#pfNom').value, anunciante: dlg.el.querySelector('#pfAn').value, duracion: dlg.el.querySelector('#pfDur').value, desde: dlg.el.querySelector('#pfDesde').value, hasta: dlg.el.querySelector('#pfHasta').value, dcp: dlg.el.querySelector('#pfDcp').value, observaciones: dlg.el.querySelector('#pfObs').value, complejos };
        try {
          const r = pb ? await PY.patch(`/publicidades/${pb.id}`, body) : await PY.post('/publicidades', body);
          dlg.cerrar();
          if (r.excede) showToast(`Guardada. Esta publicidad excede los ${r.max_seg} segundos permitidos.`, 'error', 9000);
          else showToast(pb ? 'Cambios guardados' : 'Publicidad guardada', 'success');
          cargar();
        } catch (e) { dlg.error(e.message); }
      }));
    }

    async function detalle(id) {
      const pn = PY.panel({ titulo: 'Publicidad', cuerpo: PY.esqueleto('lista', 3) });
      const body = pn.el.querySelector('.py-body');
      let d;
      try { d = await PY.get(`/publicidades/${id}`); } catch (e) { body.innerHTML = PY.errorHtml(e); return; }
      const pb = d.publicidad;
      const enLista = (st.data.items.find((x) => x.id === id)) || { ...pb, retirada: false, dias: 0 };
      pn.el.querySelector('.drawer-header h2').textContent = pb.nombre;
      body.innerHTML = `
        <div class="py-chips" style="margin-bottom:12px">${chipExcede(pb)}${chipPub({ ...enLista, estado: pb.estado, texto: pb.texto })}${pb.duracion_seg != null ? `<span class="py-chip plain neutral">${ic('clock')}${pb.duracion_seg}"</span>` : ''}</div>
        <div class="py-vig-dates"><span>${fecha(pb.desde)}</span><span>${fecha(pb.hasta)}</span></div>${PY.barra(pb.avance * 100, PUB_BARRA[pb.estado])}
        <dl class="py-dl" style="margin-top:16px"><dt>Anunciante</dt><dd>${h(pb.anunciante || '—')}</dd><dt>Archivo o DCP</dt><dd>${h(pb.dcp || '—')}</dd><dt>Observaciones</dt><dd>${h(pb.observaciones || '—')}</dd><dt>La cargó</dt><dd>${h(pb.cargada_por || '—')}</dd></dl>
        <div class="drawer-section"><h3>Dónde se exhibe</h3><div class="py-conts">${pb.complejos.map((x) => {
          const propio = S.meta.complejos.some((y) => y.id === x.sucursal_id);
          return `<div class="py-cont ${x.retirada_fecha ? 'borrado' : ''}"><div class="py-cont-txt"><b style="text-decoration:none;color:var(--text)">${h(x.sucursal)}</b><small>${x.salas ? `${x.salas.length === 1 ? 'Sala' : 'Salas'} ${lista(x.salas.map(String))}` : 'Todas las salas'}${x.retirada_fecha ? ` · Retirada de la playlist el ${fecha(x.retirada_fecha)}${x.retirada_por ? ` por ${h(x.retirada_por)}` : ''}` : ''}</small></div>${p.editar && propio ? `<button type="button" class="btn secondary small" data-ret="${x.sucursal_id}" data-des="${x.retirada_fecha ? 1 : 0}">${x.retirada_fecha ? 'Volvió a la playlist' : 'Marcar retirada'}</button>` : ''}</div>`;
        }).join('')}</div></div>
        <div class="drawer-section"><h3>Historial</h3><ol class="py-tl">${d.historial.map((x) => `<li><time>${PY.fechaDe(x.created_at)}</time><span>${h(x.detalle)}<small>${h(x.por || '')}</small></span></li>`).join('')}</ol></div>
        <p class="py-err" role="alert"></p>
        ${d.puede_editar && p.editar ? `<div class="py-detail-foot" style="justify-content:space-between"><button type="button" class="btn danger secondary" id="pdBorrar">${ic('trash')}Borrar</button><button type="button" class="btn" id="pdEditar">${ic('edit')}Editar</button></div>` : (p.editar ? '<p class="note">Esta publicidad se exhibe también en otros complejos: solo la puede editar Dirección.</p>' : '')}`;
      body.querySelectorAll('[data-ret]').forEach((b) => b.addEventListener('click', () => PY.ocupado(b, async () => {
        try { await PY.post(`/publicidades/${id}/retirar`, { sucursal_id: Number(b.dataset.ret), deshacer: b.dataset.des === '1' }); pn.cerrar(); showToast(b.dataset.des === '1' ? 'Volvió a la playlist' : 'Marcada como retirada de la playlist', 'success'); cargar(); } catch (e) { body.querySelector('.py-err').textContent = e.message; }
      })));
      const be = body.querySelector('#pdEditar'); if (be) be.addEventListener('click', () => { pn.cerrar(); formulario(pb); });
      const bb = body.querySelector('#pdBorrar');
      if (bb) bb.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: `¿Borrar «${pb.nombre}»?`, message: 'Se borra de todos los complejos donde se exhibe. No se puede deshacer.', confirmText: 'Borrar', danger: true });
        if (!ok) return;
        try { await PY.del(`/publicidades/${id}`); pn.cerrar(); showToast('Publicidad borrada', 'success'); cargar(); } catch (e) { body.querySelector('.py-err').textContent = e.message; }
      });
    }

    const bn = document.getElementById('pbNueva'); if (bn) bn.addEventListener('click', () => formulario(null));
    // Duración máxima permitida: la cambian Dirección y Administración.
    const bm = document.getElementById('pbMax');
    if (bm) bm.addEventListener('click', () => {
      const dlg = PY.dialogo({
        titulo: 'Duración máxima de las publicidades', sub: 'Vale para todos los complejos. Las que duren más se marcan en rojo.',
        cuerpo: `<div class="field"><label for="pmSeg">Máximo permitido (segundos)</label><input id="pmSeg" inputmode="numeric" value="${maxPub()}" /><span class="hint">Se acepta 15, 0:15 o 15".</span></div>`,
        acciones: '<button type="button" class="btn py-cta" data-ok>Guardar</button>',
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try {
          const r = await PY.put('/config', { pub_max_seg: dlg.el.querySelector('#pmSeg').value });
          S.meta.config = r.config;
          dlg.cerrar(); showToast(`Máximo guardado: ${r.config.pub_max_seg} segundos`, 'success');
          bm.lastChild.textContent = `Máximo: ${r.config.pub_max_seg}"`;
          await cargar();
        } catch (e) { dlg.error(e.message); }
      }));
    });
    await cargar();
  };

  // =====================================================================
  // Trailers por disco
  // =====================================================================
  PY.vistas.discos = async ({ cont }) => {
    const c = PY.complejo(); const p = PY.puede();
    const st = { q: '', sel: Number(new URLSearchParams(location.search).get('disco')) || null, items: [], turno: 0 };
    PY.encabezado({ migas: PY.migasComplejo(), titulo: 'Trailers por disco', acciones: p.editar ? `<button type="button" class="btn py-cta" id="dsNuevo">${ic('plus')}Registrar disco</button>` : '' });
    cont.innerHTML = PY.esqueleto('split');

    async function cargar() {
      const mio = ++st.turno;
      const r = await PY.get(`/discos?sucursal_id=${c.id}&q=${encodeURIComponent(st.q)}`);
      if (mio !== st.turno) return;
      st.items = r.items;
      if (!st.items.length && !st.q) {
        cont.innerHTML = PY.vacio({ icono: 'disc', titulo: `Todavía no hay discos registrados en ${c.name}`, texto: 'Registrá cada disco DCP que ingresa, con los trailers que trae. Los que se descargan se suman solos al catálogo.', accion: p.editar ? { id: 'nuevo', texto: 'Registrar disco' } : null });
        const b = cont.querySelector('[data-accion="nuevo"]'); if (b) b.addEventListener('click', nuevo);
        return;
      }
      if (!cont.querySelector('#dsLista')) {
        cont.innerHTML = `<div class="py-split wide-left"><div><div class="py-search sm">${ic('search')}<input type="search" id="dsQ" placeholder="Buscar disco o trailer" aria-label="Buscar discos" autocomplete="off" /><span class="py-spin"></span></div><nav class="py-list" id="dsLista" aria-label="Discos"></nav></div><div id="dsDet"></div></div>`;
        const inp = cont.querySelector('#dsQ');
        inp.addEventListener('input', debounce(() => { st.q = inp.value.trim(); cargar(); }, 220));
      }
      if (!st.items.some((d) => d.id === st.sel)) st.sel = st.items[0] ? st.items[0].id : null;
      cont.querySelector('#dsLista').innerHTML = st.items.length ? st.items.map((d) => {
        const completo = d.total > 0 && d.pendientes === 0;
        return `<button type="button" class="py-item py-disc" data-id="${d.id}" aria-current="${d.id === st.sel}">
          <span class="py-disc-top"><b>${h(d.descripcion || `Disco ${d.codigo}`)}</b><time datetime="${d.fecha_ingreso}">${fecha(d.fecha_ingreso)}</time></span>
          <small>#${h(d.codigo)} · ${d.total} ${d.total === 1 ? 'trailer' : 'trailers'}${d.recibido_por ? ` · ${h(d.recibido_por)}` : ''}</small>
          <span class="py-disc-prog ${completo ? '' : 'falta'}">${PY.barra(d.total ? (d.descargados / d.total) * 100 : 0, completo ? '' : 'warn')}<span>${d.descargados}/${d.total}</span><span class="py-sr">${completo ? 'Completo' : 'Falta completar'}</span></span>
        </button>`;
      }).join('') : '<p class="note" style="padding:12px">Ningún disco coincide con la búsqueda.</p>';
      cont.querySelectorAll('#dsLista .py-item').forEach((b) => b.addEventListener('click', () => { st.sel = Number(b.dataset.id); cont.querySelectorAll('#dsLista .py-item').forEach((x) => x.setAttribute('aria-current', String(x === b))); detalle(); }));
      await detalle();
    }

    async function detalle() {
      const box = cont.querySelector('#dsDet');
      if (!st.sel) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="py-skel" style="height:360px"></div>';
      const d = await PY.get(`/discos/${st.sel}`);
      const disco = d.disco; const filas = d.trailers.map((t) => ({ ...t }));
      const pintar = () => {
        const desc = filas.filter((t) => t.estado === 'si').length; const pend = filas.filter((t) => t.estado === 'pendiente').length;
        box.innerHTML = `<section class="py-card py-detail">
          <div class="py-detail-head"><div><p class="py-crumb caps">Disco #${h(disco.codigo)} · Recibido ${fecha(disco.fecha_ingreso)}${disco.recibido_por ? ` por ${h(disco.recibido_por)}` : ''}</p><h2>${h(disco.descripcion || `Disco ${disco.codigo}`)}</h2><p>${disco.distribuidora ? `Distribuidora: ${h(disco.distribuidora)} · ` : ''}${filas.length} ${filas.length === 1 ? 'trailer' : 'trailers'} · ${desc} ${desc === 1 ? 'descargado' : 'descargados'}</p></div>
            ${filas.length ? (pend ? chip('warn', `Falta completar ${pend}`, 'triangle') : chip('ok', 'Completo', 'check')) : ''}</div>
          ${filas.length ? `<table class="py-table cards"><thead><tr><th>Trailer en el disco</th><th>Duración</th><th>¿Se descargó?</th><th>Dónde</th></tr></thead><tbody>${filas.map((t, i) => `
            <tr><td><div class="t1">${h(t.titulo)}</div><div class="t2">${h(t.dcp)}</div></td>
            <td data-l="Duración">${p.editar ? `<input class="py-inline-in" style="min-width:70px;width:78px" data-dur="${i}" inputmode="numeric" value="${t.duracion_seg != null ? U.fmtDuracion(t.duracion_seg) : ''}" placeholder="0:00" aria-label="Duración de ${h(t.titulo)}" />` : `<span class="num">${U.fmtDuracion(t.duracion_seg)}</span>`}</td>
            <td data-l="¿Se descargó?">${p.editar ? `<div class="py-seg" role="group" aria-label="¿Se descargó ${h(t.titulo)}?"><button type="button" class="si" data-est="si" data-i="${i}" aria-pressed="${t.estado === 'si'}">${ic('check')}Sí</button><button type="button" class="no" data-est="no" data-i="${i}" aria-pressed="${t.estado === 'no'}">No</button><button type="button" class="pend" data-est="pendiente" data-i="${i}" aria-pressed="${t.estado === 'pendiente'}">¿?</button></div>` : (t.estado === 'si' ? chip('ok', 'Descargado') : t.estado === 'no' ? chip('neutral', 'No se descargó', 'x') : chip('warn', '¿Sí o no?', 'question'))}</td>
            <td data-l="Dónde">${t.estado === 'pendiente' ? '<span style="color:var(--muted)">—</span>' : (p.editar ? `<input class="py-inline-in" data-donde="${i}" value="${h((t.estado === 'si' ? t.donde : t.motivo) || '')}" placeholder="${t.estado === 'si' ? 'TMS · Salas 1–7' : 'Motivo: sin espacio'}" aria-label="${t.estado === 'si' ? 'Dónde se descargó' : 'Motivo'}" />` : h(t.estado === 'si' ? (t.donde || '—') : (t.motivo ? `Motivo: ${t.motivo}` : '—')))}</td></tr>`).join('')}</tbody></table>` : '<p class="note">Este disco todavía no tiene trailers cargados.</p>'}
          <p class="py-err" role="alert"></p>
          ${p.editar ? `<div class="py-detail-foot"><button type="button" class="btn ghost" id="ddEditar">${ic('edit')}Editar disco</button><span style="flex:1"></span>${filas.length ? '<button type="button" class="btn secondary" id="ddTodos">Marcar todos como descargados</button><button type="button" class="btn py-cta" id="ddGuardar">Guardar y sumar al catálogo</button>' : ''}</div>` : ''}
        </section>`;
        const leer = () => {
          box.querySelectorAll('[data-donde]').forEach((i) => { const t = filas[Number(i.dataset.donde)]; if (t.estado === 'si') t.donde = i.value; else t.motivo = i.value.replace(/^motivo:\s*/i, ''); });
          box.querySelectorAll('[data-dur]').forEach((i) => { filas[Number(i.dataset.dur)]._dur = i.value; });
        };
        box.querySelectorAll('[data-est]').forEach((b) => b.addEventListener('click', () => { leer(); const t = filas[Number(b.dataset.i)]; t.estado = b.dataset.est; if (t._dur !== undefined) { const s = U.parseDuracion(t._dur); if (s !== null) t.duracion_seg = s; } pintar(); }));
        const bt = box.querySelector('#ddTodos'); if (bt) bt.addEventListener('click', () => { leer(); filas.forEach((t) => { t.estado = 'si'; if (!t.donde) t.donde = 'TMS'; }); pintar(); });
        const bg = box.querySelector('#ddGuardar');
        if (bg) bg.addEventListener('click', () => PY.ocupado(bg, async () => {
          leer();
          try {
            const r = await PY.put(`/discos/${disco.id}/trailers`, { trailers: filas.map((t) => ({ id: t.id, estado: t.estado, donde: t.donde, motivo: t.motivo, ...(t._dur !== undefined ? { duracion: t._dur } : {}) })) });
            showToast(r.sumados ? `Guardado. ${r.sumados} ${r.sumados === 1 ? 'trailer sumado' : 'trailers sumados'} al catálogo de ${c.name}` : 'Guardado. No había trailers nuevos para sumar al catálogo', 'success');
            await cargar();
          } catch (e) { box.querySelector('.py-err').textContent = e.message; }
        }));
        const be = box.querySelector('#ddEditar'); if (be) be.addEventListener('click', () => nuevo(disco));
      };
      pintar();
    }

    function nuevo(disco) {
      const ed = disco && disco.id ? disco : null;
      const dlg = PY.dialogo({
        titulo: ed ? 'Editar disco' : 'Registrar disco', sub: c.name, ancho: true,
        cuerpo: `<div class="py-grid3"><div class="field"><label for="dnCod">Número o código</label><input id="dnCod" value="${ed ? h(ed.codigo) : ''}" placeholder="2481" /></div>
          <div class="field"><label for="dnFecha">Fecha de ingreso</label><input type="date" id="dnFecha" value="${ed ? ed.fecha_ingreso : PY.hoy()}" max="${PY.hoy()}" /></div>
          <div class="field"><label for="dnRec">Quién lo recibió</label><input id="dnRec" value="${h(ed ? (ed.recibido_por || '') : S.user.name)}" /></div></div>
          <div class="py-grid2"><div class="field"><label for="dnDist">Distribuidora</label><input id="dnDist" value="${ed && ed.distribuidora ? h(ed.distribuidora) : ''}" /></div>
          <div class="field"><label for="dnDesc">Descripción</label><input id="dnDesc" value="${ed && ed.descripcion ? h(ed.descripcion) : ''}" placeholder="Disco de trailers – semana 49" /></div></div>
          <div class="field"><label for="dnTxt">${ed ? 'Agregar trailers al disco' : 'Trailers que trae'}</label><textarea id="dnTxt" rows="7" spellcheck="false" placeholder="NOCHEESTR_TLR-2_F_ES-XX_51_2K 2:14&#10;NOCHVER_TLR_S_ES-XX_51_4K 1:48"></textarea><span class="hint">Un nombre de DCP por línea. La duración al final es opcional.</span></div>`,
        acciones: `${ed ? '<button type="button" class="btn danger secondary" id="dnBorrar">Borrar disco</button><span class="spacer"></span>' : ''}<button type="button" class="btn py-cta" data-ok>${ed ? 'Guardar cambios' : 'Registrar disco'}</button>`,
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const body = { sucursal_id: c.id, codigo: dlg.el.querySelector('#dnCod').value, fecha_ingreso: dlg.el.querySelector('#dnFecha').value, recibido_por: dlg.el.querySelector('#dnRec').value, distribuidora: dlg.el.querySelector('#dnDist').value, descripcion: dlg.el.querySelector('#dnDesc').value, texto: dlg.el.querySelector('#dnTxt').value };
        try {
          if (ed) await PY.patch(`/discos/${ed.id}`, body); else { const r = await PY.post('/discos', body); st.sel = r.id; }
          dlg.cerrar(); showToast(ed ? 'Disco guardado' : 'Disco registrado', 'success'); await cargar();
        } catch (e) { dlg.error(e.message); }
      }));
      const bb = dlg.el.querySelector('#dnBorrar');
      if (bb) bb.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: `¿Borrar el disco ${ed.codigo}?`, message: 'Los trailers que ya se sumaron al catálogo se conservan.', confirmText: 'Borrar disco', danger: true });
        if (!ok) return;
        try { await PY.del(`/discos/${ed.id}`); dlg.cerrar(); st.sel = null; showToast('Disco borrado', 'success'); await cargar(); } catch (e) { dlg.error(e.message); }
      });
    }
    const bn = document.getElementById('dsNuevo'); if (bn) bn.addEventListener('click', () => nuevo(null));
    await cargar();
  };

  // =====================================================================
  // Contenido de servidores
  // =====================================================================
  const TIPO_CONT = { pelicula: 'Película', trailer: 'Trailer', publicidad: 'Publicidad' };
  // Pestaña "Todas": qué tarjetas quedaron desplegadas en cada complejo. Vive
  // mientras la pantalla de Proyección está abierta (no se guarda en la base).
  const srvAbiertas = new Map();
  PY.vistas.servidores = async ({ cont }) => {
    const c = PY.complejo(); const p = PY.puede();
    const salas = c.salas.filter((s) => s.activa);
    // Pestañas: TMS, grupos de salas (de a 3 o 4) y Todas.
    const grupos = [];
    if (salas.length > 4) { const mitad = Math.floor(salas.length / 2); grupos.push(salas.slice(0, mitad), salas.slice(mitad)); } else if (salas.length) grupos.push(salas);
    const tabs = [{ id: 'tms', label: 'TMS' }, ...grupos.map((g, i) => ({ id: `g${i}`, label: g.length === 1 ? g[0].nombre : `Salas ${g[0].numero}–${g[g.length - 1].numero}`, nums: g.map((s) => s.numero) })), { id: 'todas', label: 'Todas' }];
    if (!srvAbiertas.has(c.id)) srvAbiertas.set(c.id, new Set());
    const st = { tab: c.tamano === 'chico' ? 'todas' : (grupos.length ? 'g0' : 'tms'), marcados: new Set(), verBorrados: new Set(), abiertas: srvAbiertas.get(c.id), data: null, modo: 'servidor', repetidos: false, busca: '' };
    cont.innerHTML = PY.esqueleto('grid', 3);

    // ---- Misma película en otros lugares (punto 1) ----
    // La clave viene calculada del servidor (U.claveTitulo); sin clave, el DCP exacto.
    const claveCont = (x) => x.clave_titulo || `D:${U.normDcp(x.dcp)}`;
    // Lugares en el orden de la frase: salas por número y el TMS al final.
    const ordenados = () => [...st.data.servidores].sort((a, b) => (a.tipo === 'tms') - (b.tipo === 'tms') || (a.sala_numero || 0) - (b.sala_numero || 0));
    // Una entrada por película: sus versiones (DCP exactos) y en qué servidores está.
    function porPelicula() {
      const m = new Map();
      for (const s of st.data.servidores) {
        for (const x of s.contenidos) {
          const k = claveCont(x);
          if (!m.has(k)) m.set(k, { clave: k, dcps: new Map(), lugares: new Map() });
          const g = m.get(k);
          g.dcps.set(x.dcp, (g.dcps.get(x.dcp) || 0) + 1);
          if (!g.lugares.has(s.id)) g.lugares.set(s.id, []);
          g.lugares.get(s.id).push(x);
        }
      }
      return [...m.values()].map((g) => {
        const dcp = [...g.dcps.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
        const pd = U.parseDcp(dcp);
        const titulo = !pd.tipo ? dcp : pd.tipo === 'FTR' ? pd.base + (pd.dimension === '3D' ? ' (3D)' : '') : U.tituloSugerido(pd);
        return { ...g, dcp, titulo, versiones: g.dcps.size, n: g.lugares.size };
      });
    }
    // Lo tildado para autorizar, por película: de dónde se borra y dónde sigue
    // (solo cuentan las copias que no están tildadas ni autorizadas).
    function resumenMarcados() {
      const orden = ordenados(); const out = [];
      for (const g of porPelicula()) {
        const borra = []; const sigue = [];
        for (const s of orden) {
          const xs = g.lugares.get(s.id); if (!xs) continue;
          if (xs.some((x) => st.marcados.has(x.id))) borra.push(s.sala);
          if (xs.some((x) => x.estado === 'activo' && !st.marcados.has(x.id))) sigue.push(s.sala);
        }
        if (borra.length) out.push({ titulo: g.titulo, dcp: g.dcp, borra, sigue, unica: !sigue.length });
      }
      return out.sort((a, b) => b.unica - a.unica || a.titulo.localeCompare(b.titulo));
    }
    const fraseBorrado = (r) => `Se borra de ${lista(r.borra)}. ${r.unica ? 'Es la única copia del complejo' : `Sigue en ${lista(r.sigue)}`}`;
    async function autorizar() {
      const n = st.marcados.size; if (!n) return;
      const res = resumenMarcados(); const unicas = res.filter((r) => r.unica).length;
      const detalle = res.slice(0, 6).map((r) => `• ${r.titulo}: ${fraseBorrado(r)}.`).join('\n') + (res.length > 6 ? `\n… y ${res.length - 6} más.` : '');
      const ok = await confirmDialog({
        title: `¿Autorizar el borrado de ${n} ${n === 1 ? 'contenido' : 'contenidos'}?`,
        message: `${unicas ? `Atención: ${unicas === 1 ? 'una película queda' : `${unicas} películas quedan`} sin ninguna copia en el complejo.\n\n` : ''}${detalle}\n\nSe avisa a los proyeccionistas del complejo. Cada uno confirma con "Ya lo borré" cuando lo borra del servidor.`,
        confirmText: 'Autorizar borrado', danger: true,
      });
      if (!ok) return;
      try { const r = await PY.post('/servidores/autorizar', { ids: [...st.marcados] }); st.marcados.clear(); showToast(`Borrado autorizado: ${r.cantidad} ${r.cantidad === 1 ? 'contenido' : 'contenidos'}`, 'success'); await cargar(); } catch (e) { showToast(e.message, 'error', 8000); }
    }
    // Panel con el resumen de lo tildado (fijo abajo en el celular).
    function panelAutorizar() {
      if (!p.autorizar || !st.marcados.size) return '';
      const res = resumenMarcados(); const n = st.marcados.size;
      return `<section class="sv-aut" aria-live="polite" aria-label="Resumen de lo tildado para borrar">
        <div class="sv-aut-head"><b>${n} ${n === 1 ? 'contenido tildado' : 'contenidos tildados'}</b><span class="spacer"></span><button type="button" class="btn ghost small" id="svLimpiar">Quitar selección</button><button type="button" class="btn py-red small" id="svAut2">${ic('trash')}Autorizar borrado (${n})</button></div>
        <ul>${res.map((r) => `<li class="${r.unica ? 'unica' : ''}"><b title="${h(r.dcp)}">${h(r.titulo)}</b><span>Se borra de ${h(lista(r.borra))}. ${r.unica ? `<strong>${ic('alert')}Es la única copia del complejo</strong>` : `Sigue en ${h(lista(r.sigue))}`}</span></li>`).join('')}</ul>
      </section>`;
    }
    // Chips "También en" de un contenido.
    function chipsDonde(s, x) {
      if (x.estado === 'borrado') return '';
      const t = x.tambien || [];
      if (!t.length) return `<div class="sv-donde"><span class="sv-loc solo">Solo en ${s.tipo === 'tms' ? 'el TMS' : 'esta sala'}</span></div>`;
      return `<div class="sv-donde"><span class="sv-donde-l">También en:</span>${t.map((o, i) => `<span class="sv-loc${o.exacto ? '' : ' otra'}" style="--i:${i}" title="${h(`${o.nombre}: ${o.dcps.join(', ')}${o.exacto ? '' : ' (mismo título, otra versión)'}`)}">${h(o.nombre)}${o.exacto ? '' : '<i aria-hidden="true">≈</i>'}<span class="py-sr">: ${h(o.dcps.join(', '))}${o.exacto ? '' : ', otra versión'}</span></span>`).join('')}</div>`;
    }
    // Pestaña "Por película": una fila por película y una columna por lugar.
    function tablaPeliculas() {
      const cols = ordenados();
      const q = U.palabrasBusqueda(st.busca || '');
      const filas = porPelicula()
        .filter((g) => !st.repetidos || g.n >= 2)
        .filter((g) => !q.length || q.every((w) => U.normBusqueda(`${g.titulo} ${[...g.dcps.keys()].join(' ')}`).includes(w)))
        .sort((a, b) => a.titulo.localeCompare(b.titulo));
      const celda = (g, s) => {
        const xs = g.lugares.get(s.id);
        if (!xs) return `<td><span class="sv-dot off" role="img" aria-label="No está en ${h(s.sala)}"></span></td>`;
        const act = xs.filter((x) => x.estado === 'activo');
        const aut = !act.length;
        const marc = act.length > 0 && act.every((x) => st.marcados.has(x.id));
        const tip = `${s.sala}: ${xs.map((x) => x.dcp).join(', ')}${aut ? ' · autorizado para borrar' : ''}`;
        if (p.autorizar && act.length) {
          return `<td><button type="button" class="sv-dot on${marc ? ' marcado' : ''}" data-cel="${act.map((x) => x.id).join(',')}" aria-pressed="${marc}" title="${h(tip)}" aria-label="${h(`${g.titulo} en ${s.sala}. ${marc ? 'Tildado para autorizar el borrado' : 'Tocá para tildarlo y autorizar el borrado'}`)}"><i>${marc ? ic('trash') : ''}</i></button></td>`;
        }
        return `<td><span class="sv-dot on${aut ? ' aut' : ''}" role="img" title="${h(tip)}" aria-label="${h(`Está en ${s.sala}${aut ? ', autorizado para borrar' : ''}`)}"><i></i></span></td>`;
      };
      if (!filas.length) {
        return PY.vacio({ icono: 'film', titulo: st.repetidos ? 'Ninguna película está en 2 o más lugares' : 'Todavía no hay contenidos cargados', texto: st.repetidos ? 'Cada película está en un solo servidor del complejo.' : 'Cuando se carguen contenidos en los servidores, acá vas a ver en qué salas está cada película.' });
      }
      return `<div class="sv-mx-wrap"><table class="sv-mx">
        <caption class="py-sr">Películas y en qué servidores del complejo están</caption>
        <thead><tr><th scope="col" class="sv-mx-t">Película</th>${cols.map((s) => `<th scope="col" title="${h(s.nombre)}">${s.tipo === 'tms' ? 'TMS' : `S${s.sala_numero}`}</th>`).join('')}<th scope="col">Lugares</th></tr></thead>
        <tbody>${filas.map((g, i) => `<tr style="--i:${Math.min(i, 20)}"><th scope="row" class="sv-mx-t"><b>${h(g.titulo)}</b><small title="${h([...g.dcps.keys()].join('\n'))}">${g.versiones > 1 ? `${g.versiones} versiones · ` : ''}${h(g.dcp)}</small></th>${cols.map((s) => celda(g, s)).join('')}<td class="sv-mx-n">${g.n === 1 ? '<span class="py-chip bad">Única</span>' : `<b>${g.n}</b>`}</td></tr>`).join('')}</tbody>
      </table></div>
      ${p.autorizar ? '<p class="note sv-mx-ayuda">Tocá un punto para tildar esa copia y autorizar su borrado. Los puntos con borde rojo ya están autorizados.</p>' : ''}`;
    }

    function conectarCeldas() {
      cont.querySelectorAll('[data-cel]').forEach((b) => b.addEventListener('click', () => {
        const ids = b.dataset.cel.split(',').map(Number); const todos = ids.every((id) => st.marcados.has(id));
        ids.forEach((id) => (todos ? st.marcados.delete(id) : st.marcados.add(id)));
        const clave = b.dataset.cel; pintar();
        const nb = cont.querySelector(`[data-cel="${clave}"]`); if (nb) nb.focus({ preventScroll: true });
      }));
    }

    const cabecera = () => {
      PY.encabezado({
        migas: PY.migasComplejo(`${salas.length} ${salas.length === 1 ? 'sala' : 'salas'}`), titulo: 'Contenido de servidores',
        acciones: p.autorizar ? `<button type="button" class="btn py-red" id="svAut" ${st.marcados.size ? '' : 'disabled'}>${ic('trash')}Autorizar borrado (${st.marcados.size})</button>` : `<span class="note" style="margin:0">Podés cargar contenidos y confirmar lo que ya borraste.</span>`,
      });
      const b = document.getElementById('svAut');
      if (b) b.addEventListener('click', autorizar);
    };

    // compacta = pestaña "Todas": se ve el resumen y la lista queda plegada
    // hasta tocar "Ver contenido". En las demás pestañas va todo desplegado.
    function tarjeta(s, compacta) {
      const cap = s.capacidad_gb; const libre = s.libre_gb;
      const meta = s.usado_pct != null
        ? `${PY.barra(s.usado_pct, s.poco_espacio ? 'bad' : '', 'thick')}<div class="py-srv-meta"><span>Usado ${s.usado_pct}%</span><b class="${s.poco_espacio ? 'bad' : 'ok'}">${s.poco_espacio ? `${ic('alert', 'py-ic')} ` : ''}${num(libre)} GB libres${s.libre_calculado ? ' (calculado)' : ''}</b></div>`
        : `${PY.barra(0, 'gris', 'thick')}<div class="py-srv-meta"><span>Sin datos de espacio</span>${p.editar ? `<button type="button" class="py-link" data-cap="${s.id}">Cargar capacidad</button>` : ''}</div>`;
      const fila = (x) => {
        const sub = [x.tamano_gb != null ? `${num(x.tamano_gb)} GB` : 'Sin tamaño', TIPO_CONT[x.tipo] !== 'Película' ? TIPO_CONT[x.tipo] : null,
          x.estado === 'autorizado' ? `Autorizó ${x.autorizado_por || 'Gerencia'} · ${PY.fechaDe(x.autorizado_en)}` : x.estado === 'borrado' ? `Borrado por ${x.borrado_por || '—'} · ${PY.fechaDe(x.borrado_en)}` : x.nota].filter(Boolean).join(' · ');
        const check = p.autorizar && x.estado === 'activo' ? `<input type="checkbox" data-chk="${x.id}" ${st.marcados.has(x.id) ? 'checked' : ''} aria-label="Marcar ${h(x.dcp)} para autorizar su borrado" />` : '';
        const acc = x.estado === 'autorizado'
          ? `${p.editar ? `<button type="button" class="btn small py-red" data-borre="${x.id}">Ya lo borré</button>` : ''}${p.autorizar ? `<button type="button" class="py-cont-x" data-des="${x.id}" title="Deshacer la autorización" aria-label="Deshacer la autorización de ${h(x.dcp)}">${ic('x')}</button>` : ''}`
          : x.estado === 'activo' && p.editar ? `<button type="button" class="py-cont-x" data-edit="${x.id}" title="Editar" aria-label="Editar ${h(x.dcp)}">${ic('edit')}</button>` : '';
        return `<div class="py-cont ${x.estado}">${check}<div class="py-cont-txt"><b>${h(x.dcp)}</b><small>${x.estado === 'autorizado' ? '<span class="py-sr">Autorizado para borrar. </span>' : ''}${h(sub)}</small>${chipsDonde(s, x)}</div>${acc}</div>`;
      };
      const activos = s.contenidos.filter((x) => x.estado === 'activo');
      const autorizados = s.contenidos.length - activos.length;
      const abierta = !compacta || st.abiertas.has(s.id);
      const sub = [s.nombre_propio && s.modelo ? s.modelo : null, s.serie ? `N.º de serie ${s.serie}` : null].filter(Boolean).join(' · ');
      const enLista = st.repetidos ? s.contenidos.filter((x) => (x.tambien || []).length) : s.contenidos;
      const cuerpo = `<div class="py-conts">${enLista.length ? enLista.map(fila).join('') : `<p class="note" style="margin:4px 0">${st.repetidos && s.contenidos.length ? 'Nada de este servidor está en otro lugar del complejo.' : 'Todavía no hay contenidos cargados en este servidor.'}</p>`}${st.verBorrados.has(s.id) ? s.borrados.map(fila).join('') : ''}</div>
        <div class="py-srv-foot">${p.editar ? `<button type="button" class="btn secondary small" data-add="${s.id}">${ic('plus')}Cargar contenido</button>` : ''}${p.autorizar && activos.length > 1 ? `<button type="button" class="btn ghost small" data-all="${s.id}">${activos.every((x) => st.marcados.has(x.id)) ? 'Quitar selección' : 'Seleccionar todos'}</button>` : ''}${s.borrados.length ? `<button type="button" class="btn ghost small" data-hist="${s.id}">${st.verBorrados.has(s.id) ? 'Ocultar borrados' : `Ver borrados (${s.borrados.length})`}</button>` : ''}</div>`;
      const resumen = `${s.contenidos.length} ${s.contenidos.length === 1 ? 'contenido' : 'contenidos'} · ${autorizados} ${autorizados === 1 ? 'autorizado' : 'autorizados'} para borrar`;
      return `<section class="py-card py-srv${compacta ? ' plegable' : ''}" data-srv="${s.id}" data-open="${abierta}">
        <div class="py-srv-head"><h2 title="${h(s.nombre)}">${h(s.nombre)}</h2>${p.editar ? `<button type="button" data-cap="${s.id}" title="Cambiar nombre, capacidad y espacio disponible">${cap != null ? `${num(cap)} GB` : 'Capacidad'} ${ic('edit', 'py-ic')}</button>` : `<span style="color:var(--muted);font-size:var(--fs-sm)">${cap != null ? `${num(cap)} GB` : ''}</span>`}</div>
        <p class="py-srv-sub">${h(sub)}</p>
        ${meta}
        ${compacta ? `<div class="py-srv-res"><span class="${autorizados ? 'con-aut' : ''}">${resumen}</span><button type="button" class="btn ghost small" data-ver="${s.id}" aria-expanded="${abierta}" aria-controls="srvBody${s.id}">${abierta ? 'Ocultar contenido' : 'Ver contenido'}</button></div>
        <div class="py-srv-body" id="srvBody${s.id}" ${abierta ? '' : 'inert'}><div>${cuerpo}</div></div>` : cuerpo}
      </section>`;
    }

    function pintar() {
      cabecera();
      const tab = tabs.find((t) => t.id === st.tab) || tabs[0];
      const pelis = porPelicula();
      const nRep = pelis.filter((g) => g.n >= 2).length;
      const barra = `<div class="sv-bar">
        <div class="py-switch" role="group" aria-label="Cómo ver el contenido">
          <button type="button" data-modo="servidor" aria-pressed="${st.modo === 'servidor'}">${ic('server')}Por servidor</button>
          <button type="button" data-modo="pelicula" aria-pressed="${st.modo === 'pelicula'}">${ic('film')}Por película</button>
        </div>
        <button type="button" class="py-toggle" id="svRep" aria-pressed="${st.repetidos}">${ic('copies')}Está en 2 o más lugares <b>${nRep}</b></button>
        ${st.modo === 'pelicula' ? `<label class="py-search sm sv-busca">${ic('search')}<span class="py-sr">Buscar película</span><input id="svBusca" type="search" autocomplete="off" placeholder="Buscar película o DCP" value="${h(st.busca || '')}" /></label>` : ''}
      </div>`;
      if (st.modo === 'pelicula') {
        cont.innerHTML = `${barra}${panelAutorizar()}<div id="svMx">${tablaPeliculas()}</div>`;
      } else {
        const visibles = st.data.servidores.filter((s) => (tab.id === 'todas' ? true : tab.id === 'tms' ? s.tipo === 'tms' : s.tipo === 'sala' && tab.nums.includes(s.sala_numero)));
        cont.innerHTML = `${barra}<div class="py-tabs" role="tablist" aria-label="Servidores">${tabs.map((t) => `<button type="button" class="py-filter" role="tab" aria-selected="${t.id === tab.id}" aria-pressed="${t.id === tab.id}" data-tab="${t.id}">${h(t.label)}</button>`).join('')}</div>
        ${panelAutorizar()}
        ${tab.id === 'todas' && visibles.length ? `<div class="py-srv-tools"><button type="button" class="btn secondary small" id="svTodo" aria-pressed="${visibles.every((s) => st.abiertas.has(s.id))}">${visibles.every((s) => st.abiertas.has(s.id)) ? 'Plegar todo' : 'Desplegar todo'}</button></div>` : ''}
        <div class="py-srvgrid ${tab.id === 'todas' ? 'todas' : (c.tamano === 'chico' ? 'chico' : '')}">${visibles.map((s) => tarjeta(s, tab.id === 'todas')).join('')}</div>
        <p class="py-legend"><span><i></i>Autorizado para borrar</span><span><i class="gris"></i>Ya borrado por el proyeccionista</span><span><b class="sv-loc">Sala 4</b> la misma película está en otro servidor · <b class="sv-loc otra">Sala 4<i aria-hidden="true">≈</i></b> mismo título, otra versión</span><span>Dirección o Gerencia tildan lo que se puede borrar; el proyeccionista confirma cuando lo borró y se actualiza el espacio.</span></p>`;
      }
      cont.querySelectorAll('[data-modo]').forEach((b) => b.addEventListener('click', () => { if (st.modo === b.dataset.modo) return; st.modo = b.dataset.modo; pintar(); }));
      cont.querySelector('#svRep').addEventListener('click', () => { st.repetidos = !st.repetidos; pintar(); });
      const bus = cont.querySelector('#svBusca');
      if (bus) bus.addEventListener('input', debounce(() => { st.busca = bus.value; const mx = cont.querySelector('#svMx'); mx.innerHTML = tablaPeliculas(); conectarCeldas(); }, 150));
      const lim = cont.querySelector('#svLimpiar'); if (lim) lim.addEventListener('click', () => { st.marcados.clear(); pintar(); });
      const a2 = cont.querySelector('#svAut2'); if (a2) a2.addEventListener('click', autorizar);
      cont.classList.toggle('sv-con-aut', !!a2);
      conectarCeldas();
      cont.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { st.tab = b.dataset.tab; pintar(); }));
      // Desplegar / plegar sin repintar la pantalla, para que la animación se vea.
      const abrir = (sec, abierta) => {
        const id = Number(sec.dataset.srv);
        if (abierta) st.abiertas.add(id); else st.abiertas.delete(id);
        sec.dataset.open = String(abierta);
        const btn = sec.querySelector('[data-ver]'); const body = sec.querySelector('.py-srv-body');
        if (btn) { btn.setAttribute('aria-expanded', String(abierta)); btn.textContent = abierta ? 'Ocultar contenido' : 'Ver contenido'; }
        if (body) body.toggleAttribute('inert', !abierta);
      };
      const botonTodo = () => {
        const bt = cont.querySelector('#svTodo'); if (!bt) return;
        const todas = [...cont.querySelectorAll('.py-srv.plegable')].every((sec) => sec.dataset.open === 'true');
        bt.textContent = todas ? 'Plegar todo' : 'Desplegar todo'; bt.setAttribute('aria-pressed', String(todas));
      };
      cont.querySelectorAll('[data-ver]').forEach((b) => b.addEventListener('click', () => { const sec = b.closest('.py-srv'); abrir(sec, sec.dataset.open !== 'true'); botonTodo(); }));
      const bTodo = cont.querySelector('#svTodo');
      if (bTodo) bTodo.addEventListener('click', () => {
        const secs = [...cont.querySelectorAll('.py-srv.plegable')];
        const todas = secs.every((sec) => sec.dataset.open === 'true');
        secs.forEach((sec) => abrir(sec, !todas)); botonTodo();
      });
      cont.querySelectorAll('[data-chk]').forEach((cb) => cb.addEventListener('change', () => { const id = Number(cb.dataset.chk); if (cb.checked) st.marcados.add(id); else st.marcados.delete(id); pintar(); }));
      cont.querySelectorAll('[data-all]').forEach((b) => b.addEventListener('click', () => { const s = st.data.servidores.find((x) => x.id === Number(b.dataset.all)); const act = s.contenidos.filter((x) => x.estado === 'activo'); const todos = act.every((x) => st.marcados.has(x.id)); act.forEach((x) => (todos ? st.marcados.delete(x.id) : st.marcados.add(x.id))); pintar(); }));
      cont.querySelectorAll('[data-hist]').forEach((b) => b.addEventListener('click', () => { const id = Number(b.dataset.hist); if (st.verBorrados.has(id)) st.verBorrados.delete(id); else st.verBorrados.add(id); pintar(); }));
      cont.querySelectorAll('[data-borre]').forEach((b) => b.addEventListener('click', () => PY.ocupado(b, async () => {
        try { await PY.post(`/contenidos/${b.dataset.borre}/borrado`, {}); showToast('Marcado como borrado. Se actualizó el espacio libre.', 'success'); await cargar(); } catch (e) { showToast(e.message, 'error', 8000); }
      }, '…')));
      cont.querySelectorAll('[data-des]').forEach((b) => b.addEventListener('click', async () => {
        try { await PY.post('/servidores/autorizar', { ids: [Number(b.dataset.des)], deshacer: true }); showToast('Se quitó la autorización', 'success'); await cargar(); } catch (e) { showToast(e.message, 'error', 8000); }
      }));
      cont.querySelectorAll('[data-cap]').forEach((b) => b.addEventListener('click', () => capacidad(st.data.servidores.find((x) => x.id === Number(b.dataset.cap)))));
      cont.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => agregar(st.data.servidores.find((x) => x.id === Number(b.dataset.add)))));
      cont.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { const id = Number(b.dataset.edit); const s = st.data.servidores.find((x) => x.contenidos.some((y) => y.id === id)); editar(s.contenidos.find((y) => y.id === id)); }));
    }
    async function cargar() {
      st.data = await PY.get(`/servidores?sucursal_id=${c.id}`);
      const vivos = new Set(st.data.servidores.flatMap((s) => s.contenidos.filter((x) => x.estado === 'activo').map((x) => x.id)));
      for (const id of [...st.marcados]) if (!vivos.has(id)) st.marcados.delete(id);
      pintar();
    }

    function capacidad(s) {
      const dlg = PY.dialogo({
        titulo: `Servidor de ${s.sala}`, sub: 'Si dejás vacío el espacio disponible, se calcula restando los tamaños de lo cargado.',
        cuerpo: `<div class="field"><label for="scNom">Nombre del servidor</label><input id="scNom" maxlength="80" value="${h(s.nombre_propio || '')}" placeholder="${h(s.modelo || 'Ej.: Doremi IMS3000')}" /><span class="hint">${s.tipo === 'tms' ? 'Opcional. Es el nombre con el que lo conocen ustedes.' : (s.modelo ? `Opcional. Si lo dejás vacío se muestra el modelo de la ficha del equipo (${h(s.modelo)}).` : 'Opcional. Si lo dejás vacío se muestra el modelo de servidor de la ficha del equipo, cuando esté cargado.')}</span></div>
          <div class="py-grid2"><div class="field"><label for="scCap">Capacidad del disco (GB)</label><input id="scCap" inputmode="decimal" value="${s.capacidad_gb != null ? num(s.capacidad_gb) : ''}" placeholder="2.000" /></div><div class="field"><label for="scLib">Espacio disponible (GB)</label><input id="scLib" inputmode="decimal" value="${s.libre_gb != null && !s.libre_calculado ? num(s.libre_gb) : ''}" placeholder="295" /></div></div>`,
        acciones: '<button type="button" class="btn py-cta" data-ok>Guardar</button>',
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try { await PY.patch(`/servidores/${s.id}`, { nombre: dlg.el.querySelector('#scNom').value, capacidad_gb: dlg.el.querySelector('#scCap').value, libre_gb: dlg.el.querySelector('#scLib').value }); dlg.cerrar(); showToast('Servidor actualizado', 'success'); await cargar(); } catch (e) { dlg.error(e.message); }
      }));
    }
    function agregar(s) {
      const dlg = PY.dialogo({
        titulo: `Cargar contenido en ${s.nombre}`, sub: 'Podés pegar varios nombres de una vez, uno por línea.', ancho: true,
        cuerpo: `<div class="field"><label for="saTxt">Contenidos</label><textarea id="saTxt" rows="7" spellcheck="false" placeholder="SUNRISEREAP_FTR_S_EN-LAS_MX_51_4K_OV 297&#10;HEXED_FTR_S_EN-LAS_IAB_51_4K_OV; 297; En cartelera"></textarea><span class="hint">Cada línea: nombre del DCP, tamaño en GB y, si querés, una nota («DCP; 297; Estreno 11/12»).</span></div>
          <div class="field"><label for="saTipo">Tipo</label><select id="saTipo"><option value="">Detectar por el nombre</option><option value="pelicula">Película</option><option value="trailer">Trailer</option><option value="publicidad">Publicidad</option></select></div>`,
        acciones: '<button type="button" class="btn py-cta" data-ok>Cargar</button>',
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try { const r = await PY.post(`/servidores/${s.id}/contenidos`, { texto: dlg.el.querySelector('#saTxt').value, tipo: dlg.el.querySelector('#saTipo').value }); dlg.cerrar(); showToast(`${r.cargados} ${r.cargados === 1 ? 'contenido cargado' : 'contenidos cargados'}${r.repetidos ? ` (${r.repetidos} ya estaban)` : ''}`, 'success'); await cargar(); } catch (e) { dlg.error(e.message); }
      }));
    }
    function editar(x) {
      const dlg = PY.dialogo({
        titulo: 'Editar contenido', sub: x.dcp,
        cuerpo: `<div class="py-grid2"><div class="field"><label for="seTam">Tamaño (GB)</label><input id="seTam" inputmode="decimal" value="${x.tamano_gb != null ? num(x.tamano_gb) : ''}" /></div><div class="field"><label for="seTipo">Tipo</label><select id="seTipo">${Object.entries(TIPO_CONT).map(([v, l]) => `<option value="${v}" ${v === x.tipo ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
          <div class="field"><label for="seNota">Nota</label><input id="seNota" value="${h(x.nota || '')}" placeholder="En cartelera" /></div>`,
        acciones: '<button type="button" class="btn danger secondary" id="seQuitar">Quitar (cargado por error)</button><span class="spacer"></span><button type="button" class="btn py-cta" data-ok>Guardar</button>',
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try { await PY.patch(`/contenidos/${x.id}`, { tamano_gb: dlg.el.querySelector('#seTam').value, tipo: dlg.el.querySelector('#seTipo').value, nota: dlg.el.querySelector('#seNota').value }); dlg.cerrar(); showToast('Cambios guardados', 'success'); await cargar(); } catch (e) { dlg.error(e.message); }
      }));
      dlg.el.querySelector('#seQuitar').addEventListener('click', async () => {
        try { await PY.del(`/contenidos/${x.id}`); dlg.cerrar(); showToast('Contenido quitado', 'success'); await cargar(); } catch (e) { dlg.error(e.message); }
      });
    }
    await cargar();
  };
})();
