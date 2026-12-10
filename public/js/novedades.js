// ---------------------------------------------------------------------
// Novedades: muro de la intranet (API /api/novedades, src/novedades.js).
//
// Muro con tarjetas grandes (foto de portada, autor, categoría, público),
// fijadas arriba con borde de marca, "👍 Entendido", comentarios en hilo,
// "Leído por N de M" con la lista de lectores, galería con vista ampliada,
// editor en panel lateral con vista previa en vivo y, en el celular, botón
// flotante "+ Publicar". Una publicación se marca leída cuando se ve en
// pantalla un momento.
//
// Permisos: los decide el servidor. Acá solo se ocultan los controles que
// el rol no puede usar (puede.publicar, puede.comentar, item.puede.*).
// ---------------------------------------------------------------------
(() => {
  const { h, formato, plano, CATEGORIAS, cuando, cuandoLargo, avatar } = NVF;
  const ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    pin: '<path d="M12 21s-6.5-5.4-6.5-11a6.5 6.5 0 0 1 13 0C18.5 15.6 12 21 12 21z"/><circle cx="12" cy="10" r="2.3"/>',
    tack: '<path d="M9 3h6l-1 6 3 3v2H7v-2l3-3zM12 14v7"/>',
    users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 6M17.5 19a5 5 0 0 0-2.3-4.2"/>',
    chat: '<path d="M4.5 5.5h15v10h-8l-4.5 3.5v-3.5h-2.5z"/>',
    eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    more: '<circle cx="5.5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18.5" cy="12" r="1.4"/>',
    x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    left: '<path d="M15 5l-7 7 7 7"/>',
    right: '<path d="M9 5l7 7-7 7"/>',
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4.5 3.5"/>',
    bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
    list: '<path d="M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01"/>',
    olist: '<path d="M10 7h10M10 12h10M10 17h10M4 5.5h1.5V9M4 9h3M4 14.5c0-.8.6-1.3 1.4-1.3s1.4.5 1.4 1.2c0 1-2.8 2-2.8 3.1h2.8"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>',
    archive: '<path d="M4 5h16v4H4zM5.5 9v10h13V9M10 13h4"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    trash: '<path d="M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9.5 7V4.5h5V7"/>',
    send: '<path d="M4 12l16-7-6 16-2.5-6.5z"/><path d="M11.5 14.5L20 5"/>',
    reply: '<path d="M10 8L5 12.5l5 4.5"/><path d="M5.5 12.5H14a5 5 0 0 1 5 5v1"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0"/>',
    filter: '<path d="M4 6h16l-6 7v5l-4 2v-7z"/>',
    tag: '<path d="M3.5 12.5V4.5h8l9 9-8 8z"/><circle cx="8" cy="9" r="1.4"/>',
    ops: '<path d="M4 9h16v10H4z"/><path d="M4 9l2.5-4h13L17 9"/>',
    cap: '<path d="M2.5 9.5L12 5l9.5 4.5L12 14z"/><path d="M6.5 11.5V16c1.5 1.5 3.5 2.3 5.5 2.3s4-.8 5.5-2.3v-4.5M21.5 9.5v5"/>',
    news: '<path d="M4 10v4h3l8 4V6l-8 4z"/><path d="M18 9.5a3.5 3.5 0 0 1 0 5"/>',
    calendar: '<path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5"/>',
    gavel: '<path d="M13 5l6 6M10.5 7.5l6 6M14.5 3.5l6 6-2.5 2.5-6-6zM4 20l7.5-7.5"/>',
  };
  const ic = (n, cls = 'nv-ic') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;
  const lista = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);
  const STAFF_OPC = [
    { id: 'staff:proyeccionista', label: 'Proyección' }, { id: 'staff:staff_inventario', label: 'Inventario' },
    { id: 'staff:staff_mantenimiento', label: 'Mantenimiento' }, { id: 'staff:staff_operaciones', label: 'Operaciones' },
  ];
  const fotoSrc = (f) => (typeof f === 'number' ? `/api/novedades/fotos/${f}` : f);
  const reducido = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  const S = {
    user: null, d: null, cargando: false, turno: 0,
    f: { vista: 'feed', categoria: '', sucursal: '', no_leidas: false, pendientes: false, q: '' },
    abiertos: new Set(), hilos: new Map(), porLeer: new Set(), vistos: new Set(), idPedido: null,
  };
  const $ = (s, r = document) => r.querySelector(s);

  // =====================================================================
  // Piezas de la tarjeta
  // =====================================================================
  function chipCategoria(cat, extra = '') {
    const c = CATEGORIAS[cat] || CATEGORIAS.general;
    return `<span class="nv-cat ${extra}" style="--c:${c.color};--cb:${c.bg}">${ic(c.icono)}${h(c.label)}</span>`;
  }
  function publicoPartes(n) {
    const p = new Set(n.publico); const partes = [];
    if (p.has('gerentes')) partes.push('Gerentes');
    if (p.has('supervisores')) partes.push('Supervisores');
    if (p.has('staff')) partes.push('Staff');
    else { const rs = STAFF_OPC.filter((o) => p.has(o.id)).map((o) => o.label); if (rs.length) partes.push(`Staff de ${lista(rs)}`); }
    return partes;
  }
  function complejosTexto(n) {
    if (n.todos_complejos) return 'Todos los complejos';
    const ns = n.complejos.map((c) => c.name);
    return ns.length > 3 ? `${ns.slice(0, 2).join(', ')} y ${ns.length - 2} más` : ns.join(', ');
  }
  function anillo(pct) {
    const r = 9; const c = 2 * Math.PI * r; const v = Math.max(0, Math.min(1, pct));
    return `<svg class="nv-ring" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="${r}" class="fondo"/><circle cx="12" cy="12" r="${r}" class="valor" stroke-dasharray="${(c * v).toFixed(1)} ${c.toFixed(1)}"/></svg>`;
  }
  function galeria(n, fotos) {
    if (!fotos.length) return '';
    if (fotos.length === 1) return `<button type="button" class="nv-cover" data-foto="${n.id}:0" aria-label="Ver la foto en grande"><img src="${h(fotoSrc(fotos[0]))}" alt="" loading="lazy" decoding="async" /></button>`;
    const vis = fotos.slice(0, fotos.length === 2 ? 2 : 3); const resto = fotos.length - vis.length;
    return `<div class="nv-mosaico n${vis.length}">${vis.map((f, i) => `<button type="button" class="nv-tile" data-foto="${n.id}:${i}" aria-label="Ver foto ${i + 1} de ${fotos.length}"><img src="${h(fotoSrc(f))}" alt="" loading="lazy" decoding="async" />${i === vis.length - 1 && resto > 0 ? `<span class="nv-mas">+${resto}</span>` : ''}</button>`).join('')}</div>`;
  }

  function tarjeta(n, { preview = false } = {}) {
    const fotos = n.fotos || [];
    const largo = (n.cuerpo || '').length > 520 || (n.cuerpo || '').split('\n').length > 9;
    const pub = publicoPartes(n);
    const nueva = !preview && !n.leida;
    const dec = !preview && n.decisiones && n.puede.decidir && S.d && !S.d.puede.global ? n.decisiones : null;
    const decInfo = !preview && n.decisiones && S.d && S.d.puede.global ? n.decisiones : null;
    const pendiente = dec && dec.some((x) => x.visible === null);
    const st = n.stats;
    const menu = !preview && (n.puede.editar || n.puede.borrar) ? `<details class="nv-menu"><summary aria-label="Opciones de la publicación">${ic('more')}</summary><div class="nv-menu-pop" role="menu">${n.puede.editar ? `<button type="button" role="menuitem" data-editar="${n.id}">${ic('edit')}Editar</button>` : ''}${n.puede.borrar ? `<button type="button" role="menuitem" class="peligro" data-borrar="${n.id}">${ic('trash')}Borrar</button>` : ''}</div></details>` : '';
    return `<article class="nv-card${n.fijada ? ' fijada' : ''}${nueva ? ' nueva' : ''}${pendiente ? ' pendiente' : ''}${preview ? ' preview' : ''}" data-id="${n.id}" id="nv${n.id}" aria-labelledby="nvT${n.id}">
      ${n.fijada ? `<span class="nv-fijada">${ic('tack')}Fijada</span>` : ''}
      ${galeria(n, fotos)}
      <div class="nv-card-in">
        <header class="nv-card-head">
          ${avatar(n.autor.nombre, n.autor.iniciales)}
          <div class="nv-quien"><b>${h(n.autor.nombre)}</b><span>${h(n.autor.rol)}${n.autor.rol ? ' · ' : ''}<time datetime="${h(n.created_at || '')}" title="${h(cuandoLargo(n.created_at))}">${h(preview ? 'Vista previa' : cuando(n.created_at))}</time>${n.updated_at ? ' · editada' : ''}</span></div>
          <div class="nv-card-tags">${nueva ? '<span class="nv-nueva">Nueva</span>' : ''}${chipCategoria(n.categoria)}${menu}</div>
        </header>
        <h2 class="nv-titulo" id="nvT${n.id}">${h(n.titulo || 'Sin título')}</h2>
        ${n.cuerpo ? `<div class="nv-body${largo ? ' corto' : ''}">${formato(n.cuerpo)}</div>${largo ? `<button type="button" class="nv-leermas" data-mas="${n.id}" aria-expanded="false">Leer más</button>` : ''}` : ''}
        <div class="nv-aud">
          ${pub.length ? `<span class="nv-chip">${ic('users')}${h(pub.join(' · '))}</span>` : ''}
          <span class="nv-chip">${ic('pin')}${h(complejosTexto(n) || 'Sin complejo')}</span>
          ${n.vence ? `<span class="nv-chip${n.archivada ? ' gris' : ''}">${ic('calendar')}${n.archivada ? 'Venció' : 'Hasta'} el ${h(n.vence.split('-').reverse().slice(0, 2).join('/'))}</span>` : ''}
          ${n.staff_decide ? `<span class="nv-chip violeta">${ic('gavel')}Staff: a decisión del gerente</span>` : ''}
        </div>
        ${dec ? `<div class="nv-decs" role="group" aria-label="¿La ve el staff?">${dec.map((x) => `<div class="nv-dec${x.visible === null ? ' pend' : ''}"><span>¿La ve el staff de <b>${h(x.name)}</b>?</span><div class="nv-sino"><button type="button" data-dec="${n.id}:${x.sucursal_id}:1" aria-pressed="${x.visible === true}">Sí</button><button type="button" data-dec="${n.id}:${x.sucursal_id}:0" aria-pressed="${x.visible === false}">No</button></div>${x.visible === null ? '<span class="nv-pend">Pendiente</span>' : ''}</div>`).join('')}</div>` : ''}
        ${decInfo ? `<p class="nv-decinfo">${ic('gavel')}<span>${decInfo.map((x) => `${h(x.name)}: <b>${x.visible === null ? 'falta decidir' : x.visible ? 'la ve el staff' : 'no la ve el staff'}</b>`).join(' · ')}</span></p>` : ''}
        <footer class="nv-foot">
          <button type="button" class="nv-ent" data-ent="${n.id}" aria-pressed="${!!n.entendida}" ${preview ? 'disabled' : ''}><span class="nv-ent-ic" aria-hidden="true">👍</span><span>Entendido</span></button>
          ${n.comentarios !== null && n.comentarios !== undefined ? `<button type="button" class="nv-combtn" data-com="${n.id}" aria-expanded="${S.abiertos.has(n.id)}" aria-controls="nvHilo${n.id}" ${preview ? 'disabled' : ''}>${ic('chat')}<span>${n.comentarios ? `${n.comentarios} ${n.comentarios === 1 ? 'comentario' : 'comentarios'}` : (n.puede.comentar ? 'Comentar' : 'Sin comentarios')}</span></button>` : ''}
          <span class="nv-sp"></span>
          ${st ? `<button type="button" class="nv-leidos" data-lect="${n.id}" title="Ver quién la leyó">${anillo(st.alcance ? st.leidos / st.alcance : 0)}<span>Leído por <b>${st.leidos}</b> de ${st.alcance}</span></button>` : ''}
        </footer>
        <section class="nv-hilo" id="nvHilo${n.id}" ${S.abiertos.has(n.id) && !preview ? '' : 'hidden'}>${S.abiertos.has(n.id) && !preview ? hiloHtml(n.id) : ''}</section>
      </div>
    </article>`;
  }

  // =====================================================================
  // Comentarios
  // =====================================================================
  function hiloHtml(id) {
    const item = S.hilos.get(id);
    if (!item) return '<div class="nv-hilo-cargando"><span class="nv-skel" style="height:54px"></span><span class="nv-skel" style="height:54px;width:80%"></span></div>';
    const cs = item.hilo || [];
    const raices = cs.filter((c) => !c.parent_id);
    const hijos = (pid) => cs.filter((c) => c.parent_id === pid);
    const com = (c) => `<div class="nv-com${c.borrado ? ' borrado' : ''}" id="c${c.id}" data-cid="${c.id}">
      ${avatar(c.autor.nombre, c.autor.iniciales, 'chico')}
      <div class="nv-com-in"><div class="nv-com-b"><header><b>${h(c.autor.nombre)}</b><span>${h(c.autor.rol)}</span><time title="${h(cuandoLargo(c.created_at))}">${h(cuando(c.created_at))}${c.editado ? ' · editado' : ''}</time></header>
        ${c.borrado ? '<p class="nv-com-x">Comentario eliminado</p>' : `<div class="nv-com-t">${formato(c.texto)}</div>`}</div>
        ${c.borrado ? '' : `<div class="nv-com-acc">${item.puede.comentar ? `<button type="button" data-resp="${c.parent_id || c.id}" data-a="${h(c.autor.nombre.split(' ')[0])}">${ic('reply')}Responder</button>` : ''}${c.puede.editar ? `<button type="button" data-cedit="${c.id}">Editar</button>` : ''}${c.puede.borrar ? `<button type="button" data-cdel="${c.id}">Borrar</button>` : ''}</div>`}
      </div></div>`;
    return `${raices.length ? `<div class="nv-coms">${raices.map((c) => `<div class="nv-com-grupo">${com(c)}${hijos(c.id).length ? `<div class="nv-resps">${hijos(c.id).map(com).join('')}</div>` : ''}</div>`).join('')}</div>` : `<p class="nv-hilo-vacio">${item.puede.comentar ? 'Todavía no hay comentarios. ¿Querés empezar?' : 'Todavía no hay comentarios.'}</p>`}
      ${item.puede.comentar ? composer(id, null) : ''}`;
  }
  function composer(id, parent, aQuien) {
    return `<form class="nv-compose${parent ? ' resp' : ''}" data-novedad="${id}" ${parent ? `data-parent="${parent}"` : ''}>
      ${avatar(S.d.yo.nombre, S.d.yo.iniciales, 'chico')}
      <label class="nv-compose-box"><span class="visually-hidden">${parent ? `Respuesta a ${h(aQuien || 'comentario')}` : 'Escribí un comentario'}</span><textarea rows="1" maxlength="2000" placeholder="${parent ? `Respondele a ${h(aQuien || '')}…` : 'Escribí un comentario…'}"></textarea></label>
      <button type="submit" class="nv-send" aria-label="Enviar">${ic('send')}</button>
    </form>`;
  }
  async function cargarHilo(id) {
    try { const r = await api(`/api/novedades/${id}`); S.hilos.set(id, r.item); } catch (e) { showToast(e.message, 'error'); S.abiertos.delete(id); }
    const sec = document.getElementById(`nvHilo${id}`);
    if (sec && S.abiertos.has(id)) { sec.innerHTML = hiloHtml(id); autoAlto(sec); }
  }
  function autoAlto(root) {
    root.querySelectorAll('.nv-compose textarea').forEach((t) => {
      const ajustar = () => { t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 180)}px`; };
      t.addEventListener('input', ajustar);
      t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); t.form.requestSubmit(); } });
    });
  }
  async function enviarComentario(form) {
    const t = form.querySelector('textarea'); const texto = t.value.trim();
    if (!texto) { t.focus(); return; }
    const id = Number(form.dataset.novedad); const btn = form.querySelector('.nv-send');
    btn.disabled = true;
    try {
      await api(`/api/novedades/${id}/comentarios`, { method: 'POST', body: JSON.stringify({ texto, parent_id: form.dataset.parent ? Number(form.dataset.parent) : null }) });
      await cargarHilo(id);
      const item = S.d.items.find((x) => x.id === id); if (item) { item.comentarios = (S.hilos.get(id).hilo || []).filter((c) => !c.borrado).length; actualizarTarjeta(id); }
    } catch (e) { showToast(e.message, 'error'); btn.disabled = false; }
  }

  // =====================================================================
  // Lectores
  // =====================================================================
  async function lectores(id) {
    const n = S.d.items.find((x) => x.id === id);
    const pn = panel(`Quién leyó «${n ? n.titulo : ''}»`, '<div class="nv-skel" style="height:60px"></div><div class="nv-skel" style="height:60px"></div>');
    try {
      const r = await api(`/api/novedades/${id}/lectores`);
      const leyeron = r.personas.filter((p) => p.leido_en); const faltan = r.personas.filter((p) => !p.leido_en);
      const persona = (p) => `<li>${avatar(p.nombre, p.iniciales, 'chico')}<div><b>${h(p.nombre)}</b><span>${h(p.rol)}${p.leido_en ? ` · ${h(cuando(p.leido_en))}` : ''}</span></div>${p.entendido_en ? '<span class="nv-ok" title="Tocó Entendido">👍</span>' : ''}</li>`;
      pn.cuerpo(`<div class="nv-lect-res">${anillo(r.alcance ? r.leidos / r.alcance : 0)}<div><b>${r.leidos} de ${r.alcance}</b><span>la leyeron · ${r.entendidos} tocaron «Entendido»</span></div></div>
        <div class="py-switch nv-lect-tabs" role="group" aria-label="Lectores"><button type="button" data-lt="si" aria-pressed="true">Leyeron <span class="n">${leyeron.length}</span></button><button type="button" data-lt="no" aria-pressed="false">Falta leer <span class="n">${faltan.length}</span></button></div>
        <ul class="nv-lect" data-l="si">${leyeron.map(persona).join('') || '<li class="vacio">Todavía nadie.</li>'}</ul><ul class="nv-lect" data-l="no" hidden>${faltan.map(persona).join('') || '<li class="vacio">Ya la leyeron todos. 🎉</li>'}</ul>`);
      pn.el.querySelectorAll('[data-lt]').forEach((b) => b.addEventListener('click', () => {
        pn.el.querySelectorAll('[data-lt]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        pn.el.querySelectorAll('[data-l]').forEach((u) => { u.hidden = u.dataset.l !== b.dataset.lt; });
      }));
    } catch (e) { pn.cuerpo(`<p class="nv-err">${h(e.message)}</p>`); }
  }

  // Panel lateral simple (lectores). En el celular ocupa la pantalla.
  function panel(titulo, cuerpo, { ancho = false, clase = '' } = {}) {
    const previo = document.activeElement;
    const fondo = document.createElement('div');
    fondo.className = `nv-drawer-fondo ${clase}`;
    fondo.innerHTML = `<div class="nv-drawer${ancho ? ' ancho' : ''}" role="dialog" aria-modal="true" aria-label="${h(titulo)}"><header><h2>${h(titulo)}</h2><button type="button" class="nv-x" data-cerrar aria-label="Cerrar">${ic('x')}</button></header><div class="nv-drawer-body">${cuerpo}</div></div>`;
    const cerrar = () => { fondo.classList.add('sale'); document.removeEventListener('keydown', onKey, true); setTimeout(() => fondo.remove(), reducido() ? 0 : 200); if (previo && previo.focus) previo.focus(); };
    function onKey(e) { if (e.key === 'Escape' && document.querySelector('.nv-drawer-fondo:last-of-type') === fondo && !document.querySelector('.nv-lb')) { e.preventDefault(); e.stopPropagation(); cerrar(); } }
    fondo.addEventListener('mousedown', (e) => { if (e.target === fondo) cerrar(); });
    fondo.addEventListener('click', (e) => { if (e.target.closest('[data-cerrar]')) cerrar(); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(fondo);
    setTimeout(() => { const f = fondo.querySelector('[autofocus]') || fondo.querySelector('.nv-x'); if (f) f.focus(); }, 40);
    return { el: fondo, cerrar, cuerpo: (html) => { fondo.querySelector('.nv-drawer-body').innerHTML = html; } };
  }

  // =====================================================================
  // Galería (vista ampliada)
  // =====================================================================
  function abrirGaleria(fotos, idx) {
    if (!fotos.length) return;
    const previo = document.activeElement;
    let i = idx;
    const lb = document.createElement('div');
    lb.className = 'nv-lb';
    lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-modal', 'true'); lb.setAttribute('aria-label', 'Fotos');
    lb.innerHTML = `<button type="button" class="nv-lb-x" aria-label="Cerrar">${ic('x')}</button>
      ${fotos.length > 1 ? `<button type="button" class="nv-lb-nav ant" aria-label="Foto anterior">${ic('left')}</button><button type="button" class="nv-lb-nav sig" aria-label="Foto siguiente">${ic('right')}</button>` : ''}
      <figure><img alt="" /><figcaption aria-live="polite"></figcaption></figure>
      ${fotos.length > 1 ? `<div class="nv-lb-tiras">${fotos.map((f, k) => `<button type="button" data-k="${k}" aria-label="Foto ${k + 1}"><img src="${h(fotoSrc(f))}" alt="" /></button>`).join('')}</div>` : ''}`;
    const img = lb.querySelector('figure img'); const cap = lb.querySelector('figcaption');
    const ir = (k) => {
      i = (k + fotos.length) % fotos.length;
      img.classList.remove('entra'); void img.offsetWidth; img.classList.add('entra');
      img.src = fotoSrc(fotos[i]); cap.textContent = fotos.length > 1 ? `${i + 1} de ${fotos.length}` : '';
      lb.querySelectorAll('[data-k]').forEach((b) => b.setAttribute('aria-current', String(Number(b.dataset.k) === i)));
    };
    const cerrar = () => { document.removeEventListener('keydown', onKey, true); lb.remove(); if (previo && previo.focus) previo.focus(); };
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); } else if (e.key === 'ArrowRight') ir(i + 1); else if (e.key === 'ArrowLeft') ir(i - 1);
    }
    lb.addEventListener('click', (e) => {
      if (e.target.closest('.nv-lb-x') || e.target === lb) cerrar();
      else if (e.target.closest('.ant')) ir(i - 1); else if (e.target.closest('.sig')) ir(i + 1);
      else { const t = e.target.closest('[data-k]'); if (t) ir(Number(t.dataset.k)); }
    });
    let x0 = null;
    lb.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    lb.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) ir(i + (dx < 0 ? 1 : -1)); x0 = null; });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(lb);
    ir(i);
    lb.querySelector('.nv-lb-x').focus();
  }

  // =====================================================================
  // Editor (panel lateral con vista previa en vivo)
  // =====================================================================
  function editor(item) {
    const d = S.d; const yo = d.yo; const global = d.puede.global;
    const ed = {
      titulo: item ? item.titulo : '', cuerpo: item ? item.cuerpo : '', categoria: item ? item.categoria : 'general', fijada: item ? item.fijada : false, vence: item && item.vence ? item.vence : '',
      todos: item ? item.todos_complejos : global, sucs: new Set(item ? item.complejos.map((c) => c.id) : (d.complejos.length === 1 ? [d.complejos[0].id] : [])),
      publico: new Set(item ? item.publico : ['supervisores']), staffDecide: item ? item.staff_decide : false,
      fotos: item ? item.fotos.map((id) => ({ id, src: fotoSrc(id) })) : [],
    };
    const staffRoles = () => STAFF_OPC.filter((o) => ed.publico.has(o.id));
    const hayStaff = () => ed.publico.has('staff') || staffRoles().length > 0;
    const pn = panel(item ? 'Editar novedad' : 'Nueva novedad', `
      <div class="nv-ed">
        <div class="nv-ed-tabs py-switch" role="group" aria-label="Editor"><button type="button" data-et="form" aria-pressed="true">Escribir</button><button type="button" data-et="prev" aria-pressed="false">Vista previa</button></div>
        <form class="nv-ed-form" novalidate>
          <div class="field"><label for="edTit">Título</label><input id="edTit" maxlength="140" autocomplete="off" placeholder="Ej.: Nuevo combo de invierno en todas las salas" value="${h(ed.titulo)}" autofocus /></div>
          <div class="field"><label for="edCuerpo">Texto</label>
            <div class="nv-tool" role="toolbar" aria-label="Formato"><button type="button" data-fmt="bold" title="Negrita (Ctrl+B)" aria-label="Negrita">${ic('bold')}</button><button type="button" data-fmt="ul" title="Lista" aria-label="Lista con viñetas">${ic('list')}</button><button type="button" data-fmt="ol" title="Lista numerada" aria-label="Lista numerada">${ic('olist')}</button><button type="button" data-fmt="link" title="Link" aria-label="Agregar link">${ic('link')}</button><span class="nv-tool-ayuda">**negrita** · - lista · [texto](https://…)</span></div>
            <textarea id="edCuerpo" rows="8" maxlength="8000" placeholder="Contá la novedad. Podés usar negrita, listas y links.">${h(ed.cuerpo)}</textarea></div>
          <div class="field"><span class="label">Fotos <small>(hasta 8; se comprimen antes de subir)</small></span>
            <div class="nv-ed-fotos" id="edFotos"></div>
            <label class="nv-drop" id="edDrop">${ic('image')}<span><b>Agregar fotos</b> o arrastralas acá</span><input type="file" id="edFile" accept="image/jpeg,image/png,image/webp" multiple /></label></div>
          <fieldset class="field nv-fs"><legend>Categoría</legend><div class="nv-cats" role="radiogroup">${Object.entries(CATEGORIAS).map(([k, c]) => `<label class="nv-catopt" style="--c:${c.color};--cb:${c.bg}"><input type="radio" name="edCat" value="${k}" ${ed.categoria === k ? 'checked' : ''} /><span>${ic(c.icono)}${h(c.label)}</span></label>`).join('')}</div></fieldset>
          <fieldset class="field nv-fs"><legend>Complejos</legend>
            ${global ? `<label class="nv-switch"><input type="checkbox" id="edTodos" ${ed.todos ? 'checked' : ''} /><span class="nv-sw" aria-hidden="true"></span>Para todos los complejos</label>` : ''}
            <div class="nv-sucs" id="edSucs" ${global && ed.todos ? 'hidden' : ''}>${d.complejos.map((c) => `<label class="nv-pill"><input type="checkbox" data-suc="${c.id}" ${ed.sucs.has(c.id) ? 'checked' : ''} /><span>${h(c.name)}</span></label>`).join('')}</div>
            ${!global ? '<span class="hint">Podés publicar solo para tus complejos.</span>' : ''}
          </fieldset>
          <fieldset class="field nv-fs"><legend>¿Quién la ve?</legend>
            <div class="nv-pubs">${[['gerentes', 'Gerentes'], ['supervisores', 'Supervisores'], ['staff', 'Staff']].map(([k, l]) => `<label class="nv-pill grande"><input type="checkbox" data-pub="${k}" ${k === 'staff' ? (hayStaff() ? 'checked' : '') : (ed.publico.has(k) ? 'checked' : '')} /><span>${l}</span></label>`).join('')}</div>
            <div class="nv-staffopc" id="edStaff" ${hayStaff() ? '' : 'hidden'}>
              <div class="nv-radio"><label><input type="radio" name="edStaffAlc" value="todo" ${ed.publico.has('staff') || !staffRoles().length ? 'checked' : ''} />Todo el staff</label><label><input type="radio" name="edStaffAlc" value="roles" ${!ed.publico.has('staff') && staffRoles().length ? 'checked' : ''} />Solo algunos roles</label></div>
              <div class="nv-sucs" id="edRoles" ${!ed.publico.has('staff') && staffRoles().length ? '' : 'hidden'}>${STAFF_OPC.map((o) => `<label class="nv-pill"><input type="checkbox" data-rol="${o.id}" ${ed.publico.has(o.id) ? 'checked' : ''} /><span>${o.label}</span></label>`).join('')}</div>
              ${global ? `<div class="nv-radio"><label><input type="radio" name="edDec" value="0" ${ed.staffDecide ? '' : 'checked'} />La ve el staff directamente</label><label><input type="radio" name="edDec" value="1" ${ed.staffDecide ? 'checked' : ''} />A decisión del gerente de cada complejo</label></div><p class="hint" id="edDecAyuda" ${ed.staffDecide ? '' : 'hidden'}>Cada gerente decide en su complejo «¿La ve el staff?». Hasta que decida, el staff de ese complejo no la ve.</p>` : ''}
            </div>
          </fieldset>
          <div class="nv-ed-fila">
            <label class="nv-switch"><input type="checkbox" id="edFija" ${ed.fijada ? 'checked' : ''} /><span class="nv-sw" aria-hidden="true"></span>${ic('tack')}Fijar arriba</label>
            <div class="field nv-ed-vence"><label for="edVence">Vence (opcional)</label><input type="date" id="edVence" value="${h(ed.vence)}" min="${h(d.hoy)}" /><span class="hint">Después pasa a Archivo.</span></div>
          </div>
          <p class="nv-err" role="alert" id="edErr"></p>
        </form>
        <div class="nv-ed-prev" aria-label="Vista previa"><p class="nv-ed-prev-t">${ic('eye')}Así se va a ver</p><div id="edPrev"></div></div>
      </div>
      <div class="nv-ed-acc"><button type="button" class="btn secondary" data-cerrar>Cancelar</button><button type="button" class="btn nv-cta" id="edOk">${ic('send')}${item ? 'Guardar cambios' : 'Publicar'}</button></div>`, { ancho: true, clase: 'editor' });
    const el = pn.el;
    const q = (s) => el.querySelector(s);
    const leer = () => {
      ed.titulo = q('#edTit').value; ed.cuerpo = q('#edCuerpo').value; ed.categoria = (el.querySelector('[name="edCat"]:checked') || {}).value || 'general';
      ed.fijada = q('#edFija').checked; ed.vence = q('#edVence').value;
      if (global) ed.todos = q('#edTodos').checked;
      ed.sucs = new Set([...el.querySelectorAll('[data-suc]:checked')].map((x) => Number(x.dataset.suc)));
      const pub = new Set();
      for (const k of ['gerentes', 'supervisores']) if (q(`[data-pub="${k}"]`).checked) pub.add(k);
      if (q('[data-pub="staff"]').checked) {
        if ((el.querySelector('[name="edStaffAlc"]:checked') || {}).value === 'roles') el.querySelectorAll('[data-rol]:checked').forEach((x) => pub.add(x.dataset.rol));
        else pub.add('staff');
      }
      ed.publico = pub;
      ed.staffDecide = global && (el.querySelector('[name="edDec"]:checked') || {}).value === '1';
    };
    const previa = () => {
      leer();
      const comps = ed.todos ? d.complejos : d.complejos.filter((c) => ed.sucs.has(c.id));
      const n = { id: 0, titulo: ed.titulo.trim() || 'Título de la novedad', cuerpo: ed.cuerpo, categoria: ed.categoria, fijada: ed.fijada, vence: ed.vence || null, archivada: false, created_at: new Date().toISOString(), autor: item ? item.autor : { nombre: yo.nombre, iniciales: yo.iniciales, rol: ROLE_LABEL[yo.rol] || '' }, complejos: comps, todos_complejos: ed.todos, publico: [...ed.publico], staff_decide: ed.staffDecide && hayStaffEn(ed.publico), fotos: ed.fotos.map((f) => f.src), comentarios: null, leida: true, entendida: false, puede: {} };
      q('#edPrev').innerHTML = tarjeta(n, { preview: true });
    };
    const hayStaffEn = (p) => [...p].some((x) => x.startsWith('staff'));
    const pintarFotos = () => {
      q('#edFotos').innerHTML = ed.fotos.map((f, i) => `<div class="nv-ed-foto"><img src="${h(f.src)}" alt="Foto ${i + 1}" /><button type="button" data-qf="${i}" aria-label="Quitar foto ${i + 1}">${ic('x')}</button></div>`).join('');
      q('#edDrop').hidden = ed.fotos.length >= 8;
    };
    const sumarFotos = async (files) => {
      const lista = [...files].filter((f) => /^image\//.test(f.type)).slice(0, 8 - ed.fotos.length);
      if (!lista.length) return;
      q('#edDrop').classList.add('cargando');
      for (const f of lista) {
        try { const src = await compressImage(f, 1600, 0.82); ed.fotos.push({ id: null, src }); } catch (e) { showToast(e.message || 'No se pudo leer la foto', 'error'); }
      }
      q('#edDrop').classList.remove('cargando');
      pintarFotos(); previa();
    };
    const marcar = (antes, despues = antes, porDefecto = '') => {
      const t = q('#edCuerpo'); const a = t.selectionStart; const b = t.selectionEnd;
      const sel = t.value.slice(a, b) || porDefecto;
      t.setRangeText(`${antes}${sel}${despues}`, a, b, 'end');
      if (!t.value.slice(a, b)) { t.selectionStart = a + antes.length; t.selectionEnd = a + antes.length + sel.length; }
      t.focus(); previa();
    };
    const prefijoLineas = (fn) => {
      const t = q('#edCuerpo'); const a = t.value.lastIndexOf('\n', t.selectionStart - 1) + 1; let b = t.value.indexOf('\n', t.selectionEnd); if (b < 0) b = t.value.length;
      const lineas = t.value.slice(a, b).split('\n');
      t.setRangeText(lineas.map(fn).join('\n'), a, b, 'select'); t.focus(); previa();
    };
    el.querySelectorAll('[data-fmt]').forEach((b) => b.addEventListener('click', () => {
      const f = b.dataset.fmt;
      if (f === 'bold') marcar('**', '**', 'texto');
      else if (f === 'ul') prefijoLineas((l) => (/^\s*[-*•]\s/.test(l) ? l : `- ${l}`));
      else if (f === 'ol') prefijoLineas((l, i) => (/^\s*\d+[.)]\s/.test(l) ? l : `${i + 1}. ${l}`));
      else if (f === 'link') { const url = prompt('Dirección del link (https://…)', 'https://'); if (url && /^https?:\/\/\S+$/.test(url.trim())) marcar('[', `](${url.trim()})`, 'texto del link'); else if (url) showToast('El link tiene que empezar con http:// o https://', 'error'); }
    }));
    q('#edCuerpo').addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); marcar('**', '**', 'texto'); } });
    el.querySelector('.nv-ed-form').addEventListener('input', debounce(previa, 120));
    el.querySelector('.nv-ed-form').addEventListener('change', () => {
      leer();
      if (global) q('#edSucs').hidden = q('#edTodos').checked;
      q('#edStaff').hidden = !q('[data-pub="staff"]').checked;
      q('#edRoles').hidden = (el.querySelector('[name="edStaffAlc"]:checked') || {}).value !== 'roles';
      const ay = q('#edDecAyuda'); if (ay) ay.hidden = !ed.staffDecide;
      previa();
    });
    q('#edFile').addEventListener('change', (e) => { sumarFotos(e.target.files); e.target.value = ''; });
    const drop = q('#edDrop');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('sobre'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('sobre'); }));
    drop.addEventListener('drop', (e) => sumarFotos(e.dataTransfer.files));
    q('#edFotos').addEventListener('click', (e) => { const b = e.target.closest('[data-qf]'); if (!b) return; ed.fotos.splice(Number(b.dataset.qf), 1); pintarFotos(); previa(); });
    el.querySelectorAll('[data-et]').forEach((b) => b.addEventListener('click', () => {
      el.querySelectorAll('[data-et]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      q('.nv-ed').dataset.tab = b.dataset.et;
    }));
    q('#edOk').addEventListener('click', async (ev) => {
      leer();
      const err = q('#edErr'); err.textContent = '';
      const falla = !ed.titulo.trim() ? ['Poné un título.', '#edTit'] : !ed.publico.size ? ['Elegí a quién va dirigida.', '[data-pub="supervisores"]'] : (!ed.todos || !global) && !ed.sucs.size ? ['Elegí al menos un complejo.', '#edSucs input'] : null;
      if (falla) { err.textContent = falla[0]; q('.nv-ed').dataset.tab = 'form'; const f = q(falla[1]); if (f) f.focus(); return; }
      const btn = ev.currentTarget; btn.disabled = true; const antes = btn.innerHTML; btn.textContent = item ? 'Guardando…' : 'Publicando…';
      const body = {
        titulo: ed.titulo, cuerpo: ed.cuerpo, categoria: ed.categoria, fijada: ed.fijada, vence: ed.vence || null,
        sucursales: global && ed.todos ? 'todos' : [...ed.sucs], publico: [...ed.publico], staff_decide: ed.staffDecide,
        fotos: ed.fotos.filter((f) => !f.id).map((f) => f.src), fotos_mantener: ed.fotos.filter((f) => f.id).map((f) => f.id),
      };
      try {
        const r = item ? await api(`/api/novedades/${item.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : await api('/api/novedades', { method: 'POST', body: JSON.stringify(body) });
        pn.cerrar();
        showToast(item ? 'Cambios guardados' : `¡Publicada! Les llega a ${r.alcance} ${r.alcance === 1 ? 'persona' : 'personas'}.`, 'success');
        if (!item) { S.f = { ...S.f, vista: 'feed', categoria: '', no_leidas: false, pendientes: false, q: '' }; }
        await cargar({ resaltar: item ? item.id : r.id });
      } catch (e) { err.textContent = e.message; btn.disabled = false; btn.innerHTML = antes; }
    });
    pintarFotos(); previa();
  }

  // =====================================================================
  // Pantalla
  // =====================================================================
  function encabezado() {
    const d = S.d;
    $('#nvHead').innerHTML = `<div class="nv-head-txt"><p class="nv-crumb">Intranet</p><h1>Novedades</h1><p class="nv-sub">${d && d.no_leidas ? `Tenés <b>${d.no_leidas}</b> ${d.no_leidas === 1 ? 'novedad sin leer' : 'novedades sin leer'}.` : 'Estás al día. 👌'}</p></div>
      ${d && d.puede.publicar ? `<button type="button" class="btn nv-cta" id="nvPublicar">${ic('plus')}Publicar</button>` : ''}`;
    const b = $('#nvPublicar'); if (b) b.addEventListener('click', () => editor(null));
    let fab = $('#nvFab');
    if (d && d.puede.publicar && !fab) {
      fab = document.createElement('button'); fab.type = 'button'; fab.id = 'nvFab'; fab.className = 'nv-fab'; fab.innerHTML = `${ic('plus')}<span>Publicar</span>`;
      fab.addEventListener('click', () => editor(null)); document.body.appendChild(fab);
    }
  }
  function filtros() {
    const d = S.d; const f = S.f;
    const cats = d.categorias.filter((c) => d.por_categoria[c.id] || f.categoria === c.id);
    return `<div class="nv-filtros">
      <div class="nv-fila1">
        <div class="py-switch" role="group" aria-label="Qué ver"><button type="button" data-vista="feed" aria-pressed="${f.vista === 'feed'}">${ic('news')}Muro</button><button type="button" data-vista="archivo" aria-pressed="${f.vista === 'archivo'}">${ic('archive')}Archivo</button></div>
        <label class="nv-busca">${ic('search')}<span class="visually-hidden">Buscar</span><input type="search" id="nvQ" placeholder="Buscar en novedades" autocomplete="off" value="${h(f.q)}" /></label>
      </div>
      <div class="nv-fila2" role="group" aria-label="Filtros">
        <button type="button" class="nv-f" data-cat="" aria-pressed="${!f.categoria}">Todas</button>
        ${cats.map((c) => { const k = CATEGORIAS[c.id]; return `<button type="button" class="nv-f cat" data-cat="${c.id}" aria-pressed="${f.categoria === c.id}" style="--c:${k.color};--cb:${k.bg}"><i aria-hidden="true"></i>${h(c.label)} <span>${d.por_categoria[c.id] || 0}</span></button>`; }).join('')}
        <span class="nv-sp"></span>
        ${f.vista === 'feed' ? `<button type="button" class="nv-f tog" id="nvNoLeidas" aria-pressed="${f.no_leidas}">${ic('bell')}No leídas <span>${d.no_leidas}</span></button>` : ''}
        ${d.pendientes_decision || f.pendientes ? `<button type="button" class="nv-f tog dec" id="nvPend" aria-pressed="${f.pendientes}">${ic('gavel')}Para decidir <span>${d.pendientes_decision}</span></button>` : ''}
        ${d.complejos.length > 1 ? `<select id="nvSuc" class="nv-sel" aria-label="Complejo"><option value="">Todos los complejos</option>${d.complejos.map((c) => `<option value="${c.id}" ${String(c.id) === String(f.sucursal) ? 'selected' : ''}>${h(c.name)}</option>`).join('')}</select>` : ''}
      </div>
    </div>`;
  }
  function vacio() {
    const f = S.f; const filtrando = f.categoria || f.sucursal || f.no_leidas || f.pendientes || f.q;
    const ilus = `<svg class="nv-ilus" viewBox="0 0 160 120" aria-hidden="true"><defs><linearGradient id="nvG" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#0066ff"/><stop offset="1" stop-color="#9933ff"/></linearGradient></defs>
      <ellipse cx="80" cy="104" rx="52" ry="7" fill="#dfe6f7"/><rect x="30" y="26" width="100" height="70" rx="12" fill="#fff" stroke="#d6deef" stroke-width="2"/><rect x="42" y="40" width="44" height="8" rx="4" fill="url(#nvG)" opacity=".9"/><rect x="42" y="56" width="76" height="6" rx="3" fill="#e5eaf5"/><rect x="42" y="68" width="62" height="6" rx="3" fill="#e5eaf5"/><circle cx="116" cy="30" r="14" fill="url(#nvG)"/><path d="M110 30.5l4 4 8-8" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    const [t, p] = f.vista === 'archivo' ? ['El archivo está vacío', 'Acá quedan las novedades que ya vencieron.']
      : f.no_leidas && !f.categoria && !f.q ? ['¡Estás al día!', 'Leíste todas las novedades. Cuando haya algo nuevo, te avisamos.']
        : filtrando ? ['Nada por acá', 'Probá con otro filtro o con otra búsqueda.']
          : ['Todavía no hay novedades', S.d.puede.publicar ? 'Contale algo al equipo: una promo, un cambio en la operación, una capacitación.' : 'Cuando Dirección o Gerencia publiquen algo, lo vas a ver acá.'];
    return `<div class="nv-vacio">${ilus}<h2>${t}</h2><p>${p}</p>${!filtrando && f.vista === 'feed' && S.d.puede.publicar ? `<button type="button" class="btn nv-cta" data-accion="publicar">${ic('plus')}Publicar la primera</button>` : ''}${filtrando ? '<button type="button" class="btn secondary" data-accion="limpiar">Ver todas</button>' : ''}</div>`;
  }
  function esqueleto() {
    return Array.from({ length: 3 }, (_, i) => `<div class="nv-card nv-card-skel" aria-hidden="true">${i === 0 ? '<span class="nv-skel" style="height:220px;border-radius:0"></span>' : ''}<div class="nv-card-in"><div style="display:flex;gap:12px;align-items:center"><span class="nv-skel" style="width:44px;height:44px;border-radius:50%"></span><span class="nv-skel" style="height:14px;width:40%"></span></div><span class="nv-skel" style="height:22px;width:70%;margin-top:16px"></span><span class="nv-skel" style="height:12px;margin-top:12px"></span><span class="nv-skel" style="height:12px;width:85%;margin-top:8px"></span></div></div>`).join('') + '<p class="visually-hidden">Cargando novedades…</p>';
  }
  function rail() {
    const d = S.d; if (!d) return;
    const fij = d.items.filter((n) => n.fijada).slice(0, 4);
    $('#nvRail').innerHTML = `<section class="nv-rcard nv-hola">${avatar(d.yo.nombre, d.yo.iniciales, 'grande')}<div><b>Hola, ${h(d.yo.nombre.split(' ')[0])}</b><span>${d.no_leidas ? `${d.no_leidas} ${d.no_leidas === 1 ? 'novedad nueva' : 'novedades nuevas'}` : 'Estás al día'}${d.pendientes_decision ? ` · ${d.pendientes_decision} para decidir` : ''}</span></div></section>
      ${fij.length ? `<section class="nv-rcard"><h3>${ic('tack')}Fijadas</h3><ul class="nv-rlist">${fij.map((n) => `<li><a href="#nv${n.id}" data-ir="${n.id}">${chipCategoria(n.categoria, 'mini')}<b>${h(n.titulo)}</b></a></li>`).join('')}</ul></section>` : ''}
      <section class="nv-rcard"><h3>${ic('filter')}Categorías</h3><ul class="nv-rcats">${d.categorias.map((c) => { const k = CATEGORIAS[c.id]; return `<li><button type="button" data-cat="${c.id}" aria-pressed="${S.f.categoria === c.id}" style="--c:${k.color};--cb:${k.bg}"><i aria-hidden="true"></i>${h(c.label)}<span>${d.por_categoria[c.id] || 0}</span></button></li>`; }).join('')}</ul></section>`;
  }

  function pintar() {
    const d = S.d; const main = $('#nvMain');
    encabezado();
    main.innerHTML = `${filtros()}<div class="nv-feed" id="nvFeed">${d.items.length ? d.items.map((n) => tarjeta(n)).join('') : vacio()}</div>${d.total > d.items.length ? `<p class="nv-mas-items">Se muestran las ${d.items.length} más recientes. Usá la búsqueda o los filtros para encontrar otras.</p>` : ''}`;
    rail();
    observar();
    autoAlto(main);
  }
  function actualizarTarjeta(id) {
    const n = S.d.items.find((x) => x.id === id); const viejo = document.getElementById(`nv${id}`);
    if (!n || !viejo) return;
    const tmp = document.createElement('div'); tmp.innerHTML = tarjeta(n); const nuevo = tmp.firstElementChild;
    nuevo.classList.add('sin-anim');
    viejo.replaceWith(nuevo); autoAlto(nuevo);
    if (io && !n.leida) io.observe(nuevo);
  }

  async function cargar({ resaltar = null, silencioso = false } = {}) {
    const f = S.f; const mio = ++S.turno;
    const qs = new URLSearchParams({ vista: f.vista });
    if (f.categoria) qs.set('categoria', f.categoria); if (f.sucursal) qs.set('sucursal_id', f.sucursal);
    if (f.no_leidas) qs.set('no_leidas', '1'); if (f.pendientes) qs.set('pendientes', '1'); if (f.q) qs.set('q', f.q);
    if (!silencioso && S.d) { const feed = $('#nvFeed'); if (feed) feed.classList.add('cargando'); }
    let d;
    try { d = await api(`/api/novedades?${qs}`); } catch (e) {
      $('#nvMain').innerHTML = `<div class="nv-vacio"><h2>No se pudieron cargar las novedades</h2><p>${h(e.message)}</p><button type="button" class="btn secondary" data-accion="reintentar">Reintentar</button></div>`;
      return;
    }
    if (mio !== S.turno) return;
    S.d = d;
    pintar();
    if (typeof refreshNovBadge === 'function') refreshNovBadge();
    if (resaltar) irA(resaltar, false);
  }
  function irA(id, abrirComentarios) {
    const el = document.getElementById(`nv${id}`);
    if (!el) return false;
    el.scrollIntoView({ behavior: reducido() ? 'auto' : 'smooth', block: 'start' });
    el.classList.remove('resaltada'); void el.offsetWidth; el.classList.add('resaltada');
    if (abrirComentarios && !S.abiertos.has(id)) alternarHilo(id);
    return true;
  }
  function alternarHilo(id) {
    const sec = document.getElementById(`nvHilo${id}`); const btn = document.querySelector(`[data-com="${id}"]`);
    if (!sec) return;
    if (S.abiertos.has(id)) { S.abiertos.delete(id); sec.hidden = true; if (btn) btn.setAttribute('aria-expanded', 'false'); return; }
    S.abiertos.add(id); sec.hidden = false; if (btn) btn.setAttribute('aria-expanded', 'true');
    sec.innerHTML = hiloHtml(id); autoAlto(sec);
    cargarHilo(id);
  }

  // ---------- leída al verla un momento en pantalla ----------
  let io = null; let tLeer = null;
  function observar() {
    if (io) io.disconnect();
    if (!('IntersectionObserver' in window)) return;
    const timers = new Map();
    io = new IntersectionObserver((entradas) => {
      for (const e of entradas) {
        const id = Number(e.target.dataset.id);
        // Mitad de la tarjeta a la vista, o (si es muy alta) media pantalla ocupada por ella.
        const alto = e.rootBounds ? e.rootBounds.height : window.innerHeight;
        if (e.isIntersecting && (e.intersectionRatio >= 0.5 || e.intersectionRect.height >= alto * 0.5)) {
          if (!timers.has(id)) timers.set(id, setTimeout(() => { timers.delete(id); marcarLeida(id); io.unobserve(e.target); }, 1200));
        } else if (timers.has(id)) { clearTimeout(timers.get(id)); timers.delete(id); }
      }
    }, { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.75, 1] });
    document.querySelectorAll('.nv-card.nueva:not(.preview)').forEach((c) => io.observe(c));
  }
  function marcarLeida(id) {
    const n = S.d && S.d.items.find((x) => x.id === id);
    if (!n || n.leida || S.vistos.has(id)) return;
    S.vistos.add(id); S.porLeer.add(id);
    clearTimeout(tLeer);
    tLeer = setTimeout(async () => {
      const ids = [...S.porLeer]; S.porLeer.clear();
      try {
        await api('/api/novedades/leidas', { method: 'POST', body: JSON.stringify({ ids }) });
        for (const i of ids) {
          const x = S.d.items.find((y) => y.id === i); if (x) x.leida = true;
          const c = document.getElementById(`nv${i}`); if (c) { c.classList.add('recien-leida'); c.classList.remove('nueva'); const b = c.querySelector('.nv-nueva'); if (b) b.remove(); }
        }
        S.d.no_leidas = Math.max(0, S.d.no_leidas - ids.length);
        encabezado(); rail();
        const nl = $('#nvNoLeidas span'); if (nl) nl.textContent = S.d.no_leidas;
        if (typeof refreshNovBadge === 'function') refreshNovBadge();
      } catch { ids.forEach((i) => S.vistos.delete(i)); }
    }, 400);
  }

  // ---------- eventos (delegados) ----------
  function conectar() {
    const root = $('#nvRoot');
    root.addEventListener('click', async (e) => {
      const t = e.target;
      const b = (sel) => t.closest(sel);
      let x;
      if ((x = b('[data-vista]'))) { S.f.vista = x.dataset.vista; S.f.no_leidas = false; S.f.pendientes = false; cargar(); return; }
      if ((x = b('[data-cat]'))) { S.f.categoria = S.f.categoria === x.dataset.cat ? '' : x.dataset.cat; cargar(); return; }
      if (b('#nvNoLeidas')) { S.f.no_leidas = !S.f.no_leidas; cargar(); return; }
      if (b('#nvPend')) { S.f.pendientes = !S.f.pendientes; cargar(); return; }
      if ((x = b('[data-accion]'))) {
        if (x.dataset.accion === 'publicar') editor(null);
        else if (x.dataset.accion === 'limpiar') { S.f = { ...S.f, categoria: '', sucursal: '', no_leidas: false, pendientes: false, q: '' }; cargar(); }
        else if (x.dataset.accion === 'reintentar') cargar();
        return;
      }
      if ((x = b('[data-ir]'))) { e.preventDefault(); irA(Number(x.dataset.ir), false); return; }
      if ((x = b('[data-foto]'))) {
        const [id, k] = x.dataset.foto.split(':').map(Number);
        const n = S.d.items.find((y) => y.id === id); if (n) abrirGaleria(n.fotos, k);
        return;
      }
      if ((x = b('[data-mas]'))) {
        const body = x.previousElementSibling; const abierto = x.getAttribute('aria-expanded') === 'true';
        body.classList.toggle('corto', abierto); x.setAttribute('aria-expanded', String(!abierto)); x.textContent = abierto ? 'Leer más' : 'Leer menos';
        marcarLeida(Number(x.dataset.mas));
        return;
      }
      if ((x = b('[data-ent]'))) {
        const id = Number(x.dataset.ent); const n = S.d.items.find((y) => y.id === id); if (!n) return;
        const si = x.getAttribute('aria-pressed') !== 'true';
        x.setAttribute('aria-pressed', String(si)); x.classList.remove('pop'); void x.offsetWidth; if (si) x.classList.add('pop');
        try {
          await api(`/api/novedades/${id}/entendido`, { method: 'POST', body: JSON.stringify({ si }) });
          n.entendida = si; if (!n.leida) { n.leida = true; S.d.no_leidas = Math.max(0, S.d.no_leidas - 1); }
          if (n.stats) { n.stats.entendidos += si ? 1 : -1; }
          if (typeof refreshNovBadge === 'function') refreshNovBadge();
        } catch (er) { x.setAttribute('aria-pressed', String(!si)); showToast(er.message, 'error'); }
        return;
      }
      if ((x = b('[data-com]'))) { alternarHilo(Number(x.dataset.com)); return; }
      if ((x = b('[data-lect]'))) { lectores(Number(x.dataset.lect)); return; }
      if ((x = b('[data-dec]'))) {
        const [id, sid, v] = x.dataset.dec.split(':').map(Number);
        x.closest('.nv-sino').querySelectorAll('button').forEach((y) => y.setAttribute('aria-pressed', String(y === x)));
        try {
          await api(`/api/novedades/${id}/staff/${sid}`, { method: 'PUT', body: JSON.stringify({ visible: v === 1 }) });
          const n = S.d.items.find((y) => y.id === id);
          const era = n.decisiones.find((y) => y.sucursal_id === sid); const pendAntes = n.decisiones.some((y) => y.visible === null);
          era.visible = v === 1;
          if (pendAntes && !n.decisiones.some((y) => y.visible === null)) S.d.pendientes_decision = Math.max(0, S.d.pendientes_decision - 1);
          actualizarTarjeta(id); rail();
          showToast(v === 1 ? `Listo: el staff de ${era.name} la ve` : `Listo: el staff de ${era.name} no la ve`, 'success');
          if (typeof refreshNovBadge === 'function') refreshNovBadge();
        } catch (er) { showToast(er.message, 'error'); cargar({ silencioso: true }); }
        return;
      }
      if ((x = b('[data-editar]'))) { x.closest('details').open = false; const n = S.d.items.find((y) => y.id === Number(x.dataset.editar)); if (n) editor(n); return; }
      if ((x = b('[data-borrar]'))) {
        x.closest('details').open = false;
        const n = S.d.items.find((y) => y.id === Number(x.dataset.borrar)); if (!n) return;
        if (!(await confirmDialog({ title: `¿Borrar «${n.titulo}»?`, message: 'Deja de verse en el muro para todos.', confirmText: 'Borrar', danger: true }))) return;
        try {
          await api(`/api/novedades/${n.id}`, { method: 'DELETE' });
          const c = document.getElementById(`nv${n.id}`); if (c && !reducido()) { c.classList.add('sale'); await new Promise((r) => setTimeout(r, 260)); }
          showToast('Novedad borrada', 'success'); cargar({ silencioso: true });
        } catch (er) { showToast(er.message, 'error'); }
        return;
      }
      if ((x = b('[data-resp]'))) {
        const grupo = x.closest('.nv-com-grupo'); const id = Number(x.closest('.nv-card').dataset.id);
        const ya = grupo.querySelector('.nv-compose.resp');
        if (ya) { ya.querySelector('textarea').focus(); return; }
        grupo.insertAdjacentHTML('beforeend', composer(id, Number(x.dataset.resp), x.dataset.a));
        autoAlto(grupo); grupo.querySelector('.nv-compose.resp textarea').focus();
        return;
      }
      if ((x = b('[data-cedit]'))) {
        const cid = Number(x.dataset.cedit); const id = Number(x.closest('.nv-card').dataset.id);
        const c = (S.hilos.get(id).hilo || []).find((y) => y.id === cid); if (!c) return;
        const caja = x.closest('.nv-com-in').querySelector('.nv-com-t');
        caja.innerHTML = `<form class="nv-cedit"><textarea rows="3" maxlength="2000" aria-label="Editar comentario">${h(c.texto)}</textarea><div><button type="button" class="btn ghost small" data-ccancel>Cancelar</button><button type="submit" class="btn small nv-cta">Guardar</button></div></form>`;
        const fm = caja.querySelector('form'); fm.querySelector('textarea').focus();
        fm.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          try { await api(`/api/novedades/comentarios/${cid}`, { method: 'PATCH', body: JSON.stringify({ texto: fm.querySelector('textarea').value }) }); await cargarHilo(id); } catch (er) { showToast(er.message, 'error'); }
        });
        fm.querySelector('[data-ccancel]').addEventListener('click', () => { caja.innerHTML = formato(c.texto); });
        return;
      }
      if ((x = b('[data-cdel]'))) {
        const cid = Number(x.dataset.cdel); const id = Number(x.closest('.nv-card').dataset.id);
        if (!(await confirmDialog({ title: '¿Borrar el comentario?', message: 'Queda «Comentario eliminado» en su lugar.', confirmText: 'Borrar', danger: true }))) return;
        try {
          await api(`/api/novedades/comentarios/${cid}`, { method: 'DELETE' }); await cargarHilo(id);
          const n = S.d.items.find((y) => y.id === id); if (n) { n.comentarios = (S.hilos.get(id).hilo || []).filter((c) => !c.borrado).length; const bt = document.querySelector(`[data-com="${id}"] span`); if (bt) bt.textContent = n.comentarios ? `${n.comentarios} ${n.comentarios === 1 ? 'comentario' : 'comentarios'}` : 'Comentar'; }
        } catch (er) { showToast(er.message, 'error'); }
      }
    });
    root.addEventListener('submit', (e) => { const f = e.target.closest('.nv-compose'); if (f) { e.preventDefault(); enviarComentario(f); } });
    root.addEventListener('input', debounce((e) => { if (e.target.id === 'nvQ') { S.f.q = e.target.value.trim(); cargar({ silencioso: true }).then(() => { const q = $('#nvQ'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }); } }, 260));
    root.addEventListener('change', (e) => { if (e.target.id === 'nvSuc') { S.f.sucursal = e.target.value; cargar(); } });
    // Cerrar menús abiertos al tocar afuera.
    document.addEventListener('click', (e) => { document.querySelectorAll('.nv-menu[open]').forEach((m) => { if (!m.contains(e.target)) m.open = false; }); });
  }

  async function iniciar() {
    const user = await requireSession();
    if (!user) return;
    if (!NOV_VIEW_ROLES.includes(user.role)) { window.location.href = roleHome(user.role); return; }
    S.user = user;
    document.body.classList.add('ready');
    renderTopbar(user, '/novedades.html');
    $('#nvHead').innerHTML = '<div class="nv-head-txt"><p class="nv-crumb">Intranet</p><h1>Novedades</h1><p class="nv-sub">&nbsp;</p></div>';
    $('#nvMain').innerHTML = `<div class="nv-feed">${esqueleto()}</div>`;
    conectar();
    const qsIni = new URLSearchParams(location.search);
    const pedido = Number(qsIni.get('id')) || null;
    if (qsIni.get('pendientes') === '1') S.f.pendientes = true;
    if (qsIni.get('no_leidas') === '1') S.f.no_leidas = true;
    const ancla = (location.hash.match(/^#c(\d+)$/) || [])[1];
    await cargar();
    if (pedido) {
      let ok = irA(pedido, !!ancla);
      if (!ok) { S.f.vista = 'archivo'; await cargar(); ok = irA(pedido, !!ancla); }
      if (!ok) showToast('Esa novedad ya no está disponible.', 'info');
      else marcarLeida(pedido);
    }
  }
  iniciar();
})();
