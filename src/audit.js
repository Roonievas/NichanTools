// Ronda 15, punto 5: registro de auditoría centralizado. Un solo lugar
// para escribir en audit_log, usado desde las rutas que el pedido señala
// explícitamente: crear/editar/borrar usuarios, cambiar/resetear
// contraseñas y exportar datos (Excel/backup). Nunca guarda nada sensible
// (contraseñas, password_hash) en "detail" -- solo texto descriptivo corto.
const db = require('./db');

// Render (y la mayoría de los hosting detrás de proxy) entrega la IP real
// del visitante en X-Forwarded-For, no en el socket (que ahí adentro ve la
// IP interna del proxy). Se toma la PRIMERA de la lista (la del cliente
// original); si no hay header (desarrollo local, sin proxy), se usa la del
// socket como respaldo.
function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || null;
}

// "actor" es quien hace la acción (req.user, ya puesto por requireAuth) —
// puede faltar (ej. un intento de login fallido no llega a autenticarse).
async function log(req, { action, targetType = null, targetId = null, detail = null }) {
  try {
    const actor = req.user || null;
    await db.run(
      `INSERT INTO audit_log (action, actor_id, actor_name, actor_role, target_type, target_id, detail, ip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        action,
        actor ? actor.id : null,
        actor ? actor.name : null,
        actor ? actor.role : null,
        targetType,
        targetId,
        detail,
        clientIp(req),
      ]
    );
  } catch (err) {
    // La auditoría nunca debe romper la acción real que está registrando:
    // si falla la escritura (p.ej. la tabla no existe todavía en un
    // despliegue viejo sin migrar), solo se loguea el error en consola.
    console.error('No se pudo escribir en audit_log:', err.message);
  }
}

module.exports = { log, clientIp };
