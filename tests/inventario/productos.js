// Alta de productos para las pruebas.
//
// Los productos ya no se crean a mano ("Agregar producto" dejó de existir):
// entran con el Excel del catálogo y después se asignan a cada planilla. Este
// ayudante hace esos dos pasos por la API, igual que las pantallas:
//   1. importa el catálogo completo (lo que ya había con código + el nuevo,
//      para que la importación no deje inactivo a ninguno);
//   2. lo asigna a las planillas pedidas ("Productos de esta planilla").
const I = '/api/inventario';
async function put(u, ruta, data) {
  const res = await fetch((process.env.BASE || 'http://localhost:3999') + ruta, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: u.cookie }, body: JSON.stringify(data) });
  let j = null; try { j = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, body: j };
}

// Suma un producto que ya existe a una planilla, al final de su lista.
async function asignar(usuario, planillaId, productoId) {
  const a = await usuario.get(`${I}/planillas/${planillaId}/asignacion`);
  if (a.status !== 200) return a;
  const ids = a.body.asignados.map((x) => x.id);
  if (ids.includes(productoId)) return { status: 200, body: { ok: true, agregados: 0 } };
  return put(usuario, `${I}/planillas/${planillaId}/asignacion`, { producto_ids: [...ids, productoId] });
}

// gestor: quien importa el catálogo (Supervisor, Gerente, Directora o Admin).
// usuario: quien lo asigna a sus planillas.
async function alta(gestor, usuario, { nombre, categoria = 'Otros', unidad = 'un.', planilla_ids = [], minimo = null, codigo = null }) {
  const sid = (await gestor.get(I + '/meta')).body.complejos[0].id;
  const cat = (await gestor.get(`${I}/catalogo?sucursal_id=${sid}`)).body;
  const filas = cat.items.filter((p) => p.activo && p.codigo).map((p) => ({ codigo: p.codigo, producto: p.nombre, categoria: p.categoria, unidad: p.unidad }));
  let n = 5000 + cat.items.length;
  while (cat.items.some((p) => p.codigo === `T${n}`)) n += 1;
  const cod = codigo || `T${n}`;
  filas.push({ codigo: cod, producto: nombre, categoria, unidad });
  const imp = await gestor.post(I + '/catalogo/importar', { sucursal_id: sid, filas, confirmar: true });
  if (imp.status !== 200) return { status: imp.status, body: imp.body };
  const fila = imp.body.filas.find((f) => f.codigo === cod);
  if (!fila || fila.estado === 'error') return { status: 409, body: fila || imp.body };
  const creado = (await gestor.get(`${I}/catalogo?sucursal_id=${sid}`)).body.items.find((x) => x.codigo === cod);
  if (!creado) return { status: 500, body: { error: 'El producto no quedó en el catálogo' } };
  const id = creado.id;
  if (minimo !== null) await usuario.patch(`${I}/productos/${id}`, { minimo });
  let sumadas = 0;
  for (const pid of planilla_ids) {
    const r = await asignar(usuario, pid, id);
    if (r.status !== 200) return { status: r.status, body: r.body };
    sumadas += 1;
  }
  return { status: 200, body: { id, codigo: cod, creado: fila.estado === 'nueva', sumadas } };
}

module.exports = { alta, asignar, put };
