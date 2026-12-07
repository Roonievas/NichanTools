// ---------------------------------------------------------------------
// Módulo Proyección: vistas Equipos, Horas de lámparas y Limpieza.
// ---------------------------------------------------------------------
(() => {
  const { U, S, ic, h, chip, num, fecha } = PY;
  const LAMP_CHIP = { sin_dato: ['neutral', 'question'], en_rango: ['ok', 'check'], cambiar_pronto: ['warn', 'triangle'], excedida: ['solid-bad', 'alert'] };
  const LIMP_CHIP = { sin_dato: ['neutral', 'question'], al_dia: ['ok', 'check'], esta_semana: ['warn', 'clock'], vencida: ['solid-bad', 'alert'] };
  const lampChip = (e) => chip(LAMP_CHIP[e][0], U.LAMPARA_LABEL[e], LAMP_CHIP[e][1]);
  const limpChip = (e) => chip(LIMP_CHIP[e][0], U.LIMPIEZA_LABEL[e], LIMP_CHIP[e][1]);
  const SEMAFORO_TXT = { verde: 'Al día', naranja: 'Lámpara por cambiar o limpieza esta semana', rojo: 'Lámpara excedida o limpieza vencida', gris: 'Sin equipo' };

  // ---------- configuración del complejo (umbral y frecuencias) ----------
  function configurar(alGuardar) {
    const c = PY.complejo();
    const d = PY.dialogo({
      titulo: 'Avisos y frecuencias', sub: `${c.name}. Vale para todas las salas del complejo.`,
      cuerpo: `
        <div class="field"><label for="cfU">Avisar "cambiar pronto" cuando a la lámpara le queden (horas)</label><input id="cfU" type="number" inputmode="numeric" min="1" max="5000" value="${c.umbral_lampara_h}" /></div>
        <div class="py-grid2">
          <div class="field"><label for="cfF">Limpieza de filtros: cada (meses)</label><input id="cfF" type="number" inputmode="numeric" min="1" max="36" value="${c.limp_filtros_meses}" /></div>
          <div class="field"><label for="cfP">Limpieza de proyector: cada (meses)</label><input id="cfP" type="number" inputmode="numeric" min="1" max="36" value="${c.limp_proyector_meses}" /></div>
        </div>`,
      acciones: '<button type="button" class="btn py-cta" data-ok>Guardar</button>',
    });
    d.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
      try {
        const r = await PY.put(`/complejos/${c.id}`, { umbral_lampara_h: d.el.querySelector('#cfU').value, limp_filtros_meses: d.el.querySelector('#cfF').value, limp_proyector_meses: d.el.querySelector('#cfP').value });
        Object.assign(c, { umbral_lampara_h: r.config.umbral_lampara_h, limp_filtros_meses: r.config.limp_filtros_meses, limp_proyector_meses: r.config.limp_proyector_meses });
        d.cerrar(); showToast('Configuración guardada', 'success');
        if (alGuardar) alGuardar();
      } catch (e) { d.error(e.message); }
    }));
  }

  // =====================================================================
  // Equipos
  // =====================================================================
  const GRUPOS = [
    ['Proyector', [['proyector_modelo', 'Modelo'], ['lente', 'Lente'], ['conversor', 'Conversor'], ['es_3d', '3D']]],
    ['Servidor', [['servidor_modelo', 'Modelo'], ['servidor_serie', 'N.º de serie'], ['software', 'Software']]],
    ['Sonido', [['procesador', 'Procesador'], ['potencias', 'Potencias'], ['potencias_watts', 'Watts'], ['parlantes', 'Parlantes'], ['parlantes_cantidad', 'Cantidad']]],
    ['Lámpara y pantalla', [['lampara_tipo', 'Lámpara'], ['lampara_vida_util_h', 'Vida útil'], ['pantalla_m', 'Pantalla']]],
  ];
  function valorCampo(e, k) {
    const v = e[k];
    if (v === null || v === undefined || v === '') return null;
    if (k === 'es_3d') return Number(v) === 1 ? 'Sí' : 'No';
    if (k === 'pantalla_m') return `${num(v)} m`;
    if (k === 'lampara_vida_util_h') return `${num(v)} h`;
    return String(v);
  }

  function formEquipo(e, salaFija) {
    const c = PY.complejo();
    const v = (k) => (e && e[k] != null ? h(k === 'pantalla_m' || k === 'lampara_vida_util_h' ? num(e[k]) : e[k]) : '');
    const txt = (k, label, extra = '') => `<div class="field"><label for="eq_${k}">${label}</label><input id="eq_${k}" data-k="${k}" value="${v(k)}" ${extra} /></div>`;
    const tres = e && e.es_3d != null ? String(Number(e.es_3d)) : '';
    return `
      ${e ? '' : `<div class="field"><label for="eq_sala">Sala</label><select id="eq_sala">${c.salas.filter((s) => s.activa).map((s) => `<option value="${s.id}" ${salaFija === s.id ? 'selected' : ''}>${h(s.nombre)}</option>`).join('')}<option value="">Sin sala por ahora</option></select></div>`}
      <h4 class="py-formsec">Proyector</h4>
      ${txt('proyector_modelo', 'Modelo', 'required placeholder="Barco DP2K-32B"')}
      ${txt('lente', 'Lente')}
      <div class="py-grid2">${txt('conversor', 'Conversor')}<div class="field"><label for="eq_es_3d">3D</label><select id="eq_es_3d" data-k="es_3d"><option value="" ${tres === '' ? 'selected' : ''}>Sin dato</option><option value="1" ${tres === '1' ? 'selected' : ''}>Sí</option><option value="0" ${tres === '0' ? 'selected' : ''}>No</option></select></div></div>
      <h4 class="py-formsec">Servidor</h4>
      ${txt('servidor_modelo', 'Modelo')}
      <div class="py-grid2">${txt('servidor_serie', 'N.º de serie')}${txt('software', 'Versión de software')}</div>
      <h4 class="py-formsec">Sonido</h4>
      <div class="py-grid2">${txt('procesador', 'Procesador')}${txt('potencias', 'Potencias (modelo)')}</div>
      <div class="py-grid3">${txt('potencias_watts', 'Watts de potencias')}${txt('parlantes', 'Parlantes')}${txt('parlantes_cantidad', 'Cantidad')}</div>
      <h4 class="py-formsec">Lámpara y pantalla</h4>
      <div class="py-grid3">${txt('lampara_tipo', 'Tipo o potencia', 'placeholder="6000 W"')}${txt('lampara_vida_util_h', 'Vida útil (h)', 'inputmode="decimal" placeholder="2.000"')}${txt('pantalla_m', 'Pantalla (m)', 'inputmode="decimal" placeholder="13,9"')}</div>
      <p class="hint" style="margin-top:-4px">Los proyectores NEC llevan 2 lámparas: estos datos son los de la Lámpara 1. La Lámpara 2 se completa en Horas de lámparas.</p>
      ${PY.S.user && PY.S.user.role === 'admin_general' ? `<div class="field"><label for="eq_cantidad_lamparas">Cantidad de lámparas</label><select id="eq_cantidad_lamparas" data-k="cantidad_lamparas">${[['', 'Automática: 2 si es NEC, 1 en el resto'], ['1', '1 lámpara'], ['2', '2 lámparas']].map(([val, lbl]) => `<option value="${val}" ${String(e && e.cantidad_lamparas != null ? e.cantidad_lamparas : '') === val ? 'selected' : ''}>${lbl}</option>`).join('')}</select><span class="hint">Cambiala solo si aparece otro modelo con 2 lámparas.</span></div>` : ''}`;
  }
  function leerForm(el) {
    const out = {};
    el.querySelectorAll('[data-k]').forEach((i) => { out[i.dataset.k] = i.value; });
    return out;
  }

  PY.vistas.equipos = async ({ cont }) => {
    const c = PY.complejo();
    const p = PY.puede();
    PY.encabezado({
      migas: PY.migasComplejo(`${c.salas.filter((s) => s.activa).length} salas`), titulo: 'Equipos de cada sala',
      acciones: `${p.config ? `<button type="button" class="btn secondary" id="eqSalas">${ic('gear')}Salas</button>` : ''}${p.editar ? `<button type="button" class="btn secondary" id="eqImp">${ic('upload')}Importar desde Excel</button><button type="button" class="btn py-cta" id="eqNuevo">${ic('plus')}Agregar equipo</button>` : ''}`,
    });
    cont.innerHTML = PY.esqueleto('split');
    const q = new URLSearchParams(location.search);
    let selSala = q.get('sala') ? Number(q.get('sala')) : null; let selEquipo = q.get('equipo') ? Number(q.get('equipo')) : null;
    let data;

    async function cargar() {
      data = await PY.get(`/equipos?sucursal_id=${c.id}`);
      const salas = data.salas.filter((s) => Number(s.activa) === 1);
      if (!data.equipos.length) {
        cont.innerHTML = PY.vacio({ icono: 'projector', titulo: `Todavía no hay equipos cargados en ${c.name}`, texto: 'Cargá la ficha de cada proyector a mano o importá la planilla "Información de proyectores".', accion: p.editar ? { id: 'nuevo', texto: 'Agregar equipo' } : null });
        const b = cont.querySelector('[data-accion="nuevo"]'); if (b) b.addEventListener('click', () => nuevo(null));
        return;
      }
      const sueltos = data.equipos.filter((e) => e.sala_id == null);
      const filas = [...salas.map((s) => ({ sala: s, eq: data.equipos.find((e) => e.sala_id === Number(s.id)) || null })), ...sueltos.map((e) => ({ sala: null, eq: e }))];
      let actual = filas.find((f) => (selEquipo && f.eq && f.eq.id === selEquipo) || (selSala && f.sala && Number(f.sala.id) === selSala)) || filas.find((f) => f.eq) || filas[0];
      cont.innerHTML = `<div class="py-split"><nav class="py-list h" aria-label="Salas">${filas.map((f, i) => {
        const sem = f.eq ? f.eq.semaforo : 'gris';
        return `<button type="button" class="py-item" data-i="${i}" aria-current="${f === actual}">
          <span class="py-num">${f.sala ? h(f.sala.numero) : '–'}</span>
          <span class="py-item-txt"><b>${f.eq ? h(f.eq.proyector_modelo || 'Sin modelo') : 'Sin equipo'}</b><small>${f.eq ? h([f.eq.servidor_modelo, f.eq.pantalla_m != null ? `${num(f.eq.pantalla_m)} m` : null].filter(Boolean).join(' · ') || (f.sala ? f.sala.nombre : 'Sin sala')) : h(f.sala.nombre)}</small></span>
          <span class="py-dot ${sem === 'verde' ? '' : sem}" title="${h(SEMAFORO_TXT[sem])}"></span><span class="py-sr">${h(SEMAFORO_TXT[sem])}</span>
        </button>`;
      }).join('')}</nav><div id="eqFicha"></div></div>`;
      cont.querySelectorAll('.py-item').forEach((b) => b.addEventListener('click', () => {
        actual = filas[Number(b.dataset.i)];
        selSala = actual.sala ? Number(actual.sala.id) : null; selEquipo = actual.eq ? actual.eq.id : null;
        cont.querySelectorAll('.py-item').forEach((x) => x.setAttribute('aria-current', String(x === b)));
        ficha(actual);
      }));
      await ficha(actual);
    }

    async function ficha(f) {
      const box = cont.querySelector('#eqFicha');
      if (!f.eq) {
        box.innerHTML = PY.vacio({ icono: 'projector', titulo: `${f.sala.nombre} todavía no tiene un equipo`, texto: 'Cargá la ficha del proyector de esta sala o mové acá un equipo de otra.', accion: p.editar ? { id: 'nuevo', texto: `Cargar el equipo de ${f.sala.nombre}` } : null });
        const b = box.querySelector('[data-accion="nuevo"]'); if (b) b.addEventListener('click', () => nuevo(Number(f.sala.id)));
        return;
      }
      box.innerHTML = '<div class="py-skel" style="height:112px;margin-bottom:14px"></div><div class="py-skel" style="height:280px"></div>';
      const d = await PY.get(`/equipos/${f.eq.id}`);
      const e = d.equipo; const est = d.estado;
      const sub = [e.pantalla_m != null ? `Pantalla de ${num(e.pantalla_m)} m` : null, e.es_3d == null ? null : (Number(e.es_3d) ? 'Con 3D' : 'Sin 3D'), e.procesador].filter(Boolean).join(' · ');
      const ultLimp = [est.limpieza.proyector.ultima, est.limpieza.filtros.ultima].filter(Boolean).sort().pop();
      const eventos = [
        ...d.historial.map((x) => ({ fecha: x.fecha, txt: x.detalle, por: x.por, id: x.id })),
        ...d.limpiezas.map((x) => ({ fecha: x.fecha, txt: `Limpieza de ${[Number(x.proyector) ? 'proyector' : null, Number(x.filtros) ? 'filtros' : null].filter(Boolean).join(' y ')}`, por: x.hecho_por, id: 1e9 + x.id })),
      ].sort((a, b) => (b.fecha.localeCompare(a.fecha)) || (b.id - a.id));
      box.innerHTML = `
        <div class="py-hero">
          <div class="py-hero-main"><p class="py-crumb caps">${h(est.sala_nombre || 'Sin sala')} · ${h(c.name)}</p><h2>${h(e.proyector_modelo || 'Sin modelo')}</h2><p>${h(sub || 'Faltan cargar los datos de pantalla y sonido')}</p></div>
          <div class="py-hero-stats">
            ${est.lamparas.map((l) => `<div class="py-stat"><span>${h(l.nombre)}</span><b>${l.usadas != null ? `${num(l.usadas)} h` : '—'}</b></div>`).join('')}
            <div class="py-stat"><span>Última limpieza</span><b>${ultLimp ? fecha(ultLimp) : '—'}</b></div>
            ${p.editar ? `<div class="py-hero-acts"><button type="button" class="btn" id="eqEditar">${ic('edit')}Editar</button><button type="button" class="btn" id="eqMover">${ic('swap')}Mover de sala</button></div>` : ''}
          </div>
        </div>
        <div class="py-chips" style="margin-top:12px">${est.lamparas.map((l) => `${est.lamparas.length > 1 ? chip(LAMP_CHIP[l.estado][0], `${l.nombre}: ${U.LAMPARA_LABEL[l.estado].toLowerCase()}`, LAMP_CHIP[l.estado][1]) : lampChip(l.estado)}<span class="py-chip plain neutral">${ic('bulb')}${h(l.estado === 'sin_dato' || est.lamparas.length > 1 ? `${l.nombre}: ${l.texto}` : l.texto)}</span>`).join('')}${chip(LIMP_CHIP[est.limpieza.proyector.estado][0], `Proyector: ${U.LIMPIEZA_LABEL[est.limpieza.proyector.estado].toLowerCase()}`, LIMP_CHIP[est.limpieza.proyector.estado][1])}${chip(LIMP_CHIP[est.limpieza.filtros.estado][0], `Filtros: ${U.LIMPIEZA_LABEL[est.limpieza.filtros.estado].toLowerCase()}`, LIMP_CHIP[est.limpieza.filtros.estado][1])}</div>
        <div class="py-cards2">${GRUPOS.map(([titulo, campos]) => `<section class="py-card pad"><h3>${h(titulo)}</h3><dl class="py-dl">${campos.map(([k, l]) => {
          const val = valorCampo(e, k);
          return `<dt>${h(l)}</dt><dd>${val !== null ? h(val) : (p.editar ? `<button type="button" class="py-falta" data-falta="${k}">— falta cargar</button>` : '<span class="py-falta" style="cursor:default;border:0">— falta cargar</span>')}</dd>`;
        }).join('')}</dl></section>`).join('')}</div>
        <section class="py-card pad" style="margin-top:14px"><h3 style="margin:0 0 12px;font-size:17px">Historial del equipo</h3>
          ${eventos.length ? `<ol class="py-tl">${eventos.slice(0, 40).map((x) => `<li><time datetime="${x.fecha}">${h(U.fechaCorta(x.fecha))}</time><span>${h(x.txt)}${x.por ? `<small>${h(x.por)}</small>` : ''}</span></li>`).join('')}</ol>` : '<p class="note">Todavía no hay movimientos.</p>'}
        </section>`;
      const editar = (foco) => {
        const dlg = PY.dialogo({ titulo: `Editar ${est.sala_nombre || 'equipo'}`, sub: 'Los cambios quedan en el historial del equipo.', ancho: true, cuerpo: formEquipo(e), acciones: '<button type="button" class="btn py-cta" data-ok>Guardar cambios</button>' });
        if (foco) { const i = dlg.el.querySelector(`[data-k="${foco}"]`); if (i) setTimeout(() => i.focus(), 60); }
        dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
          try { await PY.patch(`/equipos/${e.id}`, leerForm(dlg.el)); dlg.cerrar(); showToast('Cambios guardados', 'success'); selEquipo = e.id; await cargar(); } catch (err) { dlg.error(err.message); }
        }));
      };
      const be = box.querySelector('#eqEditar'); if (be) be.addEventListener('click', () => editar(null));
      box.querySelectorAll('[data-falta]').forEach((b) => b.addEventListener('click', () => editar(b.dataset.falta)));
      const bm = box.querySelector('#eqMover');
      if (bm) bm.addEventListener('click', () => {
        const dlg = PY.dialogo({
          titulo: 'Mover el equipo de sala', sub: `${e.proyector_modelo}. Sus horas de lámpara, limpiezas y cambios lo acompañan.`,
          cuerpo: `<div class="field"><label for="mvSala">Sala nueva</label><select id="mvSala">${c.salas.filter((s) => s.activa && s.id !== est.sala_id).map((s) => { const oc = data.equipos.find((x) => x.sala_id === s.id); return `<option value="${s.id}" data-oc="${oc ? h(oc.proyector_modelo || 'otro equipo') : ''}">${h(s.nombre)}${oc ? ` (hoy: ${h(oc.proyector_modelo || 'otro equipo')})` : ' (libre)'}</option>`; }).join('')}<option value="">Sacarlo de la sala</option></select></div><p class="note" id="mvNota"></p>`,
          acciones: '<button type="button" class="btn py-cta" data-ok>Mover</button>',
        });
        const sel = dlg.el.querySelector('#mvSala'); const nota = dlg.el.querySelector('#mvNota');
        const act = () => { const oc = sel.selectedOptions[0].dataset.oc; nota.textContent = oc ? `Esa sala ya tiene el ${oc}: se intercambian los dos equipos.` : ''; };
        sel.addEventListener('change', act); act();
        dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
          try {
            await PY.patch(`/equipos/${e.id}`, { sala_id: sel.value ? Number(sel.value) : null, intercambiar: !!sel.selectedOptions[0].dataset.oc });
            dlg.cerrar(); showToast('Equipo movido', 'success'); selEquipo = e.id; selSala = null; await cargar();
          } catch (err) { dlg.error(err.message); }
        }, 'Moviendo…'));
      });
    }

    function nuevo(salaId) {
      const dlg = PY.dialogo({ titulo: 'Agregar equipo', sub: `${c.name}. Solo el modelo es obligatorio; el resto se puede completar después.`, ancho: true, cuerpo: formEquipo(null, salaId), acciones: '<button type="button" class="btn py-cta" data-ok>Guardar equipo</button>' });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try {
          const sala = dlg.el.querySelector('#eq_sala').value;
          const r = await PY.post('/equipos', { ...leerForm(dlg.el), sucursal_id: c.id, sala_id: sala ? Number(sala) : null });
          dlg.cerrar(); showToast('Equipo guardado', 'success'); selEquipo = r.id; selSala = null; await cargar();
        } catch (err) { dlg.error(err.message); }
      }));
    }

    const bn = document.getElementById('eqNuevo'); if (bn) bn.addEventListener('click', () => nuevo(selSala));
    const bi = document.getElementById('eqImp');
    if (bi) bi.addEventListener('click', () => PY.importarExcel({
      titulo: 'Importar la planilla de proyectores', ruta: '/equipos/importar',
      ayuda: 'Se leen las columnas CINE, SALA, MODELO PROYECTOR, SERVIDOR, Nº DE SERVIDOR, SOFTWARE, M. DE PANTALLA, 3D, PROCESADOR, POTENCIA, WATTS DE POTENCIAS, PARLANTES, CANTIDAD y LENTE. Si la sala ya tiene equipo, se actualizan sus datos.',
      columnas: ['Fila', 'Complejo', 'Sala', 'Proyector', 'Servidor', 'Qué se hace'],
      fila: (f) => `<td>${f.fila}</td><td>${h(f.cine || '—')}</td><td>${h(f.sala || '—')}</td><td>${h(f.datos.proyector_modelo || '—')}</td><td>${h(f.datos.servidor_modelo || '—')}</td><td>${f.accion === 'crear' ? 'Se crea la ficha' : f.accion === 'actualizar' ? 'Se actualizan sus datos' : `No se importa: ${h(f.problema)}`}</td>`,
      resumen: (r) => `${r.crear} para crear, ${r.actualizar} para actualizar, ${r.omitir} sin importar`,
      alTerminar: () => { PY.get('/meta').then((m) => { S.meta = m; PY.render(); }); },
    }));
    const bs = document.getElementById('eqSalas');
    if (bs) bs.addEventListener('click', () => {
      const dlg = PY.dialogo({
        titulo: `Salas de ${c.name}`, sub: 'Agregá una sala o desactivá una que ya no se usa.',
        cuerpo: `<div class="py-complejos">${c.salas.map((s) => `<div class="py-complejo-row"><label><input type="checkbox" data-sala="${s.id}" ${s.activa ? 'checked' : ''} />${h(s.nombre)}</label></div>`).join('')}</div>
          <div class="py-grid2" style="margin-top:14px"><div class="field"><label for="slNum">Agregar sala número</label><input id="slNum" type="number" inputmode="numeric" min="1" max="99" placeholder="${(c.salas.reduce((m, s) => Math.max(m, s.numero), 0)) + 1}" /></div></div>`,
        acciones: '<button type="button" class="btn py-cta" data-ok>Guardar</button>',
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try {
          for (const cb of dlg.el.querySelectorAll('[data-sala]')) {
            const s = c.salas.find((x) => x.id === Number(cb.dataset.sala));
            if (s.activa !== cb.checked) await PY.patch(`/salas/${s.id}`, { activa: cb.checked });
          }
          const n = dlg.el.querySelector('#slNum').value;
          if (n) await PY.post('/salas', { sucursal_id: c.id, numero: Number(n) });
          S.meta = await PY.get('/meta');
          dlg.cerrar(); showToast('Salas guardadas', 'success'); PY.render();
        } catch (err) { dlg.error(err.message); }
      }));
    });
    await cargar();
  };

  // =====================================================================
  // Horas de lámparas
  // =====================================================================
  // Gráfico de línea: horas usadas en el tiempo, con la vida útil como
  // límite y los cambios de lámpara marcados. Una sola serie.
  function graficoLampara(box, d, eq) {
    const pts = d.controles.map((c) => ({ t: Date.parse(`${c.fecha}T12:00:00Z`), fecha: c.fecha, v: c.horas, por: c.por, cambio: c.cambio_id }));
    if (!pts.length) { box.innerHTML = '<p class="note">Todavía no hay controles cargados para este equipo.</p>'; return; }
    const W = 760; const H = 280; const m = { l: 52, r: 76, t: 18, b: 30 };
    const vida = d.vida_util_h;
    const t0 = pts[0].t; const t1 = pts.length > 1 ? pts[pts.length - 1].t : t0 + 86400000;
    const vmax = Math.max(...pts.map((p) => p.v), vida || 0) * 1.08 || 10;
    const x = (t) => m.l + ((t - t0) / (t1 - t0 || 1)) * (W - m.l - m.r);
    const y = (v) => H - m.b - (v / vmax) * (H - m.t - m.b);
    const paso = (() => { const bruto = vmax / 4; const p10 = 10 ** Math.floor(Math.log10(bruto)); return [1, 2, 2.5, 5, 10].map((k) => k * p10).find((s) => s >= bruto) || bruto; })();
    const ticks = []; for (let v = 0; v <= vmax; v += paso) ticks.push(v);
    // Un tramo por lámpara: la línea se corta en cada cambio.
    const tramos = []; let cur = [];
    pts.forEach((p, i) => { if (i && p.cambio !== pts[i - 1].cambio) { tramos.push(cur); cur = []; } cur.push(p); });
    tramos.push(cur);
    const ult = pts[pts.length - 1];
    const fechasEje = pts.length <= 6 ? pts : [pts[0], pts[Math.floor(pts.length / 3)], pts[Math.floor((2 * pts.length) / 3)], ult];
    const cambios = d.cambios.filter((c) => { const t = Date.parse(`${c.fecha}T12:00:00Z`); return t >= t0 && t <= t1; });
    box.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Horas de lámpara de ${h(eq.sala_nombre || 'este equipo')} en el tiempo. Último control: ${num(ult.v)} horas el ${fecha(ult.fecha)}.">
        ${ticks.map((v) => `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`).join('')}
        ${[...new Map(fechasEje.map((p) => [p.fecha, p])).values()].map((p) => `<text class="axis" x="${x(p.t)}" y="${H - 8}" text-anchor="middle">${fecha(p.fecha)}</text>`).join('')}
        ${vida != null ? `<line class="limit" x1="${m.l}" x2="${W - m.r}" y1="${y(vida)}" y2="${y(vida)}"/><text class="limit-lbl" x="${W - m.r + 6}" y="${y(vida) + 4}">Vida útil</text><text class="limit-lbl" x="${W - m.r + 6}" y="${y(vida) + 17}" style="font-weight:500">${num(vida)} h</text>` : ''}
        ${cambios.map((c) => { const cx = x(Date.parse(`${c.fecha}T12:00:00Z`)); return `<line class="cambio" x1="${cx}" x2="${cx}" y1="${m.t}" y2="${H - m.b}"/><text class="cambio-lbl" x="${cx + 4}" y="${m.t + 9}">Cambio de lámpara</text>`; }).join('')}
        ${tramos.map((tr) => (tr.length > 1 ? `<path class="area" d="M${x(tr[0].t)},${y(0)} ${tr.map((p) => `L${x(p.t)},${y(p.v)}`).join(' ')} L${x(tr[tr.length - 1].t)},${y(0)} Z"/><path class="line" d="M${tr.map((p) => `${x(p.t)},${y(p.v)}`).join(' L')}"/>` : '')).join('')}
        <line class="cross" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" style="opacity:0"/>
        ${pts.map((p, i) => `<circle class="pt" data-i="${i}" cx="${x(p.t)}" cy="${y(p.v)}" r="${pts.length > 40 ? 2.5 : 4}"/>`).join('')}
        <text class="end-lbl" x="${x(ult.t) - 8}" y="${y(ult.v) + (vida != null && Math.abs(y(ult.v) - y(vida)) < 26 && ult.v <= vida ? 18 : -10)}" text-anchor="end">${num(ult.v)} h</text>
        <rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent" data-hit/>
      </svg><div class="py-tip" role="status"></div>`;
    const svg = box.querySelector('svg'); const tip = box.querySelector('.py-tip'); const cross = box.querySelector('.cross');
    const mostrar = (i) => {
      const p = pts[i]; const r = svg.getBoundingClientRect(); const k = r.width / W;
      cross.setAttribute('x1', x(p.t)); cross.setAttribute('x2', x(p.t)); cross.style.opacity = 1;
      tip.innerHTML = `<b>${num(p.v)} h</b><br>${fecha(p.fecha)}${p.por ? ` · ${h(p.por)}` : ''}${vida != null ? `<br>${p.v > vida ? `Pasada ${num(p.v - vida)} h` : `Quedaban ${num(vida - p.v)} h`}` : ''}`;
      tip.style.left = `${Math.max(70, Math.min(r.width - 70, x(p.t) * k))}px`; tip.style.top = `${y(p.v) * k}px`; tip.style.opacity = 1;
    };
    const ocultar = () => { tip.style.opacity = 0; cross.style.opacity = 0; };
    svg.querySelector('[data-hit]').addEventListener('pointermove', (ev) => {
      const r = svg.getBoundingClientRect(); const px = ((ev.clientX - r.left) / r.width) * W;
      let best = 0; pts.forEach((p, i) => { if (Math.abs(x(p.t) - px) < Math.abs(x(pts[best].t) - px)) best = i; });
      mostrar(best);
    });
    svg.addEventListener('pointerleave', ocultar);
  }

  PY.vistas.lamparas = async ({ cont }) => {
    const c = PY.complejo(); const p = PY.puede();
    cont.innerHTML = PY.esqueleto('grid', 8);
    let d = await PY.get(`/lamparas?sucursal_id=${c.id}`);
    let abierto = null;
    const cabecera = () => PY.encabezado({
      migas: PY.migasComplejo(d.ultimo_control ? `último control ${fecha(d.ultimo_control.fecha)}${d.ultimo_control.por ? ` por ${d.ultimo_control.por}` : ''}` : 'sin controles todavía'), titulo: 'Horas de lámparas',
      acciones: p.editar && d.equipos.length ? `<button type="button" class="btn secondary" id="lpCambio">${ic('swap')}Registrar cambio de lámpara</button><button type="button" class="btn py-cta" id="lpControl">${ic('edit')}Cargar control de hoy</button>` : '',
    });

    function pintar() {
      cabecera();
      if (!d.equipos.length) {
        cont.innerHTML = PY.vacio({ icono: 'bulb', titulo: `Todavía no hay equipos cargados en ${c.name}`, texto: 'Las horas de lámpara van atadas a cada equipo. Cargá primero los equipos de las salas.', accion: { id: 'equipos', texto: 'Ir a Equipos', icono: 'projector' } });
        cont.querySelector('[data-accion]').addEventListener('click', () => PY.ir('equipos'));
        return;
      }
      cont.innerHTML = `<div class="py-lamps">${d.equipos.map((e) => {
        // Proyector con 2 lámparas (NEC): una tarjeta con dos barras, cada una con su estado.
        if (e.lamparas.length > 1) {
          return `<article class="py-card py-lamp py-lamp2 ${e.lampara.estado}">
            <div class="py-lamp-top"><h2>${h(e.sala_nombre || e.proyector_modelo || 'Sin sala')}</h2><span class="py-chip plain neutral">${ic('bulb')}2 lámparas</span></div>
            ${e.lamparas.map((l) => {
              const pct = l.vida_util_h && l.usadas != null ? (l.usadas / l.vida_util_h) * 100 : 0;
              const tipo = l.estado === 'excedida' ? 'bad' : l.estado === 'cambiar_pronto' ? 'warn' : l.estado === 'sin_dato' ? 'gris' : '';
              const falta = l.vida_util_h == null;
              return `<button type="button" class="py-lamprow ${l.estado}" data-eq="${e.id}" data-n="${l.numero}" aria-expanded="${abierto === `${e.id}:${l.numero}`}" ${falta && p.editar ? 'data-completar' : ''}>
                <span class="py-lamprow-top"><b>${h(l.nombre)}</b><span class="n">${l.usadas != null ? num(l.usadas) : '—'} / ${l.vida_util_h != null ? num(l.vida_util_h) : '¿?'} h</span></span>
                ${PY.barra(pct, tipo)}
                <span class="py-lamprow-bot">${lampChip(l.estado)}<span>${falta ? (p.editar ? 'Tocá para completar sus datos' : 'Falta cargar la vida útil') : h(l.estado === 'sin_dato' ? 'Falta cargar el control' : l.estado === 'excedida' ? `Pasada ${num(-l.restantes)} h` : `Quedan ${num(l.restantes)} h`)}</span></span>
              </button>`;
            }).join('')}
          </article>`;
        }
        const l = e.lampara; const pct = l.vida_util_h && l.usadas != null ? (l.usadas / l.vida_util_h) * 100 : 0;
        const tipo = l.estado === 'excedida' ? 'bad' : l.estado === 'cambiar_pronto' ? 'warn' : l.estado === 'sin_dato' ? 'gris' : '';
        const grande = l.estado === 'sin_dato' ? `<b>—</b><span>${h(l.texto)}</span>` : l.estado === 'excedida' ? `<span>Pasada</span><b>${num(-l.restantes)} h</b>` : `<b>${num(l.restantes)} h</b><span>restantes</span>`;
        return `<button type="button" class="py-card py-lamp ${l.estado}" data-eq="${e.id}" data-n="1" aria-expanded="${abierto === `${e.id}:1`}">
          <div class="py-lamp-top"><h2>${h(e.sala_nombre || e.proyector_modelo || 'Sin sala')}</h2>${lampChip(l.estado)}</div>
          <div class="py-big">${grande}</div>
          ${PY.barra(pct, tipo)}
          <div class="py-two"><span>${l.usadas != null ? `${num(l.usadas)} h usadas` : 'Sin control cargado'}</span><span>Vida útil ${l.vida_util_h != null ? `${num(l.vida_util_h)} h` : '¿?'}</span></div>
          <div class="py-two"><span>${l.potencia ? `Lámpara ${h(l.potencia)}` : 'Lámpara sin dato'}</span><span>${l.uso_mes != null ? `+${num(l.uso_mes)} h en el mes` : (l.ultimo_control ? `Último control ${fecha(l.ultimo_control.fecha)}` : 'Sin control')}</span></div>
        </button>`;
      }).join('')}
        <aside class="py-howto"><h2>Cómo se calcula</h2><p>El proyeccionista carga solo las horas que marca el proyector. La app resta contra la vida útil de esa lámpara y avisa cuando quedan ${num(d.config.umbral_lampara_h)} h o menos. Al cambiar la lámpara, el contador vuelve a empezar y el cambio queda en el historial.</p>${d.equipos.some((e) => e.lamparas.length > 1) ? '<p>Los proyectores NEC tienen 2 lámparas: cada una lleva su vida útil, sus horas y sus avisos.</p>' : ''}${p.config ? `<button type="button" class="btn secondary" id="lpCfg" style="margin-top:14px">${ic('gear')}Cambiar el aviso</button>` : ''}${p.editar ? `<button type="button" class="btn secondary" id="lpImp" style="margin-top:8px">${ic('upload')}Importar historial</button>` : ''}</aside>
      </div><div id="lpChart"></div>`;
      if (abierto && !lampDe(abierto)) abierto = null;
      cont.querySelectorAll('[data-eq][data-n]').forEach((b) => b.addEventListener('click', () => (b.hasAttribute('data-completar') ? completar(Number(b.dataset.eq), Number(b.dataset.n)) : abrir(`${b.dataset.eq}:${b.dataset.n}`))));
      const bc = document.getElementById('lpControl'); if (bc) bc.addEventListener('click', control);
      const bk = document.getElementById('lpCambio'); if (bk) bk.addEventListener('click', () => cambio(abierto));
      const bg = cont.querySelector('#lpCfg'); if (bg) bg.addEventListener('click', () => configurar(recargar));
      const bi = cont.querySelector('#lpImp');
      if (bi) bi.addEventListener('click', () => PY.importarExcel({
        titulo: 'Importar el historial de horas', ruta: '/lamparas/importar', extra: { sucursal_id: c.id },
        ayuda: 'Se leen las columnas FECHA, PROYECTOR (o SALA), HORAS USADAS y TAMAÑO DE LÁMPARA de la planilla "Control de horas de las lámparas".',
        columnas: ['Fila', 'Fecha', 'Proyector', 'Horas', 'Qué se hace'],
        fila: (f) => `<td>${f.fila}</td><td>${f.fecha ? h(U.fechaCorta(f.fecha)) : '—'}</td><td>${h(f.sala || '—')}</td><td>${f.horas != null ? num(f.horas) : '—'}</td><td>${f.accion === 'cargar' ? 'Se carga' : `No se importa: ${h(f.problema)}`}</td>`,
        resumen: (r) => `${r.cargar} controles para cargar, ${r.omitir} sin importar`, alTerminar: recargar,
      }));
      if (abierto) abrir(abierto, true);
    }
    async function recargar() { d = await PY.get(`/lamparas?sucursal_id=${c.id}`); pintar(); }
    // "equipo:numero" -> { e, l }
    function lampDe(clave) { const [eq, n] = String(clave).split(':').map(Number); const e = d.equipos.find((x) => x.id === eq); const l = e ? e.lamparas.find((x) => x.numero === n) : null; return l ? { e, l } : null; }
    // Una fila por lámpara, en el orden de las salas.
    const todas = () => d.equipos.flatMap((e) => e.lamparas.map((l) => ({ e, l, donde: `${e.sala_nombre || e.proyector_modelo || 'Sin sala'}${e.lamparas.length > 1 ? ` · ${l.nombre}` : ''}` })));

    // Completar los datos de una lámpara que arranca vacía (la 2 de un NEC).
    function completar(eqId, n) {
      const { e, l } = lampDe(`${eqId}:${n}`);
      const dlg = PY.dialogo({
        titulo: `${l.nombre} · ${e.sala_nombre || e.proyector_modelo || ''}`, sub: 'Cargá la potencia y la vida útil de esta lámpara. Las horas se cargan después, con el control.',
        cuerpo: `<div class="py-grid2"><div class="field"><label for="lxPot">Potencia</label><input id="lxPot" placeholder="4200 W" value="${h(l.potencia || '')}" /></div><div class="field"><label for="lxVida">Vida útil (h)</label><input id="lxVida" inputmode="numeric" placeholder="3.000" value="${l.vida_util_h != null ? num(l.vida_util_h) : ''}" /></div></div>`,
        acciones: '<button type="button" class="btn py-cta" data-ok>Guardar</button>',
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try { await PY.put(`/lamparas/${e.id}/${n}`, { potencia: dlg.el.querySelector('#lxPot').value, vida_util_h: dlg.el.querySelector('#lxVida').value }); dlg.cerrar(); showToast(`${l.nombre} guardada`, 'success'); await recargar(); } catch (err) { dlg.error(err.message); }
      }));
    }

    async function abrir(id, mantener) {
      const box = cont.querySelector('#lpChart');
      if (abierto === id && !mantener) { abierto = null; box.innerHTML = ''; cont.querySelectorAll('[data-eq][data-n]').forEach((b) => b.setAttribute('aria-expanded', 'false')); return; }
      abierto = id;
      cont.querySelectorAll('[data-eq][data-n]').forEach((b) => b.setAttribute('aria-expanded', String(`${b.dataset.eq}:${b.dataset.n}` === id)));
      const { e, l } = lampDe(id);
      box.innerHTML = `<section class="py-card py-chartcard"><header><div><h2>Evolución de las horas · ${h(e.sala_nombre || e.proyector_modelo)}${e.lamparas.length > 1 ? ` · ${h(l.nombre)}` : ''}</h2><p>Horas que marcó el proyector en cada control.</p></div><button type="button" class="btn secondary small" id="lpTabla">${ic('list')}Ver como tabla</button></header><div class="py-chart"><div class="py-skel" style="height:240px"></div></div><div class="py-chart-table" hidden></div></section>`;
      const hd = await PY.get(`/lamparas/${e.id}/historial?lampara=${l.numero}`);
      if (abierto !== id) return;
      graficoLampara(box.querySelector('.py-chart'), hd, { ...e, lampara: l });
      const tabla = box.querySelector('.py-chart-table');
      tabla.innerHTML = `<table class="py-table"><thead><tr><th>Fecha</th><th>Horas</th><th>Cargó</th></tr></thead><tbody>${[...hd.controles].reverse().map((x) => `<tr><td>${h(U.fechaCorta(x.fecha))}</td><td class="num">${num(x.horas)}</td><td>${h(x.por || '—')}</td></tr>`).join('') || '<tr><td colspan="3">Sin controles.</td></tr>'}</tbody></table>`;
      box.querySelector('#lpTabla').addEventListener('click', (ev) => { tabla.hidden = !tabla.hidden; ev.currentTarget.lastChild.textContent = tabla.hidden ? 'Ver como tabla' : 'Ocultar la tabla'; });
      if (!mantener) box.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
    }

    // Carga rápida: una fila por sala, pensada para el celular.
    function control() {
      const dlg = PY.dialogo({
        titulo: 'Control de lámparas', sub: `${c.name}. Cargá las horas que marca cada proyector${d.equipos.some((e) => e.lamparas.length > 1) ? ' (en los NEC, las de cada lámpara)' : ''}.`,
        cuerpo: `<div class="field"><label for="lcFecha">Fecha del control</label><input type="date" id="lcFecha" value="${PY.hoy()}" max="${PY.hoy()}" /></div>
          <div class="py-quick">${todas().map(({ e: eq0, l, donde }) => {
            const e = { id: `${eq0.id}_${l.numero}` };
            return `<div class="py-qrow ${l.estado}" data-eq="${eq0.id}" data-n="${l.numero}"><label for="lc${e.id}"><b>${h(donde)}</b><small data-est>${l.ultimo_control ? `Último: ${num(l.ultimo_control.horas)} h (${fecha(l.ultimo_control.fecha)})` : 'Sin control anterior'}</small></label>
              <input id="lc${e.id}" inputmode="numeric" autocomplete="off" placeholder="${l.ultimo_control ? `último: ${num(l.ultimo_control.horas)}` : 'horas'}" aria-describedby="lce${e.id}" /></div><p class="py-qerr" id="lce${e.id}" hidden></p>`;
          }).join('')}</div>`,
        acciones: `<span class="spacer"></span><span id="lcCuenta" style="align-self:center;color:var(--muted);font-size:var(--fs-sm)">0 de ${todas().length} cargadas</span><button type="button" class="btn py-cta" data-ok>Guardar control</button>`,
      });
      const filas = [...dlg.el.querySelectorAll('.py-qrow')];
      const refrescar = () => {
        let n = 0;
        for (const f of filas) {
          const e = { lampara: lampDe(`${f.dataset.eq}:${f.dataset.n}`).l }; const inp = f.querySelector('input'); const est = f.querySelector('[data-est]');
          const v = U.parseNumeroAR(inp.value);
          inp.classList.toggle('lleno', inp.value.trim() !== '');
          f.className = `py-qrow ${e.lampara.estado}`; est.className = '';
          if (inp.value.trim() === '') { est.textContent = e.lampara.ultimo_control ? `Último: ${num(e.lampara.ultimo_control.horas)} h (${fecha(e.lampara.ultimo_control.fecha)})` : 'Falta cargar'; continue; }
          n += 1;
          if (v === null) { est.textContent = 'Escribí solo el número de horas'; est.className = 'excedida'; continue; }
          const s = U.estadoLampara(e.lampara.vida_util_h, v, d.config.umbral_lampara_h);
          f.className = `py-qrow ${s.estado}`; est.className = s.estado; est.textContent = s.estado === 'sin_dato' ? 'Falta cargar la vida útil de esta lámpara' : s.texto;
        }
        dlg.el.querySelector('#lcCuenta').textContent = `${n} de ${filas.length} cargadas`;
      };
      filas.forEach((f) => f.querySelector('input').addEventListener('input', () => { f.querySelector('input').removeAttribute('aria-invalid'); const er = f.nextElementSibling; er.hidden = true; refrescar(); }));
      refrescar();
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const items = filas.map((f) => ({ equipo_id: Number(f.dataset.eq), lampara: Number(f.dataset.n), horas: f.querySelector('input').value.trim() })).filter((i) => i.horas !== '');
        if (!items.length) { dlg.error('Cargá las horas de al menos una lámpara.'); return; }
        try {
          const r = await PY.post('/lamparas/control', { sucursal_id: c.id, fecha: dlg.el.querySelector('#lcFecha').value, items });
          dlg.cerrar(); showToast(`Control guardado: ${r.guardados} ${r.guardados === 1 ? 'lámpara' : 'lámparas'}`, 'success'); await recargar();
        } catch (err) { dlg.error(err.message); }
      }));
    }

    function cambio(pre) {
      const dlg = PY.dialogo({
        titulo: 'Registrar cambio de lámpara', sub: 'El contador de horas arranca de nuevo y el cambio queda en el historial del equipo.',
        cuerpo: `<div class="field"><label for="lkEq">Proyector</label><select id="lkEq">${d.equipos.map((e) => `<option value="${e.id}" ${pre && Number(String(pre).split(':')[0]) === e.id ? 'selected' : ''}>${h(e.sala_nombre || 'Sin sala')} · ${h(e.proyector_modelo || '')}</option>`).join('')}</select></div>
          <div class="field" id="lkCualBox" hidden><span class="py-flabel" id="lkCualLbl">¿Qué lámpara se cambió?</span><div class="py-chips" role="radiogroup" aria-labelledby="lkCualLbl" id="lkCual"></div></div>
          <div class="py-grid2"><div class="field"><label for="lkFecha">Fecha del cambio</label><input type="date" id="lkFecha" value="${PY.hoy()}" max="${PY.hoy()}" /></div><div class="field"><label for="lkPot">Potencia de la lámpara nueva</label><input id="lkPot" placeholder="4200 W" /></div></div>
          <div class="py-grid2"><div class="field"><label for="lkVida">Vida útil de la nueva (h)</label><input id="lkVida" inputmode="numeric" placeholder="1.500" /></div><div class="field"><label for="lkIni">Horas iniciales</label><input id="lkIni" inputmode="numeric" value="0" /><span class="hint">Normalmente 0.</span></div></div>`,
        acciones: '<button type="button" class="btn py-cta" data-ok>Registrar cambio</button>',
      });
      const sel = dlg.el.querySelector('#lkEq');
      let nSel = pre && String(pre).includes(':') ? Number(String(pre).split(':')[1]) : 1;
      const pref = () => {
        const e = d.equipos.find((x) => x.id === Number(sel.value));
        if (!e.lamparas.some((x) => x.numero === nSel)) nSel = 1;
        const l = e.lamparas.find((x) => x.numero === nSel);
        dlg.el.querySelector('#lkCualBox').hidden = e.lamparas.length < 2;
        dlg.el.querySelector('#lkCual').innerHTML = e.lamparas.map((x) => `<button type="button" class="py-filter" role="radio" aria-checked="${x.numero === nSel}" aria-pressed="${x.numero === nSel}" data-lamp="${x.numero}">${h(x.nombre)}${x.usadas != null ? ` · ${num(x.usadas)} h` : ''}</button>`).join('');
        dlg.el.querySelectorAll('[data-lamp]').forEach((b) => b.addEventListener('click', () => { nSel = Number(b.dataset.lamp); pref(); }));
        dlg.el.querySelector('#lkPot').value = l.potencia || ''; dlg.el.querySelector('#lkVida').value = l.vida_util_h != null ? num(l.vida_util_h) : '';
      };
      sel.addEventListener('change', () => { nSel = 1; pref(); }); pref();
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try {
          await PY.post('/lamparas/cambio', { equipo_id: Number(sel.value), lampara: nSel, fecha: dlg.el.querySelector('#lkFecha').value, potencia: dlg.el.querySelector('#lkPot').value, vida_util_h: dlg.el.querySelector('#lkVida').value, horas_iniciales: dlg.el.querySelector('#lkIni').value });
          dlg.cerrar(); showToast('Cambio de lámpara registrado', 'success'); await recargar();
        } catch (err) { dlg.error(err.message); }
      }));
    }

    pintar();
    if (new URLSearchParams(location.search).get('accion') === 'control' && p.editar && d.equipos.length) control();
  };

  // =====================================================================
  // Limpieza de proyectores y filtros
  // =====================================================================
  PY.vistas.limpieza = async ({ cont }) => {
    const c = PY.complejo(); const p = PY.puede();
    cont.innerHTML = PY.esqueleto('lista', 7);
    let d;
    const freq = () => `Proyector ${U.frecuenciaLabel(c.limp_proyector_meses)} · filtros ${U.frecuenciaLabel(c.limp_filtros_meses)}`;

    function celda(x, tipo) {
      const [cl, icono] = LIMP_CHIP[x.estado];
      if (x.estado === 'sin_dato') return `<div class="py-limp-cell"><div>${chip(cl, 'Sin dato', icono)}</div><small>Falta cargar la primera limpieza</small></div>`;
      const pie = x.estado === 'vencida' ? `<small class="bad">Vencía el ${fecha(x.proxima)} · ${h(x.texto)}</small>` : `<small>Próxima: ${fecha(x.proxima)}</small>`;
      return `<div class="py-limp-cell"><div>${chip(cl, U.LIMPIEZA_LABEL[x.estado], icono)}<span>${fecha(x.ultima)}${x.por ? ` · ${h(x.por)}` : ''}</span></div>${pie}</div>`;
    }
    async function pintar() {
      d = await PY.get(`/limpiezas?sucursal_id=${c.id}`);
      PY.encabezado({ migas: PY.migasComplejo(), titulo: 'Limpieza de proyectores y filtros', acciones: `<span class="note" style="margin:0">Frecuencia: ${h(freq().toLowerCase())}</span>${p.config ? `<button type="button" class="btn secondary" id="lmCfg">${ic('gear')}Cambiar</button>` : ''}` });
      const bg = document.getElementById('lmCfg'); if (bg) bg.addEventListener('click', () => configurar(pintar));
      if (!d.equipos.length) {
        cont.innerHTML = PY.vacio({ icono: 'brush', titulo: `Todavía no hay equipos cargados en ${c.name}`, texto: 'La limpieza se registra por equipo. Cargá primero los equipos de las salas.', accion: { id: 'equipos', texto: 'Ir a Equipos', icono: 'projector' } });
        cont.querySelector('[data-accion]').addEventListener('click', () => PY.ir('equipos'));
        return;
      }
      cont.innerHTML = `<div class="py-card py-tablewrap"><table class="py-table cards"><thead><tr><th>Sala</th><th>Limpieza de proyector</th><th>Filtros</th><th style="text-align:right">Acción</th></tr></thead><tbody>${d.equipos.map((e) => `
        <tr><td><button type="button" class="py-link py-sala" data-hist="${e.id}" style="text-decoration:none;color:inherit;text-align:left">${h(e.sala_nombre || 'Sin sala')}<small>${h(e.proyector_modelo || '')}</small></button></td>
        <td data-l="Limpieza de proyector">${celda(e.limpieza.proyector)}</td><td data-l="Filtros">${celda(e.limpieza.filtros)}</td>
        <td style="text-align:right">${p.editar ? `<button type="button" class="btn secondary" data-reg="${e.id}">Registrar limpieza</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
        <p class="py-footnote">${ic('camera')}<span>Al registrar: fecha, qué se limpió (proyector, filtros o ambos), foto opcional y observaciones. La próxima fecha se calcula sola. Tocá el nombre de la sala para ver su historial.</span></p>`;
      cont.querySelectorAll('[data-reg]').forEach((b) => b.addEventListener('click', () => registrar(d.equipos.find((e) => e.id === Number(b.dataset.reg)))));
      cont.querySelectorAll('[data-hist]').forEach((b) => b.addEventListener('click', () => historial(d.equipos.find((e) => e.id === Number(b.dataset.hist)))));
    }

    function registrar(e) {
      let foto = null;
      const venP = e.limpieza.proyector.estado !== 'al_dia'; const venF = e.limpieza.filtros.estado !== 'al_dia';
      const dlg = PY.dialogo({
        titulo: `Registrar limpieza · ${e.sala_nombre || 'equipo'}`, sub: e.proyector_modelo || '',
        cuerpo: `<div class="field"><span class="label">¿Qué se limpió?</span><div class="py-checks"><label class="py-check"><input type="checkbox" id="lmP" ${venP || !venF ? 'checked' : ''} />Proyector</label><label class="py-check"><input type="checkbox" id="lmF" ${venF || !venP ? 'checked' : ''} />Filtros</label></div></div>
          <div class="py-grid2"><div class="field"><label for="lmFecha">Fecha</label><input type="date" id="lmFecha" value="${PY.hoy()}" max="${PY.hoy()}" /></div><div class="field"><label for="lmQuien">Quién la hizo</label><input id="lmQuien" value="${h(S.user.name)}" /></div></div>
          <div class="field"><span class="label">Foto (opcional)</span><div class="py-photo"><button type="button" class="btn secondary" id="lmFotoBtn">${ic('camera')}Agregar foto</button><span id="lmFotoPrev"></span></div></div>
          <div class="field"><label for="lmObs">Observaciones</label><textarea id="lmObs" rows="2" placeholder="Opcional"></textarea></div>`,
        acciones: '<button type="button" class="btn py-cta" data-ok>Guardar limpieza</button>',
      });
      dlg.el.querySelector('#lmFotoBtn').addEventListener('click', async () => {
        const file = await PY.elegirArchivo('image/*');
        if (!file) return;
        try {
          const r = await prepareImageForUpload(file, { maxSide: 1280, maxBytes: 600 * 1024 });
          foto = r.dataUrl;
          dlg.el.querySelector('#lmFotoPrev').innerHTML = `<img src="${foto}" alt="Foto de la limpieza" /> <button type="button" class="py-link" id="lmFotoX">Quitar</button>`;
          dlg.el.querySelector('#lmFotoX').addEventListener('click', () => { foto = null; dlg.el.querySelector('#lmFotoPrev').innerHTML = ''; });
        } catch (err) { dlg.error(err.message); }
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try {
          await PY.post('/limpiezas', { equipo_id: e.id, proyector: dlg.el.querySelector('#lmP').checked, filtros: dlg.el.querySelector('#lmF').checked, fecha: dlg.el.querySelector('#lmFecha').value, hecho_por: dlg.el.querySelector('#lmQuien').value, foto, observaciones: dlg.el.querySelector('#lmObs').value });
          dlg.cerrar(); showToast('Limpieza registrada', 'success'); await pintar();
        } catch (err) { dlg.error(err.message); }
      }));
    }

    async function historial(e) {
      const pn = PY.panel({ titulo: `Limpiezas · ${e.sala_nombre || 'equipo'}`, cuerpo: PY.esqueleto('lista', 4) });
      const f = await PY.get(`/equipos/${e.id}`);
      const body = pn.el.querySelector('.py-body');
      body.innerHTML = f.limpiezas.length ? `<ol class="py-tl">${f.limpiezas.map((l) => `<li><time datetime="${l.fecha}">${h(U.fechaCorta(l.fecha))}</time><span>${h([Number(l.proyector) ? 'Proyector' : null, Number(l.filtros) ? 'Filtros' : null].filter(Boolean).join(' y '))}<small>${h(l.hecho_por || '')}${l.observaciones ? ` · ${h(l.observaciones)}` : ''}</small>${Number(l.tiene_foto) ? `<button type="button" class="py-link" data-foto="${l.id}">Ver foto</button>` : ''}</span></li>`).join('')}</ol>` : '<p class="note">Este equipo todavía no tiene limpiezas registradas.</p>';
      body.querySelectorAll('[data-foto]').forEach((b) => b.addEventListener('click', async () => {
        try { const r = await PY.get(`/limpiezas/${b.dataset.foto}/foto`); b.outerHTML = `<img src="${r.foto}" alt="Foto de la limpieza" style="max-width:100%;border-radius:10px;margin-top:6px;border:1px solid var(--border)" />`; } catch (err) { showToast(err.message, 'error'); }
      }));
    }
    await pintar();
  };
})();
