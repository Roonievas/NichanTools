// ---------------------------------------------------------------------
// Asistente para importar desde Excel o CSV, en 4 pasos: subir el archivo,
// elegir qué columna es cada dato (se autodetecta por el encabezado), ver
// la vista previa (nuevas en verde, las que actualizan en azul, con error
// en rojo) y confirmar. Lo usan Inventario y Pósters.
//
// El .csv se lee en el navegador. El .xlsx / .xls se manda al servidor, que
// lo lee en memoria con el lector propio de la app y devuelve sus filas: el
// archivo no se guarda en ningún lado. (El pedido sugería leerlo en el
// navegador con una librería externa, pero la política de seguridad de la
// app no permite cargar código de otros sitios.)
//
// Depende de proyeccion.js (PY: diálogo, íconos, botones).
// ---------------------------------------------------------------------
const Importador = (() => {
  const norm = (s) => ProyUtil.normBusqueda(s);

  // CSV con coma, punto y coma o tabulación, y comillas dobles.
  function leerCsv(texto) {
    const t = texto.replace(/^﻿/, '');
    const primera = t.split(/\r?\n/)[0] || '';
    const sep = [';', '\t', ','].map((s) => [s, primera.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
    const filas = []; let fila = []; let celda = ''; let comillas = false;
    for (let i = 0; i < t.length; i += 1) {
      const c = t[i];
      if (comillas) {
        if (c === '"' && t[i + 1] === '"') { celda += '"'; i += 1; } else if (c === '"') comillas = false; else celda += c;
      } else if (c === '"') comillas = true;
      else if (c === sep) { fila.push(celda.trim()); celda = ''; } else if (c === '\n' || c === '\r') {
        if (c === '\r' && t[i + 1] === '\n') i += 1;
        fila.push(celda.trim()); celda = '';
        if (fila.some((x) => x !== '')) filas.push(fila);
        fila = [];
      } else celda += c;
    }
    fila.push(celda.trim());
    if (fila.some((x) => x !== '')) filas.push(fila);
    return filas;
  }

  // opts: { titulo, sub, campos: [{ id, label, obligatorio, alias: [] }],
  //         leer(base64, nombre) -> filas, enviar(filas, modo, confirmar) -> { filas, resumen },
  //         conModo, alTerminar(resultado),
  //         opcionales: modos [{ v, t }] + modoLabel, chips(resumen), total(resumen), textoBoton(resumen),
  //         notaPrevia(r), asociar [{ id, etiqueta }] (filas 'sin_producto' se asocian a mano;
  //         enviar recibe las asociaciones { n: id } como quinto argumento) }
  function abrir(opts) {
    const { ic, h } = PY;
    const st = { paso: 1, archivo: '', filas: [], mapa: {}, modo: opts.modos ? opts.modos[0].v : 'reemplazar', prev: null, asoc: {} };
    const dlg = PY.dialogo({ titulo: opts.titulo, sub: opts.sub || '', ancho: true, cuerpo: '<div id="imCuerpo"></div>', acciones: '<button type="button" class="btn secondary" id="imAtras" hidden>Atrás</button><button type="button" class="btn py-cta" id="imSig" hidden>Siguiente</button>' });
    const cuerpo = dlg.el.querySelector('#imCuerpo'); const sig = dlg.el.querySelector('#imSig'); const atras = dlg.el.querySelector('#imAtras');
    const pasos = () => `<ol class="iv-pasos">${['Subir archivo', 'Elegir columnas', 'Vista previa', 'Listo'].map((p, i) => `<li class="${i + 1 === st.paso ? 'actual' : i + 1 < st.paso ? 'hecho' : ''}">${p}</li>`).join('')}</ol>`;

    function autodetectar() {
      const enc = (st.filas[0] || []).map((x) => norm(x));
      st.mapa = {};
      for (const c of opts.campos) {
        const claves = [c.id, c.label, ...(c.alias || [])].map(norm);
        const i = enc.findIndex((e) => e && claves.some((k) => e === k)) >= 0 ? enc.findIndex((e) => e && claves.some((k) => e === k)) : enc.findIndex((e) => e && claves.some((k) => e.includes(k) || k.includes(e)));
        st.mapa[c.id] = i >= 0 ? i : '';
      }
      // Mapeo recordado de la vez anterior (por nombre de encabezado): gana sobre la detección.
      for (const [campo, encabezado] of Object.entries(opts.mapaRecordado || {})) { const i = enc.indexOf(norm(encabezado)); if (i >= 0 && opts.campos.some((c) => c.id === campo)) st.mapa[campo] = i; }
    }
    // Encabezado elegido para cada campo (para que quien llama pueda recordarlo).
    const encabezados = () => { const o = {}; for (const c of opts.campos) if (st.mapa[c.id] !== '') o[c.id] = String((st.filas[0] || [])[st.mapa[c.id]] ?? ''); return o; };
    const mapeadas = () => st.filas.slice(1).map((r) => { const o = {}; for (const c of opts.campos) o[c.id] = st.mapa[c.id] === '' ? '' : (r[st.mapa[c.id]] ?? ''); return o; });

    async function pintar() {
      dlg.error('');
      atras.hidden = st.paso === 1 || st.paso === 4; sig.hidden = st.paso === 1;
      if (st.paso === 1) {
        cuerpo.innerHTML = `${pasos()}<button type="button" class="iv-drop" id="imElegir">${ic('upload')}<b>Elegí el archivo</b><span class="note" style="margin:0">Excel (.xlsx) o CSV. No se guarda: solo se leen sus filas.</span></button>`;
        cuerpo.querySelector('#imElegir').addEventListener('click', async () => {
          const file = await PY.elegirArchivo('.xlsx,.xls,.csv');
          if (!file) return;
          const boton = cuerpo.querySelector('#imElegir'); boton.disabled = true; boton.querySelector('b').textContent = 'Leyendo…';
          try {
            st.archivo = file.name;
            st.filas = /\.csv$/i.test(file.name) ? leerCsv(await file.text()) : await opts.leer(await PY.archivoBase64(file), file.name);
            if (st.filas.length < 2) throw new Error('El archivo no tiene filas debajo del encabezado.');
            autodetectar(); st.paso = 2; pintar();
          } catch (e) { boton.disabled = false; boton.querySelector('b').textContent = 'Elegí el archivo'; dlg.error(e.message); }
        });
        return;
      }
      if (st.paso === 2) {
        const enc = st.filas[0] || [];
        cuerpo.innerHTML = `${pasos()}<p class="note" style="margin:0 0 12px"><strong>${h(st.archivo)}</strong> · ${st.filas.length - 1} ${st.filas.length - 1 === 1 ? 'fila' : 'filas'}. Revisá qué columna del archivo corresponde a cada dato.</p>
          <div class="iv-map">${opts.campos.map((c) => `<div class="field"><label for="im_${c.id}">${h(c.label)}${c.obligatorio ? ' *' : ''}</label><select id="im_${c.id}" data-campo="${c.id}"><option value="">${c.obligatorio ? 'Elegí una columna' : 'No está en el archivo'}</option>${enc.map((e, i) => `<option value="${i}" ${st.mapa[c.id] === i ? 'selected' : ''}>${h(String(e) || `Columna ${i + 1}`)}</option>`).join('')}</select></div>`).join('')}</div>
          ${opts.conModo ? `<div class="field"><span class="label">Si el producto ya tiene cantidad</span><div class="iv-modo iv-mot"><label><input type="radio" name="imModo" value="reemplazar" ${st.modo === 'reemplazar' ? 'checked' : ''} />Reemplazar cantidades</label><label><input type="radio" name="imModo" value="sumar" ${st.modo === 'sumar' ? 'checked' : ''} />Sumar a las actuales</label></div></div>` : ''}
          ${opts.modos ? `<div class="field"><span class="label">${h(opts.modoLabel || 'Cómo importar')}</span><div class="iv-modo iv-mot">${opts.modos.map((m) => `<label><input type="radio" name="imModo" value="${m.v}" ${st.modo === m.v ? 'checked' : ''} />${h(m.t)}</label>`).join('')}</div></div>` : ''}
          <div class="py-prev" style="max-height:24vh"><table><thead><tr>${enc.map((e) => `<th>${h(String(e))}</th>`).join('')}</tr></thead><tbody>${st.filas.slice(1, 5).map((r) => `<tr>${enc.map((_, i) => `<td>${h(String(r[i] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
        sig.textContent = 'Ver vista previa'; sig.disabled = false;
        return;
      }
      if (st.paso === 3) {
        const r = st.prev;
        const ET = { nueva: 'Nueva', actualiza: 'Actualiza', igual: 'Sin cambios', inactiva: 'Queda inactivo', sin_producto: 'Sin reconocer', error: 'Con error', ...(opts.etiquetas || {}) };
        const TX = { nuevas: 'nuevas', actualizan: 'actualizan', ...(opts.textos || {}) };
        // Total a importar y chips del resumen: quien llama puede definirlos.
        const total = opts.total ? opts.total(r.resumen) : r.resumen.nuevas + r.resumen.actualizan;
        const chips = opts.chips ? opts.chips(r.resumen) : `${PY.chip('ok', `${r.resumen.nuevas} ${TX.nuevas}`, 'plus')}${PY.chip('info', `${r.resumen.actualizan} ${TX.actualizan}`, 'swap')}${r.resumen.errores ? PY.chip('bad', `${r.resumen.errores} con error (no se importan)`) : ''}`;
        // Filas que no se reconocen: se asocian a mano con un producto del catálogo.
        const asociar = opts.asociar && r.filas.some((f) => f.estado === 'sin_producto');
        cuerpo.innerHTML = `${pasos()}<div class="py-chips" style="margin-bottom:10px">${chips}</div>${opts.notaPrevia ? `<p class="note" style="margin:0 0 8px">${h(opts.notaPrevia(r))}</p>` : ''}
          ${asociar ? `<datalist id="imAsocLista">${opts.asociar.map((p) => `<option value="${h(p.etiqueta)}"></option>`).join('')}</datalist>` : ''}
          <div class="py-prev"><table><thead><tr><th>Fila</th><th>Nombre</th><th>Qué pasa</th><th>Detalle</th></tr></thead><tbody>${r.filas.map((f) => `<tr class="${f.estado}${f.aviso ? ' aviso' : ''}"><td>${f.n == null ? '—' : f.n + 1}</td><td>${h(f.producto || '—')}${f.codigo ? `<small class="iv-cod">${h(f.codigo)}</small>` : ''}</td><td>${ET[f.estado] || h(f.estado)}</td><td>${h(f.detalle || '')}${asociar && f.estado === 'sin_producto' ? `<input class="im-asoc" list="imAsocLista" data-n="${f.n}" placeholder="Buscar en el catálogo…" aria-label="Producto del catálogo para la fila ${f.n + 1}" autocomplete="off" />` : ''}</td></tr>`).join('')}</tbody></table></div>`;
        cuerpo.querySelectorAll('.im-asoc').forEach((inp) => inp.addEventListener('change', async () => {
          const p = opts.asociar.find((x) => x.etiqueta === inp.value.trim());
          if (!p) { if (inp.value.trim()) dlg.error('Elegí un producto de la lista.'); return; }
          st.asoc[inp.dataset.n] = p.id; inp.disabled = true;
          try { st.prev = await opts.enviar(mapeadas(), st.modo, false, encabezados(), st.asoc); await pintar(); } catch (e) { delete st.asoc[inp.dataset.n]; inp.disabled = false; dlg.error(e.message); }
        }));
        sig.textContent = opts.textoBoton ? opts.textoBoton(r.resumen) : `Importar ${total}`; sig.disabled = !total;
        return;
      }
      const r = st.prev;
      cuerpo.innerHTML = `${pasos()}<div class="py-empty" style="padding:26px 10px"><div class="py-empty-ic" style="background:#dcf5e4;color:#15803d">${ic('check')}</div><h2>Importación lista</h2><p>${opts.textoListo ? h(opts.textoListo(r)) : `${r.resumen.nuevas} nuevas y ${r.resumen.actualizan} actualizadas${r.resumen.errores ? `. ${r.resumen.errores} filas con error no se importaron.` : '.'}`}</p></div>`;
      sig.hidden = false; sig.textContent = 'Cerrar'; sig.disabled = false;
      dlg.el.querySelector('[data-cerrar]').hidden = true;
    }

    // El botón se bloquea mientras trabaja (su texto lo pone cada paso).
    let ocupado = false;
    sig.addEventListener('click', async () => {
      if (ocupado) return;
      ocupado = true; sig.disabled = true; sig.setAttribute('aria-busy', 'true');
      try {
        if (st.paso === 2) {
          cuerpo.querySelectorAll('[data-campo]').forEach((s) => { st.mapa[s.dataset.campo] = s.value === '' ? '' : Number(s.value); });
          const m = cuerpo.querySelector('[name="imModo"]:checked'); if (m) st.modo = m.value;
          const falta = opts.campos.find((c) => c.obligatorio && st.mapa[c.id] === '');
          if (falta) { dlg.error(`Elegí qué columna es "${falta.label}".`); return; }
          st.asoc = {}; st.prev = await opts.enviar(mapeadas(), st.modo, false, encabezados(), st.asoc); st.paso = 3; await pintar();
        } else if (st.paso === 3) {
          st.prev = await opts.enviar(mapeadas(), st.modo, true, encabezados(), st.asoc); st.paso = 4; await pintar();
          if (opts.alTerminar) opts.alTerminar(st.prev);
        } else if (st.paso === 4) dlg.cerrar();
      } catch (e) { dlg.error(e.message); sig.disabled = false; } finally { ocupado = false; sig.removeAttribute('aria-busy'); }
    });
    atras.addEventListener('click', () => { st.paso -= 1; pintar(); });
    pintar();
  }

  return { abrir, leerCsv };
})();
