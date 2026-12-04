// Corrección de vigencias (diciembre 2026): período de vida útil por tipo
// desde la fecha de fabricación, probado directamente sobre la regla
// (src/controles_rules.js). Incluye "K", que no está en la lista de tipos
// que se ofrecen al cargar y por eso no se puede probar por la API.
// No usa base de datos. Uso: node v_rules.js
const path = require('node:path');
const R = require(path.resolve(__dirname, '../../src/controles_rules'));
let pass = 0, total = 0;
function check(id, desc, ok, detail) {
  total += 1; if (ok) pass += 1;
  console.log(`${ok ? 'PASA' : 'FALLA'} | ${id} | ${desc} | ${JSON.stringify(detail)}`);
}
// [tipo tal como puede estar cargado, años esperados]
const cases = [
  ['ABC', 20], ['ABCK', 20], ['A-B-C-K', 20], ['ABC-K', 20],
  ['BC', 30], ['B-C', 30], ['C3', 30], ['K', 20],
  ['AK', 20], ['A-K', 20],
];
for (const [tipo, years] of cases) {
  const got = R.fabricationExpiry('2010-03', tipo);
  const exp = `${2010 + years}-03-01`;
  check('V-1', `${tipo}: fabricado 03/2010 → vence ${exp} (${years} años)`, got === exp, got);
}
check('V-2', 'Tipo sin vigencia definida (6A-40B-C): sin vencimiento', R.fabricationExpiry('2010-03', '6A-40B-C') === null, R.fabricationExpiry('2010-03', '6A-40B-C'));
check('V-3', 'Sin fecha de fabricación: sin vencimiento (no se estima)', R.fabricationExpiry(null, 'BC') === null && R.fabricationExpiry('', 'ABC') === null, null);
// Anticipación de un mes: "POR VENCER" desde 30 días antes del vencimiento.
check('V-4', 'Vence 2027-01-01: el 30/11/2026 está VIGENTE (32 días antes)', R.expiryStatus('2027-01-01', '2026-11-30') === 'VIGENTE', R.expiryStatus('2027-01-01', '2026-11-30'));
check('V-5', 'Vence 2027-01-01: el 02/12/2026 ya está POR VENCER (30 días antes)', R.expiryStatus('2027-01-01', '2026-12-02') === 'POR VENCER', R.expiryStatus('2027-01-01', '2026-12-02'));
check('V-6', 'Vence 2027-01-01: el 01/01/2027 está VENCIDO', R.expiryStatus('2027-01-01', '2027-01-01') === 'VENCIDO', R.expiryStatus('2027-01-01', '2027-01-01'));
console.log('RESUMEN', `${pass}/${total}`);
