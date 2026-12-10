// ---------------------------------------------------------------------
// Tarjeta "Últimas novedades" del Inicio (board.html, mantenimiento.html,
// mi-tablero.html). Se monta sola en <section id="nvUltimas">.
//
// Usa /api/novedades/resumen: el servidor ya filtra lo que cada usuario
// puede ver. Si el rol no tiene Novedades (403) o no hay nada vigente,
// la tarjeta no se muestra.
// Requiere api.js y novedades-formato.js (NVF).
// ---------------------------------------------------------------------
(function () {
  'use strict';
  const ICONOS = {
    tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    ops: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 4v5M16 4v5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    cap: '<path d="m2 9 10-5 10 5-10 5Z"/><path d="M6 11v5c3 2.5 9 2.5 12 0v-5"/>',
    news: '<path d="M4 5h13v14H6a2 2 0 0 1-2-2Z"/><path d="M17 9h3v8a2 2 0 0 1-4 0M8 9h5M8 13h5"/>',
  };
  const ic = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONOS[n] || ICONOS.news}</svg>`;

  function item(x) {
    const F = window.NVF; const h = F.h;
    const cat = F.CATEGORIAS[x.categoria] || F.CATEGORIAS.general;
    const media = x.foto != null
      ? `<span class="nvc-media"><img src="/api/novedades/fotos/${Number(x.foto)}" alt="" loading="lazy"></span>`
      : `<span class="nvc-media icono" style="--c:${cat.color};--cb:${cat.bg}">${ic(cat.icono)}</span>`;
    return `<li><a class="nvc-item${x.leida ? '' : ' nueva'}" href="/novedades.html?id=${Number(x.id)}">
      ${media}
      <span class="nvc-txt">
        <span class="nvc-meta"><span class="nvc-cat" style="--c:${cat.color};--cb:${cat.bg}">${h(cat.label)}</span>${x.fijada ? '<span class="nvc-fij">Fijada</span>' : ''}<time>${h(F.cuando(x.created_at))}</time></span>
        <b>${h(x.titulo)}</b>
        <span class="nvc-res">${h(x.resumen)}</span>
        <span class="nvc-por">${h(x.autor)}</span>
      </span>
      ${x.leida ? '' : '<span class="nvc-dot" aria-label="Sin leer"></span>'}
    </a></li>`;
  }

  async function montar() {
    const caja = document.getElementById('nvUltimas');
    if (!caja || typeof api !== 'function' || !window.NVF) return;
    caja.innerHTML = `<div class="nvc-head"><h2>Últimas novedades</h2></div><ul class="nvc-list">${'<li><span class="nvc-skel"></span></li>'.repeat(3)}</ul>`;
    caja.hidden = false;
    let r;
    try { r = await api('/api/novedades/resumen?n=3'); } catch { caja.hidden = true; caja.innerHTML = ''; return; }
    if (!r || !r.ultimas || !r.ultimas.length) { caja.hidden = true; caja.innerHTML = ''; return; }
    const extra = [r.no_leidas ? `<span class="nvc-badge">${r.no_leidas} sin leer</span>` : '', r.pendientes_decision ? `<a class="nvc-badge dec" href="/novedades.html?pendientes=1">${r.pendientes_decision} para decidir</a>` : ''].join('');
    caja.innerHTML = `<div class="nvc-head"><h2>Últimas novedades</h2>${extra}<a class="nvc-todas" href="/novedades.html">Ver todas <span aria-hidden="true">→</span></a></div>
      <ul class="nvc-list">${r.ultimas.map(item).join('')}</ul>`;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar); else montar();
}());
