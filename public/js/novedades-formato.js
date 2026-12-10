// ---------------------------------------------------------------------
// Novedades: piezas compartidas entre la pantalla (novedades.js) y la
// tarjeta "Últimas novedades" del Inicio (novedades-card.js).
//
//  - formato(texto): el formato simple del cuerpo, siempre escapado:
//      **negrita**, listas ("- " o "1. " al principio de la línea),
//      [texto](https://…) y direcciones http(s) sueltas como links.
//  - CATEGORIAS: nombre y color de cada categoría.
//  - cuando(ts): "hace 5 min", "hoy 14:32", "ayer 18:05", "3 dic."
//  - avatar(nombre, iniciales): círculo con iniciales y color estable.
// ---------------------------------------------------------------------
(function (root) {
  'use strict';
  const h = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const CATEGORIAS = {
    promos: { label: 'Vouchers y promos', color: '#a21caf', bg: '#fae8ff', icono: 'tag' },
    operaciones: { label: 'Operaciones', color: '#0052cc', bg: '#e0ecff', icono: 'ops' },
    rrhh: { label: 'RRHH', color: '#15803d', bg: '#dcfce7', icono: 'users' },
    capacitacion: { label: 'Capacitación', color: '#a45108', bg: '#fef3c7', icono: 'cap' },
    general: { label: 'General', color: '#334155', bg: '#e8edf5', icono: 'news' },
  };

  // Links: solo http(s). Se arman sobre el texto ya escapado.
  function enlaces(t) {
    const partes = [];
    let out = t.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]{1,500})\)/g, (_, txt, url) => {
      partes.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${txt}</a>`);
      return `\u0000${partes.length - 1}\u0000`;
    });
    out = out.replace(/(^|[\s(])(https?:\/\/[^\s<]{2,500})/g, (_, pre, url) => {
      const limpio = url.replace(/[.,;:!?)]+$/, '');
      const resto = url.slice(limpio.length);
      partes.push(`<a href="${limpio}" target="_blank" rel="noopener noreferrer">${limpio.replace(/^https?:\/\//, '').slice(0, 60)}${limpio.length > 68 ? '…' : ''}</a>`);
      return `${pre}\u0000${partes.length - 1}\u0000${resto}`;
    });
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => partes[Number(i)]);
  }
  function enLinea(t) {
    return enlaces(t).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  }
  function formato(texto) {
    const lineas = h(String(texto || '').replace(/\r\n?/g, '\n')).split('\n');
    const out = []; let lista = null; let parrafo = [];
    const cerrarParrafo = () => { if (parrafo.length) { out.push(`<p>${parrafo.map(enLinea).join('<br>')}</p>`); parrafo = []; } };
    const cerrarLista = () => { if (lista) { out.push(`<${lista.tipo}>${lista.items.map((i) => `<li>${enLinea(i)}</li>`).join('')}</${lista.tipo}>`); lista = null; } };
    for (const l of lineas) {
      const ul = l.match(/^\s*[-*•]\s+(.*)$/); const ol = l.match(/^\s*\d+[.)]\s+(.*)$/);
      if (ul || ol) {
        cerrarParrafo();
        const tipo = ul ? 'ul' : 'ol';
        if (!lista || lista.tipo !== tipo) { cerrarLista(); lista = { tipo, items: [] }; }
        lista.items.push((ul || ol)[1]);
      } else if (!l.trim()) { cerrarParrafo(); cerrarLista(); } else { cerrarLista(); parrafo.push(l); }
    }
    cerrarParrafo(); cerrarLista();
    return out.join('');
  }
  // Texto plano corto (para resúmenes): sin marcas de formato.
  function plano(texto, max = 160) {
    return String(texto || '').replace(/\*\*/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '').replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function fecha(ts) {
    if (!ts) return null;
    if (typeof toJsDate === 'function') return toJsDate(ts);
    const s = String(ts);
    return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  }
  const AR = 'America/Argentina/Buenos_Aires';
  const dia = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: AR }).format(d);
  const hora = (d) => new Intl.DateTimeFormat('es-AR', { timeZone: AR, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  function cuando(ts) {
    const d = fecha(ts); if (!d || Number.isNaN(d.getTime())) return '';
    const seg = (Date.now() - d.getTime()) / 1000;
    if (seg < 60) return 'recién';
    if (seg < 3600) return `hace ${Math.floor(seg / 60)} min`;
    const hoy = dia(new Date()); const ayer = dia(new Date(Date.now() - 86400000));
    if (dia(d) === hoy) return `hoy ${hora(d)}`;
    if (dia(d) === ayer) return `ayer ${hora(d)}`;
    const mismoAnio = dia(d).slice(0, 4) === hoy.slice(0, 4);
    return new Intl.DateTimeFormat('es-AR', { timeZone: AR, day: 'numeric', month: 'short', year: mismoAnio ? undefined : 'numeric' }).format(d);
  }
  function cuandoLargo(ts) {
    const d = fecha(ts); if (!d || Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('es-AR', { timeZone: AR, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  }

  // Color estable por nombre (paleta de marca, contraste AA con texto blanco).
  const TONOS = [['#0052cc', '#6b2bd6'], ['#003399', '#0066ff'], ['#6b2bd6', '#a21caf'], ['#0f766e', '#0052cc'], ['#7c2d92', '#3730a3'], ['#1e40af', '#7c3aed']];
  function avatar(nombre, iniciales, cls = '') {
    let n = 0; for (const ch of String(nombre || '')) n = (n * 31 + ch.charCodeAt(0)) % 997;
    const [a, b] = TONOS[n % TONOS.length];
    return `<span class="nv-av ${cls}" style="--av1:${a};--av2:${b}" aria-hidden="true">${h(iniciales || '?')}</span>`;
  }

  root.NVF = { h, formato, plano, CATEGORIAS, cuando, cuandoLargo, avatar };
}(typeof self !== 'undefined' ? self : this));
