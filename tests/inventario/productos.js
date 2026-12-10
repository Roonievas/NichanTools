// Alta de productos para las pruebas.
//
// Los productos no se crean a mano: entran con "Importar Excel" (Planillas)
// y después se asignan a cada planilla. Este ayudante hace esos pasos por la
// API, igual que las pantallas:
//   1. importa el producto (código + descripción);
//   2. le pone categoría, unidad y mínimo si se pidieron (edición del producto);
//   3. lo asigna a las planillas pedidas ("Asignar productos").
const I = '/api/inventario';
async function put(u, ruta, data) {
  const res = await fetch((process.env.BASE || 'http://localhost:3999') + ruta, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: u.cookie }, body: JSON.stringify(data) });
  let j = null; try { j = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, body: j };
}

// Suma un producto que ya existe a una planilla, al final de su lista.
async function asignar(usuario, planillaId, productoId) {
  return usuario.post(`${I}/planillas/${planillaId}/asignacion/agregar`, { producto_ids: [productoId] });
}

// gestor: quien importa (Supervisor, Gerente, Directora o Admin).
// usuario: quien lo asigna a sus planillas.
async function alta(gestor, usuario, { nombre, categoria = 'Otros', unidad = 'un.', planilla_ids = [], minimo = null, codigo = null }) {
  const sid = (await gestor.get(I + '/meta')).body.complejos[0].id;
  const antes = (await gestor.get(`${I}/asignacion?sucursal_id=${sid}`)).body.productos;
  let n = 5000 + antes.length;
  while (antes.some((p) => p.codigo === `T${n}`)) n += 1;
  const cod = codigo || `T${n}`;
  const filas = [{ codigo: cod, descripcion: nombre }];
  const prev = await gestor.post(I + '/productos/importar', { sucursal_id: sid, filas });
  if (prev.status !== 200) return { status: prev.status, body: prev.body };
  const fila = prev.body.filas[0];
  if (!fila || fila.estado === 'error') return { status: 409, body: fila || prev.body };
  const imp = await gestor.post(I + '/productos/importar', { sucursal_id: sid, filas, confirmar: true });
  if (imp.status !== 200) return { status: imp.status, body: imp.body };
  const creado = (await gestor.get(`${I}/asignacion?sucursal_id=${sid}`)).body.productos.find((x) => x.codigo === cod);
  if (!creado) return { status: 500, body: { error: 'El producto no quedó cargado' } };
  const id = creado.id;
  if (fila.estado === 'nueva') {
    const cambios = { categoria, unidad };
    if (minimo !== null) cambios.minimo = minimo;
    const e = await usuario.patch(`${I}/productos/${id}`, cambios);
    if (e.status !== 200) return { status: e.status, body: e.body };
  }
  let sumadas = 0;
  for (const pid of planilla_ids) {
    const r = await asignar(usuario, pid, id);
    if (r.status !== 200) return { status: r.status, body: r.body };
    sumadas += 1;
  }
  return { status: 200, body: { id, codigo: cod, creado: fila.estado === 'nueva', sumadas } };
}

module.exports = { alta, asignar, put };
