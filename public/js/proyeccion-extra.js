// ---------------------------------------------------------------------
// Módulo Proyección: vistas Anomalías (por sala) y Pósters y banners.
// ---------------------------------------------------------------------
(() => {
  const { U, S, ic, h, chip, fecha } = PY;

  // =====================================================================
  // Anomalías
  // =====================================================================
  PY.vistas.anomalias = async ({ cont }) => {
    const c = PY.complejo(); const p = PY.puede();
    const st = { sala: Number(new URLSearchParams(location.search).get('sala')) || null };
    PY.encabezado({ migas: PY.migasComplejo(), titulo: 'Anomalías', acciones: `${p.editar ? `<button type="button" class="btn py-cta" id="anNueva">${ic('plus')}Registrar anomalía</button>` : ''}` });
    cont.innerHTML = PY.esqueleto('split');
    let d;
    function registrar() {
      const abiertas = d.persistentes.filter((x) => x.estado !== 'resuelta');
      const ahora = new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
      const dlg = PY.dialogo({
        titulo: 'Registrar anomalía', sub: c.name, ancho: true,
        cuerpo: `<div class="py-grid3"><div class="field"><label for="afSala">Sala</label><select id="afSala">${d.salas.map((s) => `<option value="${s.id}" ${s.id === st.sala ? 'selected' : ''}>${h(s.nombre)}</option>`).join('')}</select></div>
          <div class="field"><label for="afFecha">Fecha</label><input type="date" id="afFecha" value="${d.hoy}" max="${d.hoy}" /></div><div class="field"><label for="afHora">Hora</label><input type="time" id="afHora" value="${ahora}" /></div></div>
          <div class="field"><label for="afQue">Qué pasó</label><textarea id="afQue" rows="3" placeholder="La función de las 21:30 arrancó sin sonido los primeros 2 minutos."></textarea></div>
          <div class="field"><label for="afSol">Cómo se solucionó</label><textarea id="afSol" rows="3" placeholder="Se reinició el procesador y volvió el audio."></textarea></div>
          <div class="field"><label for="afQuien">Quién lo anotó</label><input id="afQuien" value="${h(S.user.name)}" /></div>
          <label class="iv-checkrow"><input type="checkbox" id="afPers" />Queda pendiente para el técnico</label>
          <div class="field" id="afDeWrap" hidden><label for="afDe">¿Es un problema que ya estaba anotado?</label><select id="afDe"><option value="">No, es un problema nuevo</option>${abiertas.map((x) => `<option value="${x.id}" data-sala="${x.sala_id}">${h(x.sala)}: ${h(x.que_paso.slice(0, 70))}</option>`).join('')}</select><span class="hint">Si ya estaba, se suma una vez más a ese problema.</span></div>`,
        acciones: '<button type="button" class="btn py-cta" data-ok>Guardar anomalía</button>',
      });
      dlg.el.querySelector('#afPers').addEventListener('change', (e) => { dlg.el.querySelector('#afDeWrap').hidden = !e.target.checked || !abiertas.length; });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const pers = dlg.el.querySelector('#afPers').checked;
        try {
          await PY.post('/anomalias', { sucursal_id: c.id, sala_id: Number(dlg.el.querySelector('#afSala').value), fecha: dlg.el.querySelector('#afFecha').value, hora: dlg.el.querySelector('#afHora').value, que_paso: dlg.el.querySelector('#afQue').value, como_se_soluciono: dlg.el.querySelector('#afSol').value, anotado_por: dlg.el.querySelector('#afQuien').value, persistente: pers, persistente_de: pers ? (dlg.el.querySelector('#afDe').value || null) : null });
          st.sala = Number(dlg.el.querySelector('#afSala').value);
          dlg.cerrar(); showToast('Anomalía registrada', 'success'); cargar();
        } catch (e) { dlg.error(e.message); }
      }));
    }
    // "Resuelta por el técnico": un toque, con comentario opcional.
    function resolver(a, boton) {
      const dlg = PY.dialogo({
        titulo: 'Resuelta por el técnico', sub: `${a.sala} · ${a.que_paso.length > 80 ? `${a.que_paso.slice(0, 80)}…` : a.que_paso}`,
        cuerpo: `<div class="field"><label for="apCom">Qué hizo el técnico (opcional)</label><textarea id="apCom" rows="3" placeholder="Cambió la placa de audio."></textarea></div>
          <div class="field"><label for="apFec">Fecha</label><input type="date" id="apFec" value="${d.hoy}" max="${d.hoy}" /></div>`,
        acciones: `<button type="button" class="btn py-cta" data-ok>${ic('check')}Marcar resuelta</button>`,
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        try {
          await PY.patch(`/anomalias/${a.id}`, { estado: 'resuelta', resuelta_comentario: dlg.el.querySelector('#apCom').value, resuelta_fecha: dlg.el.querySelector('#apFec').value });
          dlg.cerrar();
          const item = boton && boton.closest('.an-tec-item');
          if (item && !matchMedia('(prefers-reduced-motion: reduce)').matches) { item.classList.add('sale'); await new Promise((r) => setTimeout(r, 320)); }
          showToast('Listo: resuelta por el técnico', 'success'); cargar();
        } catch (e) { dlg.error(e.message); }
      }));
    }
    function panelTecnico() {
      const pend = d.pendientes || [];
      if (!pend.length) return `<section class="an-tec vacio" aria-label="Pendientes para el técnico"><span class="an-tec-ok">${ic('check')}</span><div><b>Nada pendiente para el técnico</b><small>Si al registrar una anomalía tildás "Queda pendiente para el técnico", aparece acá hasta que la resuelva.</small></div></section>`;
      return `<section class="an-tec" aria-labelledby="anTecT">
        <header><span class="an-tec-ic">${ic('gear')}</span><h2 id="anTecT">Pendientes para el técnico <span class="an-tec-n">${pend.length}</span></h2></header>
        <ul>${pend.map((a, i) => `<li class="an-tec-item" style="--i:${i}"><span class="an-tec-sala">${h(a.sala)}</span><div class="an-tec-txt"><b>${h(a.que_paso)}</b><small>Desde ${fecha(a.fecha)} · ocurrió ${a.veces} ${a.veces === 1 ? 'vez' : 'veces'}${a.como_se_soluciono ? ` · se probó: ${h(a.como_se_soluciono)}` : ''}</small></div>${p.editar ? `<button type="button" class="btn secondary small an-tec-btn" data-res="${a.id}">${ic('check')}Resuelta por el técnico</button>` : ''}</li>`).join('')}</ul>
      </section>`;
    }
    function pintar() {
      if (!st.sala || !d.salas.some((s) => s.id === st.sala)) st.sala = (d.salas.find((s) => s.abiertas) || d.salas.find((s) => s.este_mes) || d.salas.find((s) => s.registros) || d.salas[0] || {}).id;
      const sala = d.salas.find((s) => s.id === st.sala);
      if (!sala) { cont.innerHTML = PY.vacio({ icono: 'projector', titulo: `${c.name} no tiene salas cargadas`, texto: 'Cargá las salas desde Equipos.' }); return; }
      const regs = d.registros.filter((r) => r.sala_id === st.sala);
      const estadoRaiz = new Map(d.persistentes.map((x) => [x.id, x.estado]));
      const etiqueta = (r) => {
        if (!r.persistente) return '';
        const e = estadoRaiz.get(r.persistente_de || r.id);
        return e === 'resuelta' ? `<span class="py-chip ok">${ic('check')}Resuelta por el técnico</span>` : `<span class="py-chip warn">${ic('clock')}Pendiente para el técnico</span>`;
      };
      const mesTxt = new Intl.DateTimeFormat('es-AR', { month: 'long', timeZone: 'UTC' }).format(new Date(`${d.mes}-15T12:00:00Z`));
      cont.innerHTML = `${panelTecnico()}
        <div class="iv-salas an-salas" role="group" aria-label="Salas (anomalías de ${h(mesTxt)})">${d.salas.map((s) => {
          const tip = `${s.este_mes} este mes${s.abiertas ? ` · ${s.abiertas} pendiente${s.abiertas === 1 ? '' : 's'} para el técnico` : ''}`;
          return `<button type="button" class="iv-sala" data-sala="${s.id}" aria-pressed="${s.id === st.sala}" title="${h(tip)}">${h(s.nombre)}<i class="${s.este_mes ? 'hay' : ''}" aria-hidden="true">${s.este_mes}</i>${s.abiertas ? '<em class="an-punto" aria-hidden="true"></em>' : ''}<span class="py-sr">: ${h(tip)}</span></button>`;
        }).join('')}</div>
        <p class="an-salas-ayuda">El número es lo registrado en ${h(mesTxt)}. <span><em class="an-punto" aria-hidden="true"></em>tiene algo pendiente para el técnico.</span></p>
        <section class="py-card py-detail"><h2 style="margin:0 0 4px;font-size:19px;font-family:var(--font-display)">Registro · ${h(sala.nombre)}</h2>${regs.length ? regs.map((r) => `<article class="iv-reg"><time datetime="${r.fecha}"><b>${fecha(r.fecha)}</b>${h(r.hora || '')}</time><div><h4>Qué pasó</h4><p>${h(r.que_paso)}</p>${r.como_se_soluciono ? `<h4 class="sol">Cómo se solucionó</h4><p>${h(r.como_se_soluciono)}</p>` : ''}<footer><span>Anotó ${h(r.anotado_por || '—')}</span>${etiqueta(r)}${d.puede_borrar ? `<button type="button" class="py-link" data-borrar="${r.id}">Borrar</button>` : ''}</footer></div></article>`).join('')
          : `<div class="py-empty" style="padding:30px 10px"><div class="py-empty-ic">${ic('check')}</div><h2>${h(sala.nombre)} no tiene anomalías registradas</h2><p>Cuando pase algo en la función, anotalo acá: qué pasó y cómo se solucionó.</p></div>`}</section>`;
      cont.querySelectorAll('[data-sala]').forEach((b) => b.addEventListener('click', () => { st.sala = Number(b.dataset.sala); PY.url({ sala: st.sala }); pintar(); }));
      cont.querySelectorAll('[data-res]').forEach((b) => b.addEventListener('click', () => resolver(d.pendientes.find((x) => x.id === Number(b.dataset.res)), b)));
      cont.querySelectorAll('[data-borrar]').forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: '¿Borrar este registro?', message: 'No se puede deshacer.', confirmText: 'Borrar', danger: true }))) return;
        try { await PY.del(`/anomalias/${b.dataset.borrar}`); showToast('Registro borrado', 'success'); cargar(); } catch (e) { showToast(e.message, 'error'); }
      }));
    }
    async function cargar() { d = await PY.get(`/anomalias?sucursal_id=${c.id}`); pintar(); }
    const bn = document.getElementById('anNueva'); if (bn) bn.addEventListener('click', registrar);
    await cargar();
  };

  // =====================================================================
  // Pósters y banners
  // =====================================================================
  const ETAPAS = [['proximos', 'Próximos estrenos'], ['cartel', 'En cartel'], ['pasados', 'Pasados']];
  const EP = { disponible: ['ok', 'Disponible', 'check'], destacado: ['warn', 'Destacado', 'triangle'], cerrado: ['bad', 'Cerrado', 'x'] };
  const degrade = (texto) => { let n = 0; for (const ch of String(texto)) n = (n * 31 + ch.charCodeAt(0)) % 6; return n ? `g${n}` : ''; };
  // Selector Todos · Pósters · Banners (Todos por defecto).
  const TIPOS_PO = [['', 'Todos'], ['poster', 'Pósters'], ['banner', 'Banners']];
  PY.vistas.posters = async ({ cont }) => {
    const c = PY.complejo(); const p = PY.puede();
    const st = { etapa: 'proximos', tipo: '', categoria: '', q: '', turno: 0 };
    PY.encabezado({ migas: PY.migasComplejo(), titulo: 'Pósters y banners', acciones: p.editar && c ? `<button type="button" class="btn secondary" id="poImp">${ic('upload')}Importar desde Excel</button><button type="button" class="btn py-cta" id="poNuevo">${ic('plus')}Ingreso</button>` : '' });
    cont.innerHTML = `<div class="py-rowbar" style="align-items:center"><div class="iv-etapas" role="group" aria-label="Sección">${ETAPAS.map(([k, l]) => `<button type="button" data-etapa="${k}" aria-pressed="${k === st.etapa}">${l} · <span data-n="${k}">0</span></button>`).join('')}</div>
        <div class="py-switch" role="group" aria-label="Tipo">${TIPOS_PO.map(([k, l]) => `<button type="button" data-tipo="${k}" aria-pressed="${k === st.tipo}">${l}<span class="n" data-nt="${k || 'todos'}">0</span></button>`).join('')}</div>
        <select id="poCat" aria-label="Categoría"><option value="">Categoría</option></select><div class="py-search sm">${ic('search')}<input type="search" id="poQ" placeholder="Buscar película" aria-label="Buscar película" autocomplete="off" /><span class="py-spin"></span></div></div><div id="poLista">${PY.esqueleto('grid', 12)}</div>`;
    function form(x) {
      const dlg = PY.dialogo({
        titulo: x ? 'Editar' : 'Ingreso de póster o banner', sub: c ? c.name : (x ? x.sucursal : ''), ancho: true,
        cuerpo: `<div class="field"><label for="pfPeli">Película</label><input id="pfPeli" value="${x ? h(x.pelicula) : ''}" placeholder="El diablo viste a la moda 2" /></div>
          <div class="py-grid3"><div class="field"><label for="pfTipo">Tipo</label><select id="pfTipo"><option value="poster" ${x && x.tipo === 'banner' ? '' : 'selected'}>Póster</option><option value="banner" ${x && x.tipo === 'banner' ? 'selected' : ''}>Banner</option></select></div>
          <div class="field"><label for="pfCant">Cantidad</label><input id="pfCant" value="${x && x.cantidad ? h(x.cantidad) : ''}" placeholder="4 o 2x5" /></div><div class="field"><label for="pfCat">Categoría</label><input id="pfCat" list="pfCatL" value="${x && x.categoria ? h(x.categoria) : ''}" placeholder="Infantil, Terror…" /><datalist id="pfCatL">${['Acción', 'Comedia', 'Drama', 'Infantil', 'Terror', 'Animación', 'Suspenso'].map((k) => `<option value="${k}">`).join('')}</datalist></div></div>
          <div class="py-grid3"><div class="field"><label for="pfIng">Fecha de ingreso</label><input type="date" id="pfIng" value="${x ? (x.fecha_ingreso || '') : PY.hoy()}" /></div><div class="field"><label for="pfEst">Fecha de estreno</label><input type="date" id="pfEst" value="${x ? (x.fecha_estreno || '') : ''}" /></div>
          <div class="field"><label for="pfEstado">Estado</label><select id="pfEstado">${Object.entries(EP).map(([k, v]) => `<option value="${k}" ${(x ? x.estado : 'disponible') === k ? 'selected' : ''}>${v[1]}</option>`).join('')}</select></div></div>
          <div class="field"><label for="pfEtapa">Sección</label><select id="pfEtapa"><option value="">Según la fecha de estreno</option>${ETAPAS.map(([k, l]) => `<option value="${k}" ${x && x.etapa_manual && x.etapa === k ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="hint">Sin elegir: antes del estreno va a Próximos, hasta 4 semanas después a En cartel y luego a Pasados.</span></div>
          <div class="field"><label for="pfNota">Nota</label><input id="pfNota" value="${x && x.nota ? h(x.nota) : ''}" /></div>`,
        acciones: `${x && st.data.puede_borrar ? '<button type="button" class="btn danger secondary" id="pfBorrar">Borrar</button><span class="spacer"></span>' : ''}<button type="button" class="btn py-cta" data-ok>${x ? 'Guardar cambios' : 'Guardar ingreso'}</button>`,
      });
      dlg.el.querySelector('[data-ok]').addEventListener('click', (ev) => PY.ocupado(ev.currentTarget, async () => {
        const body = { pelicula: dlg.el.querySelector('#pfPeli').value, tipo: dlg.el.querySelector('#pfTipo').value, cantidad: dlg.el.querySelector('#pfCant').value, categoria: dlg.el.querySelector('#pfCat').value, fecha_ingreso: dlg.el.querySelector('#pfIng').value, fecha_estreno: dlg.el.querySelector('#pfEst').value, estado: dlg.el.querySelector('#pfEstado').value, etapa: dlg.el.querySelector('#pfEtapa').value, nota: dlg.el.querySelector('#pfNota').value };
        try { if (x) await PY.patch(`/posters/${x.id}`, body); else await PY.post('/posters', { sucursal_id: c.id, ...body }); dlg.cerrar(); showToast(x ? 'Cambios guardados' : 'Ingreso guardado', 'success'); cargar(); } catch (e) { dlg.error(e.message); }
      }));
      const bb = dlg.el.querySelector('#pfBorrar');
      if (bb) bb.addEventListener('click', async () => { if (!(await confirmDialog({ title: `¿Borrar "${x.pelicula}"?`, message: 'No se puede deshacer.', confirmText: 'Borrar', danger: true }))) return; try { await PY.del(`/posters/${x.id}`); dlg.cerrar(); showToast('Borrado', 'success'); cargar(); } catch (e) { dlg.error(e.message); } });
    }
    async function cargar() {
      const mio = ++st.turno;
      const d = await PY.get(`/posters?sucursal_id=${S.sid}&etapa=${st.etapa}&tipo=${st.tipo}&categoria=${encodeURIComponent(st.categoria)}&q=${encodeURIComponent(st.q)}`);
      if (mio !== st.turno) return;
      st.data = d;
      for (const [k] of ETAPAS) cont.querySelector(`[data-n="${k}"]`).textContent = d.cuentas[k];
      for (const k of ['todos', 'poster', 'banner']) cont.querySelector(`[data-nt="${k}"]`).textContent = d.tipos ? d.tipos[k] : 0;
      cont.querySelector('#poCat').innerHTML = `<option value="">Categoría</option>${d.categorias.map((x) => `<option ${x === st.categoria ? 'selected' : ''}>${h(x)}</option>`).join('')}`;
      const el = cont.querySelector('#poLista');
      const total = d.cuentas.proximos + d.cuentas.cartel + d.cuentas.pasados;
      if (!d.items.length) {
        el.innerHTML = !total && !st.q && !st.tipo && !st.categoria
          ? PY.vacio({ icono: 'note', titulo: c ? `Todavía no hay pósters ni banners cargados en ${c.name}` : 'Todavía no hay pósters ni banners cargados', texto: 'Registrá cada ingreso o importá la planilla de próximos estrenos.', accion: p.editar && c ? { id: 'nuevo', texto: 'Registrar ingreso' } : null })
          : PY.vacio({ icono: 'search', titulo: 'Nada en esta sección', texto: 'Probá con otra pestaña, otro filtro u otra búsqueda.' });
        const b = el.querySelector('[data-accion="nuevo"]'); if (b) b.addEventListener('click', () => form(null));
        return;
      }
      el.innerHTML = `<div class="iv-posters">${d.items.map((x) => { const [cl, lb, icn] = EP[x.estado]; return `<button type="button" class="py-card iv-poster" data-id="${x.id}" aria-label="${h(x.pelicula)}"><div class="iv-poster-art ${degrade(x.pelicula)}">${chip(cl, lb, icn)}<b>${h(x.pelicula)}</b></div><div class="iv-poster-info"><div><b>${h(x.cantidad || '—')}</b><span>${x.tipo === 'banner' ? 'Banner' : 'Póster'}</span></div><small>${h([x.categoria, x.fecha_ingreso ? `ingresó ${fecha(x.fecha_ingreso)}` : null, !c ? x.sucursal : null].filter(Boolean).join(' · ') || 'Sin datos')}${x.fecha_estreno ? `<br>Estreno ${fecha(x.fecha_estreno)}` : ''}</small></div></button>`; }).join('')}</div>`;
      el.querySelectorAll('.iv-poster').forEach((b) => b.addEventListener('click', () => { if (p.editar) form(d.items.find((x) => x.id === Number(b.dataset.id))); }));
    }
    cont.querySelectorAll('[data-etapa]').forEach((b) => b.addEventListener('click', () => { st.etapa = b.dataset.etapa; cont.querySelectorAll('[data-etapa]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); cargar(); }));
    cont.querySelectorAll('[data-tipo]').forEach((b) => b.addEventListener('click', () => { st.tipo = b.dataset.tipo; cont.querySelectorAll('[data-tipo]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.tipo === st.tipo))); cargar(); }));
    cont.querySelector('#poCat').addEventListener('change', (e) => { st.categoria = e.target.value; cargar(); });
    cont.querySelector('#poQ').addEventListener('input', debounce((e) => { st.q = e.target.value.trim(); cargar(); }, 220));
    const bn = document.getElementById('poNuevo'); if (bn) bn.addEventListener('click', () => form(null));
    const bi = document.getElementById('poImp');
    if (bi) bi.addEventListener('click', () => Importador.abrir({
      titulo: 'Importar pósters y banners', sub: `${c.name}. La planilla de próximos estrenos o de estrenos pasados.`, conModo: true,
      campos: [{ id: 'pelicula', label: 'Película', obligatorio: true, alias: ['titulo', 'film', 'nombre', 'estreno'] }, { id: 'tipo', label: 'Tipo (póster o banner)', alias: ['tipo', 'formato', 'material'] }, { id: 'cantidad', label: 'Cantidad', alias: ['cant', 'unidades'] }, { id: 'categoria', label: 'Categoría', alias: ['genero', 'rubro'] }, { id: 'fecha_ingreso', label: 'Fecha de ingreso', alias: ['ingreso', 'recibido', 'llego'] }, { id: 'fecha_estreno', label: 'Fecha de estreno', alias: ['estreno', 'fechaestreno', 'lanzamiento'] }, { id: 'estado', label: 'Estado', alias: ['estado', 'situacion'] }, { id: 'nota', label: 'Nota', alias: ['observaciones', 'obs', 'comentario'] }],
      leer: (data, nombre) => PY.post('/posters/leer', { data, nombre }),
      enviar: (filas, modo, confirmar) => PY.post('/posters/importar', { sucursal_id: c.id, modo, filas, confirmar }),
      alTerminar: cargar,
    }));
    await cargar();
  };
})();
