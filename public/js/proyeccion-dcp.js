// ---------------------------------------------------------------------
// Módulo Proyección: Carga de DCP.
//
// Cada DCP que ingresa al complejo, quién lo recibió y en qué salas y TMS
// quedó cargado. El estado (Recibido, Cargando, Cargado, No se carga) lo
// calcula el servidor. Cada sala o TMS cargado se suma solo al Contenido de
// servidores; si ahí se confirma que se borró, la sala se ve "Borrado el …". Los permisos también: acá solo se ocultan o
// deshabilitan los controles que el rol no puede usar.
// ---------------------------------------------------------------------
(() => {
  const { U, S, ic, h, chip } = PY;
  const lista = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);
  const ESTADO = {
    recibido: { t: 'Recibido', chip: 'info', icono: 'note', ayuda: 'Todavía sin cargar' },
    cargando: { t: 'Cargando', chip: 'warn', icono: 'clock', ayuda: 'Falta alguna sala' },
    cargado: { t: 'Cargado', chip: 'ok', icono: 'check', ayuda: 'En todas las salas elegidas' },
    no_se_carga: { t: 'No se carga', chip: 'neutral', icono: 'minus', ayuda: 'Se recibió y queda guardado' },
  };
  const FECHA_INP = 'style="border:0;background:none;font:inherit;min-height:0;padding:0"';

  PY.vistas.dcp = async ({ cont }) => {
    const c = PY.complejo(); const hoy = PY.hoy();
    const q0 = new URLSearchParams(location.search);
    const st = { estado: q0.get('estado') || '', destino: '', q: '', from: '', to: '' };
    let d = null;
    PY.encabezado({ migas: PY.migasComplejo(), titulo: 'Carga de DCP', acciones: c ? `<button type="button" class="btn py-cta" id="dcNuevo" hidden>${ic('plus')}Registrar DCP</button>` : '' });
    const destinos = c ? [{ clave: 'tms', nombre: 'TMS' }, ...c.salas.filter((s) => s.activa).map((s) => ({ clave: `s${s.id}`, nombre: s.nombre || `Sala ${s.numero}` }))] : [];
    cont.innerHTML = `<div class="dcp-estados" id="dcEstados" role="group" aria-label="Filtrar por estado">${Array.from({ length: 4 }, () => '<div class="py-skel" style="height:78px"></div>').join('')}</div>
      <div class="py-rowbar dcp-filtros"><div class="py-search sm">${ic('search')}<input type="search" id="dcQ" placeholder="Buscar DCP, copia o quién lo recibió" aria-label="Buscar DCP" autocomplete="off" /><span class="py-spin" aria-hidden="true"></span></div>
        <label class="btn secondary" style="gap:6px">Desde <input type="date" id="dcFrom" max="${hoy}" ${FECHA_INP} /></label><label class="btn secondary" style="gap:6px">Hasta <input type="date" id="dcTo" max="${hoy}" ${FECHA_INP} /></label>
        ${destinos.length ? `<select id="dcDest" aria-label="Sala o TMS"><option value="">Todas las salas y TMS</option>${destinos.map((x) => `<option value="${x.clave}">${h(x.nombre)}</option>`).join('')}</select>` : ''}</div>
      <div id="dcLista">${PY.esqueleto('grid', 6)}</div>`;
    const el = cont.querySelector('#dcLista');
    const complejoDe = (i) => PY.complejoPorId(i.sucursal_id);

    // ---------- formulario ----------
    async function formulario(item) {
      const comp = item ? complejoDe(item) : c;
      if (!comp) { showToast('Elegí un complejo para registrar el DCP.', 'info'); return; }
      let us;
      try { us = await PY.get(`/dcp/usuarios?sucursal_id=${comp.id}`); } catch (e) { showToast(e.message, 'error'); return; }
      const actuales = new Map((item ? item.cargas : []).map((x) => [x.clave, x]));
      // Destinos del complejo, más los que el ingreso ya tenía (p. ej. una sala que después se desactivó).
      const destinosF = [{ clave: 'tms', nombre: 'TMS' }, ...comp.salas.filter((s) => s.activa || actuales.has(`s${s.id}`)).map((s) => ({ clave: `s${s.id}`, nombre: s.nombre || `Sala ${s.numero}` }))];
      const recibio = item && item.recibido_por ? item.recibido_por : us.yo;
      const usuarios = us.usuarios.some((u) => u.id === recibio) || !item ? us.usuarios : [{ id: recibio, name: item.recibio || 'Usuario' }, ...us.usuarios];
      const seCarga = item ? item.se_carga : true;
      const dlg = PY.dialogo({
        titulo: item ? 'Editar DCP' : 'Registrar DCP', sub: `${comp.name}. Qué llegó, quién lo recibió y dónde se carga.`, ancho: true,
        cuerpo: `<div class="field"><label for="dfDcp">DCP</label><input id="dfDcp" maxlength="200" value="${item ? h(item.dcp) : ''}" placeholder="AVATAR-3_FTR-1_S_ES-XX_51_2K_20261205" autocomplete="off" spellcheck="false" /></div>
          <div class="py-grid3"><div class="field"><label for="dfFecha">Fecha de ingreso</label><input type="date" id="dfFecha" max="${hoy}" value="${item ? item.fecha_ingreso : hoy}" /></div>
            <div class="field"><label for="dfCopia">Nº de copia</label><input id="dfCopia" maxlength="40" value="${item && item.numero_copia ? h(item.numero_copia) : ''}" placeholder="2" autocomplete="off" /></div>
            <div class="field"><label for="dfRecibe">Quién lo recibe</label><select id="dfRecibe">${usuarios.map((u) => `<option value="${u.id}" ${u.id === recibio ? 'selected' : ''}>${h(u.name)}</option>`).join('')}</select></div></div>
          <div class="field"><span class="label">¿Se carga?</span><div class="iv-mot" role="radiogroup" aria-label="¿Se carga?"><label><input type="radio" name="dfSe" value="1" ${seCarga ? 'checked' : ''} />Sí, se carga</label><label><input type="radio" name="dfSe" value="0" ${seCarga ? '' : 'checked'} />No se carga</label></div></div>
          <div id="dfDestinos" ${seCarga ? '' : 'hidden'}><div class="dcp-form-head"><span class="label" style="margin:0">Salas y TMS donde se carga</span><button type="button" class="py-link" id="dfTodas">Elegir todas</button></div>
            <div class="dcp-form-dest">${destinosF.map((x) => { const a = actuales.get(x.clave); return `<div class="py-complejo-row dcp-fd"><label><input type="checkbox" data-clave="${x.clave}" ${a ? 'checked' : ''} />${h(x.nombre)}</label><label class="dcp-fd-fecha">Cargado el <input type="date" data-fecha="${x.clave}" max="${hoy}" value="${a && a.cargado_en ? h(String(a.cargado_en).slice(0, 10)) : ''}" ${a ? '' : 'disabled'} aria-label="Fecha de carga en ${h(x.nombre)}" /></label></div>`; }).join('')}</div>
            <p class="note" style="margin:6px 0 0">Dejá la fecha vacía si todavía no se cargó en esa sala: después la tildás desde la tarjeta.</p>
            <p class="dcp-auto">${ic('server')}<span>Cada sala con fecha de carga se suma sola a su Contenido de servidores. Si le sacás la fecha, se quita de ahí (si nadie lo autorizó ni lo editó).</span></p></div>
          <div class="field" style="margin-top:12px"><label for="dfNota">Nota (opcional)</label><input id="dfNota" maxlength="300" value="${item && item.nota ? h(item.nota) : ''}" placeholder="Llegó con KDM hasta el 20/12" autocomplete="off" /></div>`,
        acciones: `<button type="button" class="btn py-cta" data-ok>${ic('check')}${item ? 'Guardar cambios' : 'Registrar DCP'}</button>`,
      });
      const $ = (s) => dlg.el.querySelector(s);
      dlg.el.querySelectorAll('[name="dfSe"]').forEach((r) => r.addEventListener('change', () => { $('#dfDestinos').hidden = $('[name="dfSe"]:checked').value !== '1'; }));
      dlg.el.querySelectorAll('[data-clave]').forEach((cb) => cb.addEventListener('change', () => { const f = $(`[data-fecha="${cb.dataset.clave}"]`); f.disabled = !cb.checked; if (!cb.checked) f.value = ''; }));
      $('#dfTodas').addEventListener('click', () => dlg.el.querySelectorAll('[data-clave]').forEach((cb) => { if (!cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('change')); } }));
      $('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const se = $('[name="dfSe"]:checked').value === '1';
        const body = {
          sucursal_id: comp.id, dcp: $('#dfDcp').value, fecha_ingreso: $('#dfFecha').value, numero_copia: $('#dfCopia').value, recibido_por: Number($('#dfRecibe').value), se_carga: se, nota: $('#dfNota').value,
          cargas: se ? [...dlg.el.querySelectorAll('[data-clave]:checked')].map((cb) => ({ clave: cb.dataset.clave, cargado_en: $(`[data-fecha="${cb.dataset.clave}"]`).value || null })) : [],
        };
        if (!body.dcp.trim()) { dlg.error('Escribí el nombre o título del DCP.'); $('#dfDcp').focus(); return; }
        if (se && !body.cargas.length) { dlg.error('Elegí al menos una sala o el TMS, o marcá "No se carga".'); return; }
        try {
          const r = item ? await PY.patch(`/dcp/${item.id}`, body) : await PY.post('/dcp', body);
          const sv = r.servidores || { sumados: [], quitados: [], avisos: [] };
          dlg.cerrar();
          showToast(`${item ? 'DCP actualizado' : 'DCP registrado'}${sv.sumados.length ? `. Sumado al Contenido de servidores de ${lista(sv.sumados)}` : ''}${sv.quitados.length ? `. Se quitó del de ${lista(sv.quitados)}` : ''}`, 'success', 6000);
          if (sv.avisos.length) showToast(sv.avisos.join(' '), 'warning', 12000);
          await cargar(item ? item.id : r.id);
        } catch (e) { dlg.error(e.message); }
      }));
    }

    // ---------- tildar una sala o el TMS ----------
    // Cargar siempre suma el DCP al Contenido de servidores de esa sala (sin
    // duplicados); destildar lo quita si entró desde acá y no se tocó.
    async function marcar(item, carga, cargado, extra = {}) {
      try {
        const r = await PY.put(`/dcp/${item.id}/cargas/${carga.clave}`, { cargado, ...extra });
        if (r.aviso) showToast(r.aviso, 'warning', 10000);
        else showToast(cargado ? `${carga.nombre}: cargado${r.sumado ? ' y sumado al Contenido de servidores' : ''}` : `${carga.nombre} vuelve a pendiente${r.quitado ? ' y se quitó del Contenido de servidores' : ''}`, 'success');
        await cargar(item.id, carga.clave);
      } catch (e) { showToast(e.message, 'error', 8000); }
    }
    function pedirFecha(item, carga, titulo, texto) {
      const dlg = PY.dialogo({
        titulo, sub: item.dcp,
        cuerpo: `${texto ? `<p class="note" style="margin:0 0 10px">${texto}</p>` : ''}<div class="field"><label for="dtFecha">Fecha de carga</label><input type="date" id="dtFecha" max="${hoy}" value="${hoy}" /></div>
          <p class="dcp-auto">${ic('server')}<span>Se suma solo al Contenido de servidores de ${h(carga.nombre)}.</span></p>`,
        acciones: `<button type="button" class="btn py-cta" data-ok>${ic('check')}Marcar cargado</button>`,
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const fecha = dlg.el.querySelector('#dtFecha').value || hoy;
        dlg.cerrar(); await marcar(item, carga, true, { fecha });
      }));
    }
    function tildar(item, carga) {
      if (carga.estado_carga === 'borrado') {
        pedirFecha(item, carga, `¿Se volvió a cargar en ${carga.nombre}?`, `Se borró de ${h(carga.nombre)} el ${h(PY.fecha(carga.borrado_en))} (confirmado en Contenido de servidores).`);
        return;
      }
      if (carga.cargado_en) {
        confirmDialog({ title: `¿${carga.nombre} todavía no lo tiene?`, message: `"${item.dcp}" vuelve a quedar pendiente en ${carga.nombre}.\n\nSi entró al Contenido de servidores desde Carga de DCP y nadie lo autorizó ni lo editó, se quita de ahí también. Si no, queda como está y te avisamos.`, confirmText: 'Pasar a pendiente' }).then((si) => { if (si) marcar(item, carga, false); });
        return;
      }
      pedirFecha(item, carga, `Cargado en ${carga.nombre}`, '');
    }
    // Sumar salas (o el TMS) que no estaban elegidas, cada una con su fecha.
    function sumarSalas(item) {
      const comp = complejoDe(item); if (!comp) return;
      const ya = new Set(item.cargas.map((x) => x.clave));
      const faltan = [{ clave: 'tms', nombre: 'TMS' }, ...comp.salas.filter((s) => s.activa).map((s) => ({ clave: `s${s.id}`, nombre: s.nombre || `Sala ${s.numero}` }))].filter((x) => !ya.has(x.clave));
      if (!faltan.length) { showToast('Ya están elegidas todas las salas y el TMS.', 'info'); return; }
      const dlg = PY.dialogo({
        titulo: 'Cargar en otras salas', sub: item.dcp,
        cuerpo: `<div class="dcp-form-dest">${faltan.map((x) => `<div class="py-complejo-row dcp-fd"><label><input type="checkbox" data-mas="${x.clave}" />${h(x.nombre)}</label><label class="dcp-fd-fecha">Cargado el <input type="date" data-mas-f="${x.clave}" max="${hoy}" value="${hoy}" disabled aria-label="Fecha de carga en ${h(x.nombre)}" /></label></div>`).join('')}</div>
          <p class="dcp-auto">${ic('server')}<span>Cada sala que tildes se suma sola a su Contenido de servidores.</span></p>`,
        acciones: `<button type="button" class="btn py-cta" data-ok>${ic('check')}Marcar cargado</button>`,
      });
      dlg.el.querySelectorAll('[data-mas]').forEach((cb) => cb.addEventListener('change', () => { dlg.el.querySelector(`[data-mas-f="${cb.dataset.mas}"]`).disabled = !cb.checked; }));
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const elegidas = [...dlg.el.querySelectorAll('[data-mas]:checked')].map((cb) => ({ clave: cb.dataset.mas, nombre: faltan.find((x) => x.clave === cb.dataset.mas).nombre, fecha: dlg.el.querySelector(`[data-mas-f="${cb.dataset.mas}"]`).value || hoy }));
        if (!elegidas.length) { dlg.error('Tildá al menos una sala.'); return; }
        try {
          for (const x of elegidas) await PY.put(`/dcp/${item.id}/cargas/${x.clave}`, { cargado: true, fecha: x.fecha });
          dlg.cerrar(); showToast(`${lista(elegidas.map((x) => x.nombre))}: cargado y sumado al Contenido de servidores`, 'success'); await cargar(item.id);
        } catch (e) { dlg.error(e.message); await cargar(item.id); }
      }));
    }

    // ---------- lista ----------
    const ESTADO_CARGA = { cargado: 'Cargado', pendiente: 'Pendiente', borrado: 'Borrado del servidor' };
    function chipCarga(x) {
      const est = x.estado_carga || (x.cargado_en ? 'cargado' : 'pendiente');
      const f = x.cargado_en ? PY.fecha(String(x.cargado_en).slice(0, 10)) : '';
      const titulo = est === 'borrado' ? `Cargado el ${f}. Borrado del servidor el ${PY.fecha(x.borrado_en)}` : est === 'cargado' ? `Cargado el ${f}${x.cargado_por ? ` por ${x.cargado_por}` : ''}` : 'Pendiente: tocá cuando esté cargado';
      const icono = est === 'cargado' ? ic('check') : est === 'borrado' ? ic('trash') : '';
      const pie = est === 'borrado' ? `Borrado el ${PY.fecha(x.borrado_en)}` : est === 'cargado' ? f : '';
      return `<button type="button" class="dcp-dest ${est}" data-clave="${x.clave}" aria-pressed="${est === 'cargado'}" ${d.puede.editar ? '' : 'disabled'} title="${h(titulo)}"><i aria-hidden="true">${icono}</i><span>${h(x.nombre)}</span>${pie ? `<small>${h(pie)}</small>` : ''}<span class="py-sr">: ${ESTADO_CARGA[est]}</span></button>`;
    }
    function tarjeta(i) {
      const e = ESTADO[i.estado]; const hechas = i.cargas.filter((x) => x.cargado_en).length;
      const puedeEditar = d.puede.editar;
      return `<article class="py-card dcp-card ${i.estado}" data-id="${i.id}">
        <header><span class="dcp-fecha">${ic('calendar')}${h(PY.fecha(i.fecha_ingreso))}</span>${chip(e.chip, e.t, e.icono)}</header>
        <h3>${h(i.dcp)}</h3>
        <p class="dcp-meta">${d.todos ? `<b>${h(i.complejo)}</b> · ` : ''}${i.numero_copia ? `Copia ${h(i.numero_copia)} · ` : ''}${i.recibio ? `lo recibió ${h(i.recibio.split(' ')[0])}` : 'sin dato de quién lo recibió'}</p>
        ${i.se_carga ? `<div class="dcp-dests" role="group" aria-label="Salas y TMS">${i.cargas.map(chipCarga).join('')}${puedeEditar && complejoDe(i) ? `<button type="button" class="dcp-dest mas" data-mas title="Cargar en otra sala o en el TMS"><i aria-hidden="true">${ic('plus')}</i><span>Otra sala</span></button>` : ''}</div>
          <div class="dcp-prog">${PY.barra(i.cargas.length ? (hechas / i.cargas.length) * 100 : 0, i.estado === 'cargado' ? '' : 'blue')}<span>${hechas} de ${i.cargas.length}</span></div>`
          : `<p class="dcp-nocarga">${ic('minus')}Se recibió y no se carga en ninguna sala.</p>`}
        ${i.nota ? `<p class="dcp-nota">${h(i.nota)}</p>` : ''}
        ${puedeEditar || d.puede.borrar ? `<footer>${puedeEditar ? `<button type="button" class="btn secondary small" data-editar>${ic('edit')}Editar</button>` : ''}${d.puede.borrar ? `<button type="button" class="py-cont-x" data-borrar aria-label="Borrar ${h(i.dcp)}">${ic('trash')}</button>` : ''}</footer>` : ''}
      </article>`;
    }
    function pintarEstados() {
      cont.querySelector('#dcEstados').innerHTML = Object.entries(ESTADO).map(([k, e]) => `<button type="button" class="dcp-estado ${k}" data-estado="${k}" aria-pressed="${st.estado === k}"><span>${ic(e.icono)}${e.t}</span><b>${d.cuentas[k]}</b><em>${e.ayuda}</em></button>`).join('');
      cont.querySelectorAll('[data-estado]').forEach((b) => b.addEventListener('click', () => { st.estado = st.estado === b.dataset.estado ? '' : b.dataset.estado; PY.url({ estado: st.estado }); cargar(); }));
    }
    async function cargar(resaltar, clave) {
      const qs = new URLSearchParams({ sucursal_id: S.sid });
      for (const k of ['estado', 'destino', 'q', 'from', 'to']) if (st[k]) qs.set(k, st[k]);
      d = await PY.get(`/dcp?${qs}`);
      const nuevo = document.getElementById('dcNuevo'); if (nuevo) nuevo.hidden = !d.puede.editar;
      pintarEstados();
      const filtrando = st.estado || st.destino || st.q || st.from || st.to;
      if (!d.items.length) {
        el.innerHTML = !d.total
          ? PY.vacio({ icono: 'disc', titulo: c ? `Todavía no se registró ningún DCP en ${c.name}` : 'Todavía no se registró ningún DCP', texto: 'Cuando llegue un DCP, anotalo acá: quién lo recibió, qué copia es y en qué salas se carga. Después vas tildando cada sala.', accion: c && d.puede.editar ? { id: 'nuevo', texto: 'Registrar DCP' } : null })
          : PY.vacio({ icono: 'search', titulo: 'Ningún DCP con esos filtros', texto: filtrando ? 'Probá con otras fechas, otro estado u otra sala.' : '' });
        const b = el.querySelector('[data-accion="nuevo"]'); if (b) b.addEventListener('click', () => formulario(null));
        return;
      }
      el.innerHTML = `<div class="dcp-grid">${d.items.map(tarjeta).join('')}</div>${d.hay_mas ? '<p class="note" style="margin-top:10px">Hay más DCP que los que se muestran: afiná la búsqueda o el rango de fechas.</p>' : ''}${!c ? '<p class="note" style="margin-top:10px">Para registrar un DCP, elegí un complejo arriba.</p>' : ''}`;
      if (resaltar) {
        const t = el.querySelector(`[data-id="${resaltar}"]`);
        if (t) { t.classList.add('py-saved'); const ch = clave && t.querySelector(`.dcp-dest[data-clave="${clave}"]`); if (ch) ch.classList.add('recien'); }
      }
    }
    el.addEventListener('click', async (ev) => {
      const card = ev.target.closest('.dcp-card'); if (!card || !d) return;
      const item = d.items.find((x) => x.id === Number(card.dataset.id)); if (!item) return;
      const dest = ev.target.closest('.dcp-dest');
      if (dest && dest.hasAttribute('data-mas')) { sumarSalas(item); return; }
      if (dest) { tildar(item, item.cargas.find((x) => x.clave === dest.dataset.clave)); return; }
      if (ev.target.closest('[data-editar]')) { formulario(item); return; }
      if (ev.target.closest('[data-borrar]')) {
        if (!(await confirmDialog({ title: `¿Borrar "${item.dcp}"?`, message: 'Se borra el registro del ingreso y en qué salas estaba tildado. No cambia el Contenido de servidores: lo que ya está ahí sigue estando.', confirmText: 'Borrar', danger: true }))) return;
        try { await PY.del(`/dcp/${item.id}`); showToast('DCP borrado', 'success'); await cargar(); } catch (e) { showToast(e.message, 'error', 8000); }
      }
    });
    const seguro = async () => { try { await cargar(); } catch (e) { showToast(e.message, 'error'); } };
    const buscador = cont.querySelector('#dcQ');
    buscador.addEventListener('input', debounce(async () => { st.q = buscador.value.trim(); buscador.parentElement.classList.add('busy'); await seguro(); buscador.parentElement.classList.remove('busy'); }, 240));
    for (const [id, k] of [['#dcFrom', 'from'], ['#dcTo', 'to'], ['#dcDest', 'destino']]) { const x = cont.querySelector(id); if (x) x.addEventListener('change', () => { st[k] = x.value; seguro(); }); }
    const bn = document.getElementById('dcNuevo'); if (bn) bn.addEventListener('click', () => formulario(null));
    await cargar();
  };
})();
