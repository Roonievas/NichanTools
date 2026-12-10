// ---------------------------------------------------------------------
// Módulo Proyección: lógica compartida entre el servidor y el navegador
// (mismo mecanismo que concesiones-calculo.js). Sin dependencias.
//
//  - parseDcp: lee lo que se puede del nombre de un DCP.
//  - normBusqueda / palabrasBusqueda: texto para el buscador (sin
//    mayúsculas, tildes, guiones ni espacios).
//  - parseDuracion / fmtDuracion: "2:14" <-> segundos.
//  - parseNumeroAR: "2.000" -> 2000, "13,9" -> 13.9.
//  - estados calculados: publicidad, lámpara y limpieza.
// ---------------------------------------------------------------------
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ProyUtil = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- texto ----------
  function sinTildes(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '');
  }
  // "Noche estrellada – Trailer 2" -> "nocheestrelladatrailer2"
  function normBusqueda(s) {
    return sinTildes(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
  }
  // Lo que se escribe en el buscador, partido en palabras ya normalizadas.
  function palabrasBusqueda(q) {
    return sinTildes(q).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  }
  function normDcp(s) {
    return String(s == null ? '' : s).trim().replace(/\s+/g, '').toUpperCase();
  }

  // ---------- nombre de DCP ----------
  const TIPOS = {
    FTR: 'Película', TLR: 'Trailer', TSR: 'Teaser', SPT: 'Spot', ADV: 'Publicidad', PSA: 'Aviso',
    SHR: 'Corto', POL: 'Política', RTG: 'Calificación', PRO: 'Promo', TST: 'Prueba', XSN: 'Transición',
  };
  const IMAGENES = { F: 'Flat', S: 'Scope', C: 'Full' };
  const IDIOMAS = {
    ES: 'Español', LAS: 'Español', SPA: 'Español', CAS: 'Español', QMS: 'Español',
    EN: 'Inglés', ENG: 'Inglés', FR: 'Francés', PT: 'Portugués', IT: 'Italiano', DE: 'Alemán', JA: 'Japonés', KO: 'Coreano',
  };
  const AUDIOS = { 51: '5.1', 71: '7.1', IAB: 'Atmos', ATMOS: 'Atmos', 20: 'Estéreo', 10: 'Mono', MOS: 'Sin audio' };
  const esEspanol = (c) => IDIOMAS[c] === 'Español';

  // Devuelve lo que se pudo leer. Nada se inventa: lo que no aparece en el
  // nombre queda en null.
  function parseDcp(nombre) {
    const dcp = normDcp(nombre);
    const out = {
      dcp, tipo: null, tipoLabel: null, numero: null, imagen: null, imagenLabel: null, dimension: null,
      audioIdioma: null, subtitulo: null, idiomaLabel: null, version: null, audio: null, audioLabel: null,
      resolucion: null, base: null, detectado: [],
    };
    if (!dcp) return out;
    const partes = dcp.split('_').filter(Boolean);
    out.base = partes[0] || null;
    for (let i = 1; i < partes.length; i += 1) {
      const p = partes[i];
      let m;
      if (!out.tipo && (m = p.match(/^(FTR|TLR|TSR|SPT|ADV|PSA|SHR|POL|RTG|PRO|TST|XSN)(?:-?(.*))?$/))) {
        out.tipo = m[1];
        out.tipoLabel = TIPOS[m[1]];
        const resto = (m[2] || '').split('-').filter(Boolean);
        for (const r of resto) {
          if (r === '3D') out.dimension = '3D';
          else if (/^\d+$/.test(r) && out.numero === null) out.numero = r;
        }
        continue;
      }
      if (p === '3D') { out.dimension = '3D'; continue; }
      if (p === '2D') { if (!out.dimension) out.dimension = '2D'; continue; }
      if (!out.imagen && (m = p.match(/^(F|S|C)(?:-\d+)?$/))) { out.imagen = m[1]; out.imagenLabel = IMAGENES[m[1]]; continue; }
      if (!out.resolucion && /^(2K|4K)$/.test(p)) { out.resolucion = p; continue; }
      if (!out.audio && (m = p.match(/^(51|71|IAB|ATMOS|20|10|MOS)(?:-.*)?$/))) { out.audio = m[1]; out.audioLabel = AUDIOS[m[1]]; continue; }
      if (!out.audioIdioma && (m = p.match(/^([A-Z]{2,3})-([A-Z]{2,3})(?:-[A-Z]{2,3})?$/))) {
        out.audioIdioma = m[1];
        out.subtitulo = m[2] === 'XX' ? null : m[2];
        continue;
      }
    }
    if (out.tipo && !out.dimension) out.dimension = '2D';
    if (out.audioIdioma) {
      out.idiomaLabel = IDIOMAS[out.audioIdioma] || out.audioIdioma;
      // Audio en español: doblado (o hablado en español). Audio en otro
      // idioma con subtítulos: subtitulado. El resto no se puede saber.
      if (esEspanol(out.audioIdioma)) out.version = 'dob';
      else if (out.subtitulo) out.version = 'sub';
    }
    if (out.tipoLabel) out.detectado.push(out.tipoLabel + (out.numero ? ' ' + out.numero : ''));
    if (out.imagenLabel) out.detectado.push(out.imagenLabel);
    if (out.dimension === '3D') out.detectado.push('3D');
    if (out.idiomaLabel) out.detectado.push(out.idiomaLabel + (out.subtitulo ? ' con subtítulos' : ''));
    if (out.audioLabel) out.detectado.push(out.audioLabel);
    if (out.resolucion) out.detectado.push(out.resolucion);
    return out;
  }

  // Clave de "misma película" para comparar copias entre servidores:
  // la base del nombre más el tipo, sin versión, idioma, imagen ni sufijos.
  // ELGATO_FTR_S_ES y ELGATO_FTR-2_S_ES dan la misma clave. Los trailers
  // conservan su número (Trailer 1 y Trailer 2 son contenidos distintos).
  // Un texto libre sin tipo ("El Gato") cuenta como película.
  function claveTitulo(nombre) {
    const p = parseDcp(sinTildes(nombre));
    if (!p.base) return '';
    const base = p.base.replace(/[^A-Z0-9]/g, '');
    if (!base) return '';
    const tipo = p.tipo || 'FTR';
    return base + '|' + tipo + ((tipo === 'TLR' || tipo === 'TSR') && p.numero ? '-' + p.numero : '');
  }

  // Título sugerido cuando se carga una lista sin títulos: no se puede
  // adivinar el nombre real de la película a partir de la sigla, así que se
  // deja la sigla más el tipo ("NOCHEESTR – Trailer 2") para corregir después.
  function tituloSugerido(p) {
    if (!p || !p.base) return '';
    const tipo = p.tipoLabel ? ' – ' + p.tipoLabel + (p.numero ? ' ' + p.numero : '') : '';
    return p.base + tipo + (p.dimension === '3D' ? ' (3D)' : '');
  }

  function formatoLabel(t) {
    const dim = t.dimension || '2D';
    const v = t.version === 'sub' ? 'Subt.' : t.version === 'dob' ? 'Dob.' : null;
    return v ? dim + ' · ' + v : dim;
  }

  // ---------- duración ----------
  // "2:14" -> 134 · "0:30" -> 30 · "45" -> 45 · "30\"" -> 30 · "1:02:10" -> 3730
  function parseDuracion(v) {
    if (v == null) return null;
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
    const s = String(v).trim().replace(/["”″]+$/, '').replace(/\s*(seg|s)\.?$/i, '').trim();
    if (!s) return null;
    if (/^\d+$/.test(s)) return Number(s);
    const m = s.match(/^(\d+):([0-5]?\d)(?::([0-5]?\d))?$/);
    if (!m) return null;
    return m[3] !== undefined ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
  }
  function fmtDuracion(seg) {
    if (seg == null || !Number.isFinite(Number(seg))) return '—';
    const t = Math.round(Number(seg));
    return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  }

  // ---------- números ----------
  // Formato argentino: "2.000" = 2000 · "13,9" = 13.9 · "1.844,5" = 1844.5
  function parseNumeroAR(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    let s = String(v).trim().replace(/\s+/g, '').replace(/(hs?|hrs?|horas|gb|m|w)\.?$/i, '');
    if (!s) return null;
    if (/,/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
    return Number(s);
  }
  function fmtNumero(n, dec) {
    if (n == null || !Number.isFinite(Number(n))) return '—';
    const d = dec == null ? (Number.isInteger(Number(n)) ? 0 : 1) : dec;
    return Number(n).toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  // ---------- fechas (AAAA-MM-DD) ----------
  function esFecha(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
    const d = new Date(s + 'T12:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }
  function diasEntre(a, b) {
    return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000);
  }
  function sumarDias(iso, n) {
    const d = new Date(iso + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  // 31/1 + 1 mes = 28/2 (o 29): si el día no existe se usa el último del mes.
  function sumarMeses(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const total = (m - 1) + n;
    const ny = y + Math.floor(total / 12);
    const nm = ((total % 12) + 12) % 12;
    const ultimo = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
    return ny + '-' + String(nm + 1).padStart(2, '0') + '-' + String(Math.min(d, ultimo)).padStart(2, '0');
  }
  // "2026-12-05" -> "5/12" (o "5/12/2025" si no es de este año).
  function fechaCorta(iso, hoy) {
    if (!iso) return '—';
    const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
    const anio = hoy ? Number(String(hoy).slice(0, 4)) : null;
    return d + '/' + m + (anio && anio !== y ? '/' + y : '');
  }

  // ---------- estados ----------
  // Publicidad: programada / vigente / por_vencer (7 días o menos) / vencida.
  function estadoPublicidad(desde, hasta, hoy) {
    if (desde > hoy) return { estado: 'programada', dias: diasEntre(hoy, desde), texto: 'Empieza el ' + fechaCorta(desde, hoy) };
    const faltan = diasEntre(hoy, hasta);
    if (faltan < 0) {
      const d = -faltan;
      return { estado: 'vencida', dias: d, texto: d === 1 ? 'Venció ayer' : 'Venció hace ' + d + ' días' };
    }
    if (faltan <= 7) {
      return { estado: 'por_vencer', dias: faltan, texto: faltan === 0 ? 'Vence hoy' : faltan === 1 ? 'Vence mañana' : 'Vence en ' + faltan + ' días' };
    }
    return { estado: 'vigente', dias: faltan, texto: 'Vigente · ' + faltan + ' días' };
  }
  // Parte del período ya transcurrida (0 a 1), para la barra de vigencia.
  function avancePublicidad(desde, hasta, hoy) {
    const total = diasEntre(desde, hasta);
    if (total <= 0) return hoy >= hasta ? 1 : 0;
    return Math.max(0, Math.min(1, diasEntre(desde, hoy) / total));
  }

  // Lámpara: sin_dato / en_rango / cambiar_pronto / excedida.
  function estadoLampara(vidaUtil, horasUsadas, umbral) {
    if (vidaUtil == null || horasUsadas == null) {
      return { estado: 'sin_dato', restantes: null, texto: vidaUtil == null ? 'falta cargar vida útil' : 'falta cargar el control' };
    }
    const restantes = Number(vidaUtil) - Number(horasUsadas);
    const u = umbral == null ? 100 : Number(umbral);
    if (restantes < 0) return { estado: 'excedida', restantes: restantes, texto: 'Pasada ' + fmtNumero(-restantes) + ' h' };
    if (restantes <= u) return { estado: 'cambiar_pronto', restantes: restantes, texto: 'Quedan ' + fmtNumero(restantes) + ' h · cambiar pronto' };
    return { estado: 'en_rango', restantes: restantes, texto: 'Quedan ' + fmtNumero(restantes) + ' h' };
  }
  // Los proyectores NEC llevan 2 lámparas; el resto, 1. Un administrador
  // puede fijar la cantidad a mano (cantidad_lamparas) si aparece otro
  // modelo con 2.
  function esNec(modelo) { return /(^|[^a-z0-9])nec([^a-z]|$)/i.test(String(modelo == null ? '' : modelo)); }
  function cantidadLamparas(equipo) {
    const n = equipo && equipo.cantidad_lamparas != null && equipo.cantidad_lamparas !== '' ? Number(equipo.cantidad_lamparas) : null;
    if (n === 1 || n === 2) return n;
    return esNec(equipo && equipo.proyector_modelo) ? 2 : 1;
  }
  const LAMPARA_LABEL = { sin_dato: 'Sin dato', en_rango: 'En rango', cambiar_pronto: 'Cambiar pronto', excedida: 'Excedida' };

  // Limpieza: sin_dato / al_dia / esta_semana (7 días o menos) / vencida.
  function estadoLimpieza(ultima, meses, hoy) {
    if (!ultima) return { estado: 'sin_dato', proxima: null, dias: null, texto: 'falta cargar' };
    const proxima = sumarMeses(ultima, Number(meses) || 1);
    const faltan = diasEntre(hoy, proxima);
    if (faltan < 0) return { estado: 'vencida', proxima: proxima, dias: -faltan, texto: (-faltan) + (faltan === -1 ? ' día de atraso' : ' días de atraso') };
    if (faltan <= 7) return { estado: 'esta_semana', proxima: proxima, dias: faltan, texto: faltan === 0 ? 'Vence hoy' : 'Vence en ' + faltan + (faltan === 1 ? ' día' : ' días') };
    return { estado: 'al_dia', proxima: proxima, dias: faltan, texto: 'Próxima: ' + fechaCorta(proxima, hoy) };
  }
  const LIMPIEZA_LABEL = { sin_dato: 'Sin dato', al_dia: 'Al día', esta_semana: 'Esta semana', vencida: 'Vencida' };
  function frecuenciaLabel(meses) {
    const n = Number(meses) || 1;
    return n === 1 ? '1 vez al mes' : 'cada ' + n + ' meses';
  }

  // Espacio de un servidor: libre informado o, si no, capacidad menos lo
  // cargado. "poco" = menos del 20% libre (en el boceto, 84% usado ya se ve
  // en rojo y 70% en verde).
  function espacioServidor(capacidad, libre, usadoContenidos) {
    const cap = capacidad == null ? null : Number(capacidad);
    let lib = libre == null ? null : Number(libre);
    let calculado = false;
    if (lib == null && cap != null) { lib = Math.max(0, cap - Number(usadoContenidos || 0)); calculado = true; }
    if (cap == null || lib == null || cap <= 0) return { capacidad: cap, libre: lib, usadoPct: null, poco: false, calculado: calculado };
    const usadoPct = Math.max(0, Math.min(100, Math.round(((cap - lib) / cap) * 100)));
    return { capacidad: cap, libre: lib, usadoPct: usadoPct, poco: lib / cap < 0.20, calculado: calculado };
  }

  // Nombre con el que se muestra un servidor en todas las vistas (tarjetas,
  // reportes y avisos). Para una sala: el nombre propio si está cargado; si
  // no, el modelo de servidor de la ficha del equipo de esa sala; si tampoco,
  // "Servidor sala N". El TMS lleva su nombre propio si lo tiene.
  //   s: { tipo, nombre, servidor_modelo, sala_nombre, sala_numero }
  //   -> { sala, servidor, titulo }  ("Sala 3 · Doremi IMS3000")
  function nombreServidor(s) {
    const propio = String(s.nombre == null ? '' : s.nombre).trim();
    const modelo = String(s.servidor_modelo == null ? '' : s.servidor_modelo).trim();
    if (s.tipo === 'tms') return { sala: 'TMS', servidor: propio || null, titulo: propio ? 'TMS · ' + propio : 'TMS' };
    const sala = s.sala_nombre || (s.sala_numero != null ? 'Sala ' + s.sala_numero : 'Sin sala');
    const servidor = propio || modelo || null;
    if (servidor) return { sala: sala, servidor: servidor, titulo: sala + ' · ' + servidor };
    return { sala: sala, servidor: null, titulo: s.sala_numero != null ? 'Servidor sala ' + s.sala_numero : 'Servidor · ' + sala };
  }

  return {
    nombreServidor,
    sinTildes, normBusqueda, palabrasBusqueda, normDcp, parseDcp, claveTitulo, tituloSugerido, formatoLabel, TIPOS,
    parseDuracion, fmtDuracion, parseNumeroAR, fmtNumero,
    esFecha, diasEntre, sumarDias, sumarMeses, fechaCorta,
    estadoPublicidad, avancePublicidad, estadoLampara, LAMPARA_LABEL, esNec, cantidadLamparas,
    estadoLimpieza, LIMPIEZA_LABEL, frecuenciaLabel, espacioServidor,
  };
}));
