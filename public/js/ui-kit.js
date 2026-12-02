// ---------------------------------------------------------------------
// Ronda 23: componentes de interfaz compartidos.
//  - Selector de complejo (reemplaza las filas de botones "sucursal-tabs").
//  - Selector de mes con flechas ‹ mes › y desplegable de meses.
//  - Avatar con iniciales y fecha relativa ("hace 2 h").
//  - Preparación de fotos para subir desde el celular (HEIC, cámara).
// Depende de api.js (escapeHtml, Api, toJsDate). Se carga después de él.
// ---------------------------------------------------------------------

const UI_ICONS = {
  building: '<path d="M4 21V5l8-2v18M12 7l8 2v12M8 9h1M8 13h1M8 17h1M15 12h1M15 16h1M3 21h18"/>',
  buildings: '<path d="M3 21V8l6-2v15M9 9l6-2v14M15 9l6 2v10M2 21h20M5.5 11h1M5.5 15h1M11.5 11h1M11.5 15h1M17.5 14h1M17.5 17h1"/>',
  chevronDown: '<path d="M6 9l6 6 6-6"/>',
  chevronLeft: '<path d="M15 6l-6 6 6 6"/>',
  chevronRight: '<path d="M9 6l6 6-6 6"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  calendar: '<path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5"/>',
  send: '<path d="M4 12l16-8-6 16-2.5-6.5z"/><path d="M11.5 13.5L20 4"/>',
  reply: '<path d="M10 8L5 12l5 4M5 12h9a5 5 0 0 1 5 5v1"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  trash: '<path d="M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  image: '<path d="M4 5h16v14H4z"/><path d="M4 16l5-5 4 4 3-3 4 4"/><circle cx="15.5" cy="9" r="1.5"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
};
function uiIcon(name, cls = 'ui-icon') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${UI_ICONS[name] || ''}</svg>`;
}

// ---------------------------------------------------------------------
// Preferencia "último complejo elegido", por usuario y guardada en el
// servidor (vale en cualquier dispositivo). Se guarda también en
// localStorage para mostrarla al instante mientras llega la del servidor.
// El valor guardado NUNCA amplía acceso: cada pantalla lo valida contra las
// opciones que el backend le dio a esa persona.
// ---------------------------------------------------------------------
let _prefsPromise = null;
function loadUserPreferences() {
  if (!_prefsPromise) _prefsPromise = api('/api/me/preferences').catch(() => ({}));
  return _prefsPromise;
}
async function getPreferredComplejo(userId) {
  const prefs = await loadUserPreferences();
  if (prefs && prefs.complejo) return prefs.complejo;
  try { return localStorage.getItem(`cg_complejo_${userId}`); } catch { return null; }
}
function savePreferredComplejo(userId, value) {
  const v = String(value);
  try { localStorage.setItem(`cg_complejo_${userId}`, v); } catch { /* no disponible */ }
  _prefsPromise = loadUserPreferences().then((p) => ({ ...(p || {}), complejo: v }));
  api('/api/me/preferences/complejo', { method: 'PUT', body: JSON.stringify({ value: v }) }).catch(() => { /* no bloquea */ });
}
// Elige el valor inicial: lo guardado si es válido, si no el fallback.
function pickComplejo(saved, options, allowAll, fallback) {
  if (saved === 'all' && allowAll) return 'all';
  const n = Number(saved);
  if (saved && Number.isInteger(n) && options.some((o) => Number(o.id) === n)) return n;
  return fallback;
}

// ---------------------------------------------------------------------
// Selector de complejo.
//
//   const picker = renderComplejoPicker(container, {
//     options: [{id, name}], value: id|'all'|null, allowAll: bool,
//     onChange: (value) => {}, userId, label: 'Complejo',
//     placeholder: 'Elegí un complejo', remember: true,
//   });
//   picker.setValue(v); picker.setOptions(opts, allowAll);
//
// Con una sola opción (y sin "Todos"), se muestra el nombre como texto fijo.
// Con más: un botón con el complejo actual que abre un menú (en celular, un
// panel desde abajo). Si hay más de 5 opciones, el menú trae buscador.
// ---------------------------------------------------------------------
let _complejoPickerSeq = 0;
function renderComplejoPicker(container, opts) {
  const id = `cpk${++_complejoPickerSeq}`;
  const state = {
    options: opts.options || [],
    allowAll: !!opts.allowAll,
    value: opts.value === undefined ? null : opts.value,
    query: '',
    open: false,
    active: 0,
  };
  const allLabel = opts.allLabel || 'Todos los complejos';
  const label = opts.label || 'Complejo';
  const placeholder = opts.placeholder || 'Elegí un complejo';

  function items() {
    const list = [];
    if (state.allowAll) list.push({ id: 'all', name: allLabel, all: true });
    state.options.forEach((o) => list.push({ id: Number(o.id), name: o.name }));
    return list;
  }
  function currentName() {
    if (state.value === 'all') return allLabel;
    const o = state.options.find((x) => Number(x.id) === Number(state.value));
    return o ? o.name : null;
  }
  function filtered() {
    const q = state.query.trim().toLocaleLowerCase('es');
    const norm = (s) => s.toLocaleLowerCase('es').normalize('NFD').replace(/[̀-ͯ]/g, '');
    return q ? items().filter((it) => norm(it.name).includes(norm(q))) : items();
  }

  function render() {
    const list = items();
    container.classList.add('cpk-host');
    if (list.length <= 1) {
      const only = list[0];
      container.innerHTML = only
        ? `<span class="cpk-static" aria-label="${escapeHtml(label)}: ${escapeHtml(only.name)}">${uiIcon('building', 'cpk-ico')}<span>${escapeHtml(only.name)}</span></span>`
        : '';
      return;
    }
    const name = currentName();
    container.innerHTML = `
      <div class="cpk">
        <button type="button" class="cpk-btn${name ? '' : ' is-empty'}" id="${id}-btn" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}-pop">
          ${uiIcon(state.value === 'all' ? 'buildings' : 'building', 'cpk-ico')}
          <span class="cpk-text"><span class="cpk-label">${escapeHtml(label)}</span><span class="cpk-name">${escapeHtml(name || placeholder)}</span></span>
          ${uiIcon('chevronDown', 'cpk-caret')}
        </button>
      </div>`;
    container.querySelector('.cpk-btn').addEventListener('click', () => (state.open ? close() : openMenu()));
  }

  let pop = null;
  let scrim = null;
  function isSheet() { return window.matchMedia('(max-width: 600px)').matches; }
  function openMenu() {
    state.open = true;
    state.query = '';
    const btn = container.querySelector('.cpk-btn');
    btn.setAttribute('aria-expanded', 'true');
    const list = items();
    const withSearch = state.options.length > 5; // "más de 5 sucursales"
    pop = document.createElement('div');
    pop.className = `cpk-pop${isSheet() ? ' is-sheet' : ''}`;
    pop.id = `${id}-pop`;
    pop.innerHTML = `
      ${isSheet() ? `<div class="cpk-sheet-head"><span class="cpk-grab" aria-hidden="true"></span><strong>${escapeHtml(label)}</strong></div>` : ''}
      ${withSearch ? `<label class="cpk-search">${uiIcon('search', 'cpk-search-ico')}<input type="search" placeholder="Buscar complejo" aria-label="Buscar complejo" autocomplete="off" /></label>` : ''}
      <ul class="cpk-list" role="listbox" aria-label="${escapeHtml(label)}" tabindex="-1"></ul>`;
    document.body.appendChild(pop);
    if (isSheet()) {
      scrim = document.createElement('div');
      scrim.className = 'cpk-scrim';
      scrim.addEventListener('click', close);
      document.body.appendChild(scrim);
      document.body.classList.add('cpk-locked');
    } else {
      position();
    }
    const cur = filtered().findIndex((it) => String(it.id) === String(state.value));
    state.active = cur >= 0 ? cur : 0;
    renderList();
    const search = pop.querySelector('input[type="search"]');
    if (search) {
      search.addEventListener('input', () => { state.query = search.value; state.active = 0; renderList(); });
      search.addEventListener('keydown', onKey);
      if (!isSheet()) search.focus();
    } else {
      pop.querySelector('.cpk-list').focus();
    }
    pop.addEventListener('keydown', onKey);
    setTimeout(() => document.addEventListener('pointerdown', onOutside, true), 0);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
  }
  function position() {
    if (!pop || pop.classList.contains('is-sheet')) return;
    const btn = container.querySelector('.cpk-btn');
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const w = Math.max(r.width, 260);
    const left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    pop.style.width = `${w}px`;
    pop.style.left = `${left}px`;
    const below = window.innerHeight - r.bottom;
    if (below < 260 && r.top > below) { pop.style.top = ''; pop.style.bottom = `${window.innerHeight - r.top + 6}px`; } else { pop.style.bottom = ''; pop.style.top = `${r.bottom + 6}px`; }
  }
  function renderList() {
    const ul = pop.querySelector('.cpk-list');
    const list = filtered();
    if (state.active >= list.length) state.active = Math.max(0, list.length - 1);
    ul.innerHTML = list.length ? list.map((it, i) => {
      const selected = String(it.id) === String(state.value);
      return `<li role="option" id="${id}-opt-${i}" data-value="${it.id}" aria-selected="${selected}" class="cpk-opt${i === state.active ? ' is-active' : ''}${it.all ? ' is-all' : ''}">
        ${uiIcon(it.all ? 'buildings' : 'building', 'cpk-opt-ico')}<span>${escapeHtml(it.name)}</span>${selected ? uiIcon('check', 'cpk-check') : ''}
      </li>`;
    }).join('') : '<li class="cpk-empty">Ningún complejo coincide con la búsqueda</li>';
    ul.setAttribute('aria-activedescendant', list.length ? `${id}-opt-${state.active}` : '');
    ul.querySelectorAll('.cpk-opt').forEach((li) => li.addEventListener('click', () => choose(li.dataset.value)));
    const act = ul.querySelector('.is-active');
    if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
  }
  function onKey(e) {
    const list = filtered();
    if (e.key === 'ArrowDown') { e.preventDefault(); state.active = Math.min(list.length - 1, state.active + 1); renderList(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); state.active = Math.max(0, state.active - 1); renderList(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (list[state.active]) choose(String(list[state.active].id)); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') { close(false); }
  }
  function onOutside(e) {
    if (pop && !pop.contains(e.target) && !container.contains(e.target)) close(false);
  }
  function close(focusBtn = true) {
    state.open = false;
    document.removeEventListener('pointerdown', onOutside, true);
    window.removeEventListener('resize', position);
    window.removeEventListener('scroll', position, true);
    if (pop) pop.remove();
    if (scrim) scrim.remove();
    pop = null; scrim = null;
    document.body.classList.remove('cpk-locked');
    const btn = container.querySelector('.cpk-btn');
    if (btn) { btn.setAttribute('aria-expanded', 'false'); if (focusBtn) btn.focus(); }
  }
  function choose(raw) {
    const v = raw === 'all' ? 'all' : Number(raw);
    close();
    if (String(v) === String(state.value)) return;
    state.value = v;
    if (opts.remember !== false && opts.userId) savePreferredComplejo(opts.userId, v);
    render();
    if (opts.onChange) opts.onChange(v);
  }

  render();
  return {
    setValue(v) { state.value = v; render(); },
    setOptions(options, allowAll) { state.options = options || []; if (allowAll !== undefined) state.allowAll = !!allowAll; render(); },
    getValue() { return state.value; },
    isMulti() { return items().length > 1; },
  };
}

// ---------------------------------------------------------------------
// Selector de mes: ‹ diciembre 2026 › + desplegable con la grilla de meses.
//   renderMonthPicker(container, { value: 'YYYY-MM', onChange, max: 'YYYY-MM' })
// ---------------------------------------------------------------------
const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function fmtMonthLong(ym) {
  const [y, m] = String(ym).split('-').map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}
function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}
function currentYm() { return new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 7); }
let _monthPickerSeq = 0;
function renderMonthPicker(container, opts) {
  const id = `mpk${++_monthPickerSeq}`;
  let value = opts.value || currentYm();
  const max = opts.max || null;
  let viewYear = Number(value.slice(0, 4));
  let pop = null;
  function render() {
    const atMax = max && value >= max;
    container.innerHTML = `
      <div class="mpk" role="group" aria-label="${escapeHtml(opts.label || 'Mes')}">
        <button type="button" class="mpk-arrow" data-d="-1" aria-label="Mes anterior">${uiIcon('chevronLeft')}</button>
        <button type="button" class="mpk-label" aria-haspopup="dialog" aria-expanded="false" aria-controls="${id}-pop">
          ${uiIcon('calendar', 'mpk-ico')}<span>${escapeHtml(fmtMonthLong(value))}</span>
        </button>
        <button type="button" class="mpk-arrow" data-d="1" aria-label="Mes siguiente" ${atMax ? 'disabled' : ''}>${uiIcon('chevronRight')}</button>
      </div>`;
    container.querySelectorAll('.mpk-arrow').forEach((b) => b.addEventListener('click', () => set(shiftMonth(value, Number(b.dataset.d)))));
    container.querySelector('.mpk-label').addEventListener('click', () => (pop ? closePop() : openPop()));
  }
  function set(v) {
    if (max && v > max) v = max;
    if (v === value) return;
    value = v;
    render();
    if (opts.onChange) opts.onChange(v);
  }
  function openPop() {
    viewYear = Number(value.slice(0, 4));
    pop = document.createElement('div');
    pop.className = 'mpk-pop';
    pop.id = `${id}-pop`;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Elegir mes');
    container.querySelector('.mpk').appendChild(pop);
    container.querySelector('.mpk-label').setAttribute('aria-expanded', 'true');
    renderPop();
    setTimeout(() => document.addEventListener('pointerdown', onOutside, true), 0);
    pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePop(); } });
  }
  function renderPop() {
    pop.innerHTML = `
      <div class="mpk-year">
        <button type="button" class="mpk-arrow sm" data-y="-1" aria-label="Año anterior">${uiIcon('chevronLeft')}</button>
        <strong>${viewYear}</strong>
        <button type="button" class="mpk-arrow sm" data-y="1" aria-label="Año siguiente" ${max && viewYear >= Number(max.slice(0, 4)) ? 'disabled' : ''}>${uiIcon('chevronRight')}</button>
      </div>
      <div class="mpk-grid">
        ${MONTH_NAMES.map((n, i) => {
          const ym = `${viewYear}-${String(i + 1).padStart(2, '0')}`;
          const dis = max && ym > max;
          return `<button type="button" data-ym="${ym}" class="${ym === value ? 'is-current' : ''}" ${dis ? 'disabled' : ''} aria-pressed="${ym === value}">${n.slice(0, 3)}</button>`;
        }).join('')}
      </div>`;
    pop.querySelectorAll('[data-y]').forEach((b) => b.addEventListener('click', () => { viewYear += Number(b.dataset.y); renderPop(); }));
    pop.querySelectorAll('[data-ym]').forEach((b) => b.addEventListener('click', () => { closePop(); set(b.dataset.ym); }));
    const cur = pop.querySelector('.is-current') || pop.querySelector('[data-ym]:not([disabled])');
    if (cur) cur.focus();
  }
  function onOutside(e) { if (pop && !container.contains(e.target)) closePop(); }
  function closePop() {
    document.removeEventListener('pointerdown', onOutside, true);
    if (pop) pop.remove();
    pop = null;
    const lb = container.querySelector('.mpk-label');
    if (lb) { lb.setAttribute('aria-expanded', 'false'); lb.focus(); }
  }
  render();
  return { getValue: () => value, setValue: (v) => { value = v; render(); } };
}

// ---------------------------------------------------------------------
// Avatar con iniciales (color estable por persona) y fecha relativa.
// ---------------------------------------------------------------------
const AVATAR_TONES = ['#0047b3', '#6b2fd6', '#00796b', '#b4237a', '#9a5b00', '#1f5fa8', '#4b5bd6', '#7a3a10'];
function personInitials(name) {
  const words = String(name || '').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  return (words.slice(0, 2).map((w) => w[0]).join('') || '?').toUpperCase();
}
function avatarHtml(name, seed, cls = '') {
  const n = Math.abs(Number(seed) || String(name || '').split('').reduce((a, c) => a + c.charCodeAt(0), 0));
  return `<span class="avatar ${cls}" style="--av:${AVATAR_TONES[n % AVATAR_TONES.length]}" aria-hidden="true">${escapeHtml(personInitials(name))}</span>`;
}
function relativeTime(value) {
  const d = toJsDate(value);
  if (isNaN(d)) return '';
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 45) return 'recién';
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  const days = Math.round(h / 24);
  if (days === 1) return 'ayer';
  if (days < 7) return `hace ${days} días`;
  return d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short', timeZone: 'America/Argentina/Buenos_Aires' });
}

// ---------------------------------------------------------------------
// Ronda 23, punto 4.1: fotos desde el celular.
//
// Causas encontradas del "no puedo subir la foto" (ver informe):
//  1. La compresión es asíncrona y nadie esperaba su resultado: si se
//     tocaba "Guardar" mientras el celular todavía procesaba la foto (1-3 s
//     con una foto de cámara de 12 MP), el formulario veía "sin foto" y
//     respondía "La foto de evidencia es obligatoria".
//  2. Si la compresión fallaba (p.ej. una foto HEIC que el navegador no
//     sabe abrir), el error se tragaba en silencio: la foto se descartaba
//     sin avisar.
//  3. Se leía el archivo completo como texto base64 (FileReader) antes de
//     decodificarlo: con fotos grandes, en iPhone, puede quedarse sin
//     memoria y la imagen sale vacía ("data:,"), que el servidor rechaza.
//
// prepareImageForUpload(file) decodifica la imagen sin pasar por base64
// (createImageBitmap o un objectURL), respeta la orientación de la cámara,
// la achica por su lado más largo y la exporta SIEMPRE a JPEG comprimido.
// Si algo falla, rechaza con un mensaje claro para mostrar en pantalla.
// ---------------------------------------------------------------------
const UPLOAD_MAX_SIDE = 1600;
const UPLOAD_MAX_BYTES = 1_400_000; // muy por debajo del límite del servidor (3,5 MB)

function _isHeic(file) {
  return /image\/hei[cf]/i.test(file.type || '') || /\.(heic|heif)$/i.test(file.name || '');
}
async function _decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* se prueba con <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('decode')); img.src = url; });
    if (!img.naturalWidth) throw new Error('decode');
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
function _canvasToJpegDataUrl(canvas, quality) {
  return new Promise((resolve) => {
    if (canvas.toBlob) {
      canvas.toBlob((blob) => {
        if (!blob) { resolve(canvas.toDataURL('image/jpeg', quality)); return; }
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => resolve(canvas.toDataURL('image/jpeg', quality));
        r.readAsDataURL(blob);
      }, 'image/jpeg', quality);
    } else {
      resolve(canvas.toDataURL('image/jpeg', quality));
    }
  });
}
async function prepareImageForUpload(file, opts = {}) {
  if (!file) throw new Error('No se eligió ninguna foto.');
  if (file.type && !/^image\//i.test(file.type) && !_isHeic(file)) {
    throw new Error('Ese archivo no es una foto. Elegí una imagen (JPG, PNG, HEIC) o sacala con la cámara.');
  }
  let source;
  try {
    source = await _decodeImage(file);
  } catch {
    if (_isHeic(file)) {
      throw new Error('La foto está en formato HEIC/HEIF y este navegador no la puede abrir. Tocá "Sacar foto" para usar la cámara directamente. Para que no vuelva a pasar: en iPhone, Ajustes > Cámara > Formatos > "Más compatible"; en Samsung, Cámara > Ajustes > Formatos > desactivar "Imágenes de alta eficiencia".');
    }
    throw new Error('No se pudo abrir la foto. Probá sacarla de nuevo con la cámara o elegir otra.');
  }
  const w = source.width || source.naturalWidth;
  const h = source.height || source.naturalHeight;
  if (!w || !h) throw new Error('La foto llegó vacía. Probá sacarla de nuevo.');
  const maxSide = opts.maxSide || UPLOAD_MAX_SIDE;
  let scale = Math.min(1, maxSide / Math.max(w, h));
  let quality = 0.8;
  for (let attempt = 0; attempt < 6; attempt++) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // las PNG con transparencia no quedan negras
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    // eslint-disable-next-line no-await-in-loop
    const dataUrl = await _canvasToJpegDataUrl(canvas, quality);
    if (!/^data:image\/jpeg;base64,/.test(dataUrl) || dataUrl.length < 200) {
      // El celular no pudo armar la imagen a ese tamaño: se reintenta más chica.
      scale *= 0.7;
      continue;
    }
    const bytes = Math.round((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75);
    if (bytes <= (opts.maxBytes || UPLOAD_MAX_BYTES)) {
      if (source.close) source.close();
      return { dataUrl, width: canvas.width, height: canvas.height, bytes };
    }
    quality = Math.max(0.5, quality - 0.12);
    scale *= 0.85;
  }
  if (source.close) source.close();
  throw new Error('No se pudo achicar la foto lo suficiente. Probá con otra foto.');
}
function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

// Diálogo con un campo de texto (reemplaza a prompt() del navegador).
// Devuelve el texto ingresado o null si se cancela.
function promptDialog({ title, label = '', value = '', confirmText = 'Guardar', required = true, multiline = false, inputmode = '' } = {}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="pdT">
      <h3 id="pdT"></h3>
      <div class="field"><label for="pdIn"></label>${multiline ? '<textarea id="pdIn"></textarea>' : `<input id="pdIn" ${inputmode ? `inputmode="${inputmode}"` : ''} />`}</div>
      <div class="error-msg" id="pdErr" role="alert"></div>
      <div class="modal-actions"><button type="button" class="btn secondary" data-act="cancel">Cancelar</button><button type="button" class="btn" data-act="ok"></button></div></div>`;
    backdrop.querySelector('#pdT').textContent = title || '';
    backdrop.querySelector('label').textContent = label;
    backdrop.querySelector('[data-act="ok"]').textContent = confirmText;
    const input = backdrop.querySelector('#pdIn');
    input.value = value;
    const done = (v) => { backdrop.remove(); resolve(v); };
    const ok = () => {
      const v = input.value.trim();
      if (required && !v) { backdrop.querySelector('#pdErr').textContent = 'Este campo es obligatorio.'; return; }
      done(v);
    };
    backdrop.querySelector('[data-act="cancel"]').addEventListener('click', () => done(null));
    backdrop.querySelector('[data-act="ok"]').addEventListener('click', ok);
    if (!multiline) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) done(null); });
    document.body.appendChild(backdrop);
    input.focus();
    if (input.select) input.select();
  });
}
