// ---------------------------------------------------------------------
// Asistente para importar desde Excel o CSV, en 4 pasos: subir el archivo,
// elegir qué columna es cada dato, ver la vista previa (nuevas en verde, las
// que actualizan en azul, con error en rojo) y confirmar. Lo usan
// Inventario (Planillas, Vencimientos, Pedidos) y Pósters.
//
// El encabezado NO tiene por qué estar en la primera fila: los Excel que
// exportan los sistemas traen títulos arriba ("Fecha: 31/10/2026", el nombre
// del reporte, celdas combinadas). El asistente:
//   - busca la fila de encabezado entre las primeras 30 (la que más coincide
//     con los nombres y alias de los campos) y deja cambiarla a mano;
//   - ignora las filas vacías, las columnas completamente vacías y las filas
//     de totales o de pie al final;
//   - muestra en cada selector el nombre real de la columna y un ejemplo.
//
// El .csv se lee en el navegador. El .xlsx / .xls se manda al servidor, que
// lo lee en memoria con el lector propio de la app y devuelve sus filas (con
// el número de fila de cada una): el archivo no se guarda en ningún lado.
//
// Depende de proyeccion.js (PY: diálogo, íconos, botones).
// ---------------------------------------------------------------------
const Importador = (() => {
  const norm = (s) => ProyUtil.normBusqueda(s);
  const vacia = (v) => v === null || v === undefined || String(v).trim() === '';
  const FILAS_ENCABEZADO = 30;
  // Columna 0 -> "A", 26 -> "AA" (como en Excel).
  const letra = (i) => { let s = ''; let n = i + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
  const corto = (v, max) => { const t = String(v); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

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

  // Nombres con los que se reconoce cada campo (su id, su etiqueta y sus alias).
  const clavesDe = (campo) => [campo.id, campo.label, ...(campo.alias || [])].map(norm).filter(Boolean);
  const parecida = (enc, clave) => enc.length >= 3 && clave.length >= 4 && (enc.includes(clave) || (enc.length >= 4 && clave.includes(enc)));

  // Fila de encabezado: entre las primeras 30, la que más se parece a los
  // nombres de los campos. Si ninguna se parece, la primera que tiene al
  // menos dos textos.
  function detectarEncabezado(filas, campos, recordado = {}) {
    const exactas = new Set(); const todas = [];
    for (const c of campos) for (const k of clavesDe(c)) { exactas.add(k); todas.push(k); }
    for (const e of Object.values(recordado || {})) { const k = norm(e); if (k) exactas.add(k); }
    let mejor = -1; let puntos = 0;
    const tope = Math.min(filas.length, FILAS_ENCABEZADO);
    for (let i = 0; i < tope; i += 1) {
      let p = 0;
      for (const celda of filas[i] || []) {
        if (typeof celda !== 'string') continue;
        const k = norm(celda);
        if (!k || k.length > 40) continue;
        if (exactas.has(k)) p += 3; else if (todas.some((c) => parecida(k, c))) p += 1;
      }
      if (p > puntos) { puntos = p; mejor = i; }
    }
    if (mejor >= 0) return mejor;
    for (let i = 0; i < tope; i += 1) if ((filas[i] || []).filter((x) => typeof x === 'string' && norm(x) && !/^[\d\s.,/-]+$/.test(x)).length >= 2) return i;
    return 0;
  }

  // opts: { titulo, sub, campos: [{ id, label, obligatorio, alias: [] }],
  //         leer(base64, nombre) -> filas o { filas, numeros },
  //         enviar(filas, modo, confirmar, encabezados, asociaciones, extra) -> { filas, resumen },
  //         conModo, alTerminar(resultado),
  //         opcionales: modos [{ v, t }] + modoLabel, chips(resumen), total(resumen), textoBoton(resumen),
  //         notaPrevia(r), asociar [{ id, etiqueta }] (filas 'sin_producto' se asocian a mano),
  //         opciones { html(extra), iniciar(cuerpo), leer(cuerpo) -> extra } (más opciones en el paso de columnas),
  //         accionFinal(r) -> { texto, fn } (botón del último paso) }
  function abrir(opts) {
    const { ic, h } = PY;
    const st = { paso: 1, archivo: '', crudo: [], nums: [], enc: 0, cols: [], mapa: {}, modo: opts.modos ? opts.modos[0].v : 'reemplazar', prev: null, asoc: {}, extra: {}, envio: null };
    const dlg = PY.dialogo({ titulo: opts.titulo, sub: opts.sub || '', ancho: true, cuerpo: '<div id="imCuerpo"></div>', acciones: '<button type="button" class="btn secondary" id="imAtras" hidden>Atrás</button><button type="button" class="btn py-cta" id="imSig" hidden>Siguiente</button>' });
    const cuerpo = dlg.el.querySelector('#imCuerpo'); const sig = dlg.el.querySelector('#imSig'); const atras = dlg.el.querySelector('#imAtras');
    const pasos = () => `<ol class="iv-pasos">${['Subir archivo', 'Elegir columnas', 'Vista previa', 'Listo'].map((p, i) => `<li class="${i + 1 === st.paso ? 'actual' : i + 1 < st.paso ? 'hecho' : ''}">${p}</li>`).join('')}</ol>`;
    const plural = (n) => `${n} ${n === 1 ? 'fila' : 'filas'}`;

    const encFila = () => st.crudo[st.enc] || [];
    const debajo = () => st.crudo.slice(st.enc + 1);
    const nombreCol = (c) => (vacia(encFila()[c]) ? `Columna ${letra(c)}` : String(encFila()[c]));
    function ejemplo(c) { for (const r of debajo()) if (!vacia(r[c])) return corto(r[c], 30); return ''; }

    // Columnas con algo: nombre en el encabezado o algún dato debajo. Las
    // completamente vacías (por ejemplo, de celdas combinadas) no se ofrecen.
    function columnas() {
      const ancho = Math.max(encFila().length, ...debajo().map((r) => r.length), 0);
      const out = [];
      for (let c = 0; c < ancho; c += 1) if (!vacia(encFila()[c]) || debajo().some((r) => !vacia(r[c]))) out.push(c);
      return out;
    }
    function autodetectar() {
      st.cols = columnas();
      const enc = encFila().map((x) => norm(String(x ?? '')));
      const usadas = new Set(); st.mapa = {};
      for (const c of opts.campos) st.mapa[c.id] = '';
      for (const c of opts.campos) { const claves = clavesDe(c); const i = st.cols.find((k) => enc[k] && !usadas.has(k) && claves.includes(enc[k])); if (i !== undefined) { st.mapa[c.id] = i; usadas.add(i); } }
      for (const c of opts.campos) { if (st.mapa[c.id] !== '') continue; const claves = clavesDe(c); const i = st.cols.find((k) => enc[k] && !usadas.has(k) && claves.some((x) => parecida(enc[k], x))); if (i !== undefined) { st.mapa[c.id] = i; usadas.add(i); } }
      // Mapeo recordado de la vez anterior (por nombre de encabezado): gana sobre la detección.
      for (const [campo, encabezado] of Object.entries(opts.mapaRecordado || {})) {
        const i = st.cols.find((k) => enc[k] && enc[k] === norm(encabezado));
        if (i === undefined || !opts.campos.some((c) => c.id === campo)) continue;
        for (const k of Object.keys(st.mapa)) if (st.mapa[k] === i) st.mapa[k] = '';
        st.mapa[campo] = i;
      }
    }
    // Filas de datos: las de abajo del encabezado, sin el pie (totales, una
    // sola celda suelta, o sin ninguno de los datos obligatorios) del final.
    function datos() {
      const filas = debajo(); const nums = st.nums.slice(st.enc + 1);
      const obl = opts.campos.filter((c) => c.obligatorio && st.mapa[c.id] !== '');
      const esPie = (r) => {
        const llenas = r.filter((x) => !vacia(x));
        if (llenas.some((x) => typeof x === 'string' && /^(sub)?total/.test(norm(x)))) return true;
        if (obl.length && obl.every((c) => vacia(r[st.mapa[c.id]]))) return true;
        return obl.length >= 2 && llenas.length <= 1;
      };
      let fin = filas.length;
      while (fin > 0 && esPie(filas[fin - 1])) fin -= 1;
      if (fin === 0) fin = filas.length; // todo parecía pie: mejor mostrarlo y que se vea el error
      return { filas: filas.slice(0, fin), nums: nums.slice(0, fin), pie: filas.length - fin };
    }
    // Encabezado elegido para cada campo (para que quien llama pueda recordarlo).
    const encabezados = () => { const o = {}; for (const c of opts.campos) if (st.mapa[c.id] !== '') o[c.id] = String(encFila()[st.mapa[c.id]] ?? ''); return o; };
    function mapear() {
      const d = datos();
      st.envio = { filas: d.filas.map((r) => { const o = {}; for (const c of opts.campos) o[c.id] = st.mapa[c.id] === '' ? '' : (r[st.mapa[c.id]] ?? ''); return o; }), nums: d.nums };
    }
    const enviar = (confirmar) => opts.enviar(st.envio.filas, st.modo, confirmar, encabezados(), st.asoc, st.extra);
    const leerPaso2 = () => {
      cuerpo.querySelectorAll('[data-campo]').forEach((s) => { st.mapa[s.dataset.campo] = s.value === '' ? '' : Number(s.value); });
      const m = cuerpo.querySelector('[name="imModo"]:checked'); if (m) st.modo = m.value;
      if (opts.opciones && opts.opciones.leer) st.extra = opts.opciones.leer(cuerpo) || {};
    };

    async function pintar() {
      dlg.error('');
      atras.hidden = st.paso === 1 || st.paso === 4; sig.hidden = st.paso === 1;
      if (st.paso === 1) {
        cuerpo.innerHTML = `${pasos()}<button type="button" class="iv-drop" id="imElegir">${ic('upload')}<b>Elegí el archivo</b><span class="note" style="margin:0">Excel (.xlsx o .xls) o CSV. No se guarda: solo se leen sus filas.</span></button>`;
        cuerpo.querySelector('#imElegir').addEventListener('click', async () => {
          const file = await PY.elegirArchivo('.xlsx,.xls,.csv');
          if (!file) return;
          const boton = cuerpo.querySelector('#imElegir'); boton.disabled = true; boton.querySelector('b').textContent = 'Leyendo…';
          try {
            st.archivo = file.name;
            const leido = /\.csv$/i.test(file.name) ? leerCsv(await file.text()) : await opts.leer(await PY.archivoBase64(file), file.name);
            st.crudo = Array.isArray(leido) ? leido : (leido.filas || []);
            st.nums = !Array.isArray(leido) && Array.isArray(leido.numeros) && leido.numeros.length === st.crudo.length ? leido.numeros : st.crudo.map((_, i) => i + 1);
            if (st.crudo.length < 2) throw new Error('El archivo no tiene filas debajo del encabezado.');
            st.enc = detectarEncabezado(st.crudo, opts.campos, opts.mapaRecordado);
            if (st.enc >= st.crudo.length - 1) st.enc = 0;
            autodetectar(); st.paso = 2; pintar();
          } catch (e) { boton.disabled = false; boton.querySelector('b').textContent = 'Elegí el archivo'; dlg.error(e.message); }
        });
        return;
      }
      if (st.paso === 2) {
        const d = datos();
        const opcion = (c) => { const ej = ejemplo(c); return `${nombreCol(c)}${ej ? ` — ej.: ${ej}` : ''}`; };
        const filasEnc = st.crudo.slice(0, Math.min(FILAS_ENCABEZADO, st.crudo.length - 1));
        const MUESTRA = 10;
        cuerpo.innerHTML = `${pasos()}<p class="note" style="margin:0 0 10px"><strong>${h(st.archivo)}</strong> · <span id="imTotal">${plural(d.filas.length)}</span> de datos. Revisá qué columna del archivo corresponde a cada dato.</p>
          <div class="im-enc"><label for="imEnc">Encabezado en la fila</label><select id="imEnc">${filasEnc.map((r, i) => `<option value="${i}" ${i === st.enc ? 'selected' : ''}>${st.nums[i]} · ${h(corto(r.filter((x) => !vacia(x)).join(' · '), 70))}</option>`).join('')}</select><span>Es la fila con los nombres de las columnas. Si no es esa, cambiala.</span></div>
          <div class="iv-map">${opts.campos.map((c) => `<div class="field"><label for="im_${c.id}">${h(c.label)}${c.obligatorio ? ' *' : ''}</label><select id="im_${c.id}" data-campo="${c.id}"><option value="">${c.obligatorio ? 'Elegí una columna' : 'No está en el archivo'}</option>${st.cols.map((i) => `<option value="${i}" ${st.mapa[c.id] === i ? 'selected' : ''}>${h(opcion(i))}</option>`).join('')}</select></div>`).join('')}</div>
          ${opts.conModo ? `<div class="field"><span class="label">Si el producto ya tiene cantidad</span><div class="iv-modo iv-mot"><label><input type="radio" name="imModo" value="reemplazar" ${st.modo === 'reemplazar' ? 'checked' : ''} />Reemplazar cantidades</label><label><input type="radio" name="imModo" value="sumar" ${st.modo === 'sumar' ? 'checked' : ''} />Sumar a las actuales</label></div></div>` : ''}
          ${opts.modos ? `<div class="field"><span class="label">${h(opts.modoLabel || 'Cómo importar')}</span><div class="iv-modo iv-mot">${opts.modos.map((m) => `<label><input type="radio" name="imModo" value="${m.v}" ${st.modo === m.v ? 'checked' : ''} />${h(m.t)}</label>`).join('')}</div></div>` : ''}
          ${opts.opciones ? opts.opciones.html(st.extra) : ''}
          <p class="im-cuenta">${d.filas.length > MUESTRA ? `Primeras ${MUESTRA} de ${d.filas.length} filas` : plural(d.filas.length)}${d.pie ? ` · se ${d.pie === 1 ? 'ignora 1 fila' : `ignoran ${d.pie} filas`} de totales o pie al final` : ''}</p>
          <div class="py-prev im-muestra"><table><thead><tr><th>Fila</th>${st.cols.map((c) => `<th>${h(nombreCol(c))}</th>`).join('')}</tr></thead><tbody>${d.filas.slice(0, MUESTRA).map((r, i) => `<tr><td>${d.nums[i]}</td>${st.cols.map((c) => `<td>${h(String(r[c] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
        cuerpo.querySelector('#imEnc').addEventListener('change', (e) => { leerPaso2(); st.enc = Number(e.target.value); autodetectar(); pintar(); });
        if (opts.opciones && opts.opciones.iniciar) opts.opciones.iniciar(cuerpo);
        sig.textContent = 'Ver vista previa'; sig.disabled = false;
        return;
      }
      if (st.paso === 3) {
        const r = st.prev;
        const ET = { nueva: 'Nueva', actualiza: 'Actualiza', igual: 'Sin cambios', inactiva: 'Queda inactivo', sin_producto: 'Sin reconocer', error: 'Con error', ...(opts.etiquetas || {}) };
        const TX = { nuevas: 'nuevas', actualizan: 'actualizan', ...(opts.textos || {}) };
        const etiqueta = (f) => (typeof ET[f.estado] === 'function' ? ET[f.estado](f) : (ET[f.estado] || f.estado));
        // Número de fila en el archivo (no el orden dentro de los datos).
        const numFila = (f) => (f.n == null ? '—' : (st.envio.nums[f.n - 1] ?? f.n + 1));
        // Total a importar y chips del resumen: quien llama puede definirlos.
        const total = opts.total ? opts.total(r.resumen) : r.resumen.nuevas + r.resumen.actualizan;
        const chips = opts.chips ? opts.chips(r.resumen) : `${PY.chip('ok', `${r.resumen.nuevas} ${TX.nuevas}`, 'plus')}${PY.chip('info', `${r.resumen.actualizan} ${TX.actualizan}`, 'swap')}${r.resumen.errores ? PY.chip('bad', `${r.resumen.errores} con error (no se importan)`) : ''}`;
        // Filas que no se reconocen: se asocian a mano con un producto.
        const asociar = opts.asociar && r.filas.some((f) => f.estado === 'sin_producto');
        cuerpo.innerHTML = `${pasos()}<div class="py-chips" style="margin-bottom:10px">${chips}</div>${opts.notaPrevia ? `<p class="note" style="margin:0 0 8px">${h(opts.notaPrevia(r))}</p>` : ''}
          ${asociar ? `<datalist id="imAsocLista">${opts.asociar.map((p) => `<option value="${h(p.etiqueta)}"></option>`).join('')}</datalist>` : ''}
          <p class="im-cuenta"><b id="imFilas">${plural(r.filas.length)}</b>${r.filas.length > 8 ? ' · deslizá la tabla para verlas todas' : ''}</p>
          <div class="py-prev im-todas"><table><thead><tr><th>Fila</th><th>Nombre</th><th>Qué pasa</th><th>Detalle</th></tr></thead><tbody>${r.filas.map((f) => `<tr class="${f.estado}${f.aviso ? ' aviso' : ''}"><td>${numFila(f)}</td><td>${h(f.producto || '—')}${f.codigo ? `<small class="iv-cod">${h(f.codigo)}</small>` : ''}</td><td>${h(etiqueta(f))}</td><td>${h(f.detalle || '')}${asociar && f.estado === 'sin_producto' ? `<input class="im-asoc" list="imAsocLista" data-n="${f.n}" placeholder="Buscar producto…" aria-label="Producto para la fila ${numFila(f)}" autocomplete="off" />` : ''}</td></tr>`).join('')}</tbody></table></div>`;
        cuerpo.querySelectorAll('.im-asoc').forEach((inp) => inp.addEventListener('change', async () => {
          const p = opts.asociar.find((x) => x.etiqueta === inp.value.trim());
          if (!p) { if (inp.value.trim()) dlg.error('Elegí un producto de la lista.'); return; }
          st.asoc[inp.dataset.n] = p.id; inp.disabled = true;
          const pos = cuerpo.querySelector('.im-todas').scrollTop;
          try { st.prev = await enviar(false); await pintar(); cuerpo.querySelector('.im-todas').scrollTop = pos; } catch (e) { delete st.asoc[inp.dataset.n]; inp.disabled = false; dlg.error(e.message); }
        }));
        sig.textContent = opts.textoBoton ? opts.textoBoton(r.resumen) : `Importar ${total}`; sig.disabled = !total;
        return;
      }
      const r = st.prev;
      const final = opts.accionFinal ? opts.accionFinal(r) : null;
      cuerpo.innerHTML = `${pasos()}<div class="py-empty" style="padding:26px 10px"><div class="py-empty-ic" style="background:#dcf5e4;color:#15803d">${ic('check')}</div><h2>Importación lista</h2><p id="imListo">${opts.textoListo ? h(opts.textoListo(r)) : `${r.resumen.nuevas} nuevas y ${r.resumen.actualizan} actualizadas${r.resumen.errores ? `. ${r.resumen.errores} filas con error no se importaron.` : '.'}`}</p>${final ? `<button type="button" class="btn py-cta" id="imFinal" style="margin-top:14px">${final.icono ? ic(final.icono) : ''}${h(final.texto)}</button>` : ''}</div>`;
      if (final) cuerpo.querySelector('#imFinal').addEventListener('click', () => { dlg.cerrar(); final.fn(r); });
      sig.hidden = false; sig.textContent = 'Cerrar'; sig.disabled = false; sig.classList.toggle('secondary', !!final); sig.classList.toggle('py-cta', !final);
      dlg.el.querySelector('[data-cerrar]').hidden = true;
    }

    // El botón se bloquea mientras trabaja (su texto lo pone cada paso).
    let ocupado = false;
    sig.addEventListener('click', async () => {
      if (ocupado) return;
      ocupado = true; sig.disabled = true; sig.setAttribute('aria-busy', 'true');
      try {
        if (st.paso === 2) {
          leerPaso2();
          const falta = opts.campos.find((c) => c.obligatorio && st.mapa[c.id] === '');
          if (falta) { dlg.error(`Elegí qué columna es "${falta.label}".`); sig.disabled = false; return; }
          mapear();
          if (!st.envio.filas.length) { dlg.error('No hay filas de datos debajo de esa fila de encabezado. Probá con otra.'); sig.disabled = false; return; }
          st.asoc = {}; st.prev = await enviar(false); st.paso = 3; await pintar();
        } else if (st.paso === 3) {
          st.prev = await enviar(true); st.paso = 4; await pintar();
          if (opts.alTerminar) opts.alTerminar(st.prev);
        } else if (st.paso === 4) dlg.cerrar();
      } catch (e) { dlg.error(e.message); sig.disabled = false; } finally { ocupado = false; sig.removeAttribute('aria-busy'); }
    });
    atras.addEventListener('click', () => { st.paso -= 1; pintar(); });
    pintar();
  }

  return { abrir, leerCsv, detectarEncabezado };
})();
