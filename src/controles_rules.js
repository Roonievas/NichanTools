// Ronda 21, punto 2: reglas comunes de Controles, usadas por las rutas
// (src/routes/controles.js), los reportes (src/routes/reports.js) y el
// script de importación de los Excel (scripts/importar-controles.js). Un
// solo lugar para que la carga manual y la importación normalicen igual.

// Texto en MAYÚSCULAS, sin espacios sobrantes (adelante, atrás ni dobles).
// No corrige errores de tipeo ("LADO IZQQ" queda "LADO IZQQ").
function upper(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.toLocaleUpperCase('es-AR');
}

// Un "-" suelto (o variantes con espacios) es "vacío" en los Excel.
function emptyish(value) {
  if (value === null || value === undefined) return true;
  const s = String(value).trim();
  return s === '' || /^[-–—]+$/.test(s);
}

function textOrNull(value) {
  return emptyish(value) ? null : upper(value);
}

// Clave de comparación sin tildes/mayúsculas/espacios dobles, para empatar
// valores de catálogo escritos distinto ("CAMARA DE FRIO" = "CÁMARA DE FRÍO").
function key(value) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
}

// Fecha completa AAAA-MM-DD válida, o null.
function isoDate(value) {
  if (emptyish(value)) return null;
  const s = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}

// Mes/año: acepta "AAAA-MM", "AAAA-MM-DD" (se toma el mes), "MM/AAAA",
// "MM-AAAA", "MM-AA" y "MM/AA" (como "11-25" de Salsipuedes). Se guarda
// siempre como el día 1 del mes (AAAA-MM-01), igual que en los Excel.
function monthDate(value) {
  if (emptyish(value)) return null;
  const s = String(value).trim();
  let y; let m;
  let r = /^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/.exec(s);
  if (r) { y = Number(r[1]); m = Number(r[2]); }
  r = r || null;
  if (!y) {
    const r2 = /^(\d{1,2})[/-](\d{2}|\d{4})$/.exec(s);
    if (r2) { m = Number(r2[1]); y = Number(r2[2]); if (r2[2].length === 2) y += 2000; }
  }
  if (!y || !m || m < 1 || m > 12 || y < 1950 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, '0')}-01`;
}

function addMonths(monthIso, months) {
  if (!monthIso) return null;
  const [y, m] = monthIso.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + months;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
}

// Vencimientos sugeridos (editables): prueba hidráulica + 5 años, carga + 1 año.
function suggestedPhExpiry(fechaPrueba) { return addMonths(monthDate(fechaPrueba), 60); }
function suggestedChargeExpiry(fechaCarga) { return addMonths(monthDate(fechaCarga), 12); }

// Hoy en Argentina (AAAA-MM-DD), sin depender del huso del servidor.
function todayAR() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
}

// Estado calculado de un vencimiento mes/año (nunca se guarda a mano):
//  - VENCIDO: el mes de vencimiento ya empezó (un vencimiento 11/2026 está
//    vencido desde el 01/11/2026).
//  - POR VENCER: vence dentro de los próximos 30 días.
//  - VIGENTE: el resto. SIN DATO si no hay fecha.
const EXPIRY_WINDOW_DAYS = 30;
function expiryStatus(vencIso, today = todayAR()) {
  const v = monthDate(vencIso);
  if (!v) return 'SIN DATO';
  if (v <= today) return 'VENCIDO';
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + EXPIRY_WINDOW_DAYS);
  if (v <= limit.toISOString().slice(0, 10)) return 'POR VENCER';
  return 'VIGENTE';
}

// Ronda 23, punto 3.1: vida útil del cilindro desde su FECHA DE
// FABRICACIÓN, según el tipo. Valores vigentes (corrección de vigencias,
// diciembre 2026):
//   ABC: 20 años · ABCK (A-B-C-K): 20 años · BC: 30 años · C3: 30 años ·
//   K: 20 años. AK conserva 20 años (valor aprobado en el pedido anterior;
//   la corrección no lo menciona).
// Coincidencia exacta del tipo ignorando guiones y espacios (así "B-C",
// "ABC-K" o "A-K" de registros históricos también se reconocen). Un tipo
// que no sea uno de estos (p.ej. "6A-40B-C") NO recibe un vencimiento
// estimado: devuelve null.
const FABRICATION_LIFE_YEARS = { ABC: 20, ABCK: 20, BC: 30, C3: 30, K: 20, AK: 20 };
function fabricationLifeYears(tipo) {
  const k = String(tipo || '').toUpperCase().replace(/[\s-]+/g, '');
  return FABRICATION_LIFE_YEARS[k] || null;
}
// Vencimiento por fabricación (AAAA-MM-01), o null si falta la fecha de
// fabricación o el tipo no tiene una vida útil definida. Nunca se estima.
function fabricationExpiry(fechaFabricacion, tipo) {
  const fab = monthDate(fechaFabricacion);
  const years = fabricationLifeYears(tipo);
  if (!fab || !years) return null;
  return addMonths(fab, years * 12);
}

// Capacidad de matafuego: texto libre ("5 KG", "3,5KG", "6 LTS", "6 LT")
// -> número decimal + unidad (KG / LTS). Si no se entiende, null.
function parseCapacity(value) {
  if (emptyish(value)) return { capacidad: null, unidad: null };
  const s = String(value).trim().toUpperCase().replace(',', '.');
  const r = /^(\d+(?:\.\d+)?)\s*(KG|KGS|K|LTS|LT|L|LITROS?)?\.?$/.exec(s);
  if (!r) return { capacidad: null, unidad: null, unparsed: true };
  const unidad = !r[2] ? null : /^K/.test(r[2]) ? 'KG' : 'LTS';
  return { capacidad: Number(r[1]), unidad };
}

// Tipo de ítem de Handy a partir del código "[SUCURSAL]-[TIPO]-[NN]".
function handyTypeFromCode(codigo) {
  const r = /^[A-Z0-9]+-(BR|E|B|S)-\d+$/i.exec(String(codigo || '').trim());
  return r ? r[1].toUpperCase() : null;
}

module.exports = {
  upper, emptyish, textOrNull, key, isoDate, monthDate, addMonths,
  suggestedPhExpiry, suggestedChargeExpiry, todayAR, expiryStatus, EXPIRY_WINDOW_DAYS,
  parseCapacity, handyTypeFromCode,
  FABRICATION_LIFE_YEARS, fabricationLifeYears, fabricationExpiry,
};
