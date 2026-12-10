// Correcciones diciembre 2026, punto 1 (docs/CORRECCIONES_2026-12.md):
// historial de un usuario antes de eliminarlo.
//
// Un usuario con registros cargados NO se elimina (se desactiva): borrarlo
// perdería datos (columnas con ON DELETE CASCADE, p. ej. evaluaciones o
// ranking) o la base lo rechazaría (columnas sin regla de borrado). La
// comprobación es explícita, columna por columna: no depende de que la
// base rechace el borrado.
//
// HISTORIAL: toda columna que referencia users(id) en una tabla de datos.
// NO_HISTORIAL: columnas que también referencian users(id) pero son de
// pertenencia, sesión, preferencias, marcas de leído, destinatarios de
// notificaciones o auditoría (se borran o quedan en NULL con el usuario
// sin perder datos de negocio; audit_log conserva actor_name).
//
// Si se agrega una tabla con una columna que apunta a users(id), hay que
// sumarla a una de las dos listas. Entre las dos tienen que cubrir todas
// las claves foráneas a users de la base (se comprobó el 05/12/2026 en
// SQLite: 95 de 95).

const HISTORIAL = [
  // Tareas
  ['tasks', 'created_by', 'tareas'], ['tasks', 'owner_id', 'tareas'], ['tasks', 'assignee_id', 'tareas'],
  ['task_assignees', 'user_id', 'tareas'], ['task_comments', 'user_id', 'tareas'], ['task_images', 'uploaded_by', 'tareas'],
  ['subtasks', 'assigned_to', 'tareas'], ['subtasks', 'created_by', 'tareas'], ['personal_tasks', 'user_id', 'tareas'],
  // Rutinas
  ['rutina_templates', 'created_by', 'rutinas'],
  ['rutina_instances', 'assigned_to', 'rutinas'], ['rutina_instances', 'assigned_by', 'rutinas'],
  ['rutina_instances', 'supervisor_id', 'rutinas'], ['rutina_instances', 'completed_by', 'rutinas'],
  ['rutina_instances', 'validated_by', 'rutinas'],
  ['rutina_instance_history', 'changed_by', 'rutinas'], ['rutina_instance_comments', 'user_id', 'rutinas'],
  // Ranking
  ['ranking_evaluations', 'user_id', 'ranking'], ['ranking_evaluations', 'created_by', 'ranking'], ['ranking_evaluations', 'voided_by', 'ranking'],
  ['ranking_evaluation_items', 'voided_by', 'ranking'],
  ['ranking_point_movements', 'user_id', 'ranking'], ['ranking_point_movements', 'created_by', 'ranking'], ['ranking_point_movements', 'voided_by', 'ranking'],
  // Evaluaciones
  ['evaluations', 'supervisor_id', 'evaluaciones'], ['evaluations', 'created_by', 'evaluaciones'],
  ['staff_evaluations', 'staff_id', 'evaluaciones'], ['staff_evaluations', 'evaluated_by', 'evaluaciones'],
  ['maintenance_evaluations', 'staff_id', 'evaluaciones'], ['maintenance_evaluations', 'evaluated_by', 'evaluaciones'],
  // Objetivos
  ['objectives', 'created_by', 'objetivos'], ['objective_comments', 'user_id', 'objetivos'],
  ['personal_objectives', 'assigned_to', 'objetivos'], ['personal_objectives', 'assigned_by', 'objetivos'],
  ['personal_objective_assignees', 'user_id', 'objetivos'], ['personal_objective_checkins', 'created_by', 'objetivos'],
  ['personal_objective_daily_values', 'created_by', 'objetivos'], ['personal_objective_daily_values', 'updated_by', 'objetivos'],
  ['personal_objective_items', 'status_changed_by', 'objetivos'], ['personal_objective_reviews', 'reviewed_by', 'objetivos'],
  // Mantenimiento
  ['maintenance_reports', 'created_by', 'mantenimiento'], ['maintenance_reports', 'assigned_to', 'mantenimiento'],
  ['maintenance_reports', 'read_by', 'mantenimiento'], ['maintenance_report_images', 'uploaded_by', 'mantenimiento'],
  ['maintenance_report_edits', 'changed_by', 'mantenimiento'], ['maintenance_status_history', 'changed_by', 'mantenimiento'],
  // Controles
  ['ctl_catalog_items', 'created_by', 'controles'], ['ctl_sucursal_config', 'updated_by', 'controles'],
  ['ctl_extinguishers', 'created_by', 'controles'], ['ctl_extinguishers', 'updated_by', 'controles'],
  ['ctl_extinguisher_checks', 'created_by', 'controles'], ['ctl_extinguisher_checks', 'updated_by', 'controles'],
  ['ctl_handy_items', 'created_by', 'controles'],
  ['ctl_handy_movements', 'created_by', 'controles'], ['ctl_handy_movements', 'updated_by', 'controles'],
  ['ctl_handy_movement_users', 'user_id', 'controles'],
  ['ctl_machine_interventions', 'created_by', 'controles'], ['ctl_machine_interventions', 'updated_by', 'controles'],
  ['ctl_emergency_light_checks', 'created_by', 'controles'], ['ctl_emergency_light_checks', 'updated_by', 'controles'],
  // Calendario
  ['calendar_events', 'created_by', 'calendario'],
  // Feedback y perfiles
  ['feedback_entries', 'author_id', 'feedback'], ['feedback_entries', 'hidden_by', 'feedback'],
  ['people_profiles', 'user_id', 'perfiles'], ['people_profiles', 'created_by', 'perfiles'],
  // Notificaciones enviadas y respuestas escritas (no las recibidas)
  ['notifications', 'sender_id', 'notificaciones'], ['notification_replies', 'user_id', 'notificaciones'],
  // Procedimientos y manuales
  ['procedure_documents', 'uploaded_by', 'procedimientos'], ['procedure_documents', 'updated_by', 'procedimientos'],
  // Concesiones
  ['conc_sucursal_codigos', 'created_by', 'concesiones'], ['conc_sucursal_codigos', 'updated_by', 'concesiones'],
  ['conc_productos', 'created_by', 'concesiones'], ['conc_productos', 'updated_by', 'concesiones'],
  ['conc_costos', 'created_by', 'concesiones'], ['conc_costos', 'updated_by', 'concesiones'],
  ['conc_recetas', 'created_by', 'concesiones'], ['conc_recetas', 'updated_by', 'concesiones'],
  ['conc_conteos', 'created_by', 'concesiones'], ['conc_conteos', 'updated_by', 'concesiones'],
  ['conc_ventas', 'created_by', 'concesiones'], ['conc_ventas', 'updated_by', 'concesiones'],
  ['conc_ajustes', 'created_by', 'concesiones'], ['conc_config', 'updated_by', 'concesiones'],
  ['conc_papelera', 'eliminado_por', 'concesiones'], ['conc_papelera', 'restaurado_por', 'concesiones'],
  ['conc_motivos', 'created_by', 'concesiones'], ['conc_motivos', 'updated_by', 'concesiones'],
  ['conc_justificaciones', 'created_by', 'concesiones'], ['conc_justificaciones', 'resuelto_por', 'concesiones'],
  // Proyección (quién cargó, editó, autorizó o borró cada dato)
  ['proy_complejos', 'updated_by', 'proyeccion'], ['proy_salas', 'created_by', 'proyeccion'], ['proy_salas', 'updated_by', 'proyeccion'],
  ['proy_equipos', 'created_by', 'proyeccion'], ['proy_equipos', 'updated_by', 'proyeccion'], ['proy_equipo_historial', 'created_by', 'proyeccion'],
  ['proy_trailers', 'created_by', 'proyeccion'], ['proy_trailers', 'updated_by', 'proyeccion'], ['proy_trailer_sucursales', 'created_by', 'proyeccion'],
  ['proy_discos', 'created_by', 'proyeccion'], ['proy_discos', 'updated_by', 'proyeccion'], ['proy_disco_trailers', 'updated_by', 'proyeccion'],
  ['proy_publicidades', 'created_by', 'proyeccion'], ['proy_publicidades', 'updated_by', 'proyeccion'],
  ['proy_publicidad_sucursales', 'retirada_por', 'proyeccion'], ['proy_publicidad_historial', 'created_by', 'proyeccion'],
  ['proy_servidores', 'libre_por', 'proyeccion'],
  ['proy_servidor_contenidos', 'autorizado_por', 'proyeccion'], ['proy_servidor_contenidos', 'borrado_por', 'proyeccion'],
  ['proy_servidor_contenidos', 'created_by', 'proyeccion'], ['proy_servidor_contenidos', 'updated_by', 'proyeccion'],
  ['proy_lampara_cambios', 'created_by', 'proyeccion'], ['proy_lamparas', 'updated_by', 'proyeccion'], ['proy_lampara_controles', 'created_by', 'proyeccion'], ['proy_lampara_controles', 'updated_by', 'proyeccion'],
  ['proy_limpiezas', 'created_by', 'proyeccion'], ['proy_config', 'updated_by', 'proyeccion'],
  ['proy_anomalias', 'created_by', 'proyeccion'], ['proy_anomalias', 'updated_by', 'proyeccion'], ['proy_anomalias', 'resuelta_por', 'proyeccion'],
  ['proy_posters', 'created_by', 'proyeccion'], ['proy_posters', 'updated_by', 'proyeccion'],
  ['proy_dcp_ingresos', 'recibido_por', 'proyeccion'], ['proy_dcp_ingresos', 'created_by', 'proyeccion'], ['proy_dcp_ingresos', 'updated_by', 'proyeccion'], ['proy_dcp_cargas', 'cargado_por', 'proyeccion'],
  // Inventario
  ['inv_planillas', 'created_by', 'inventario'], ['inv_planillas', 'updated_by', 'inventario'],
  ['inv_productos', 'created_by', 'inventario'], ['inv_productos', 'updated_by', 'inventario'],
  ['inv_planilla_items', 'actualizado_por', 'inventario'],
  ['inv_conteos', 'guardado_por', 'inventario'], ['inv_conteos', 'corregido_por', 'inventario'],
  ['inv_cambios', 'created_by', 'inventario'],
  ['inv_planilla_productos', 'created_by', 'inventario'], ['inv_transferencias', 'usuario_id', 'inventario'], ['inv_transferencias', 'anulada_por', 'inventario'], ['inv_lote_alias', 'created_by', 'inventario'],
  ['inv_proveedores', 'created_by', 'inventario'], ['inv_proveedores', 'updated_by', 'inventario'], ['inv_ventas', 'created_by', 'inventario'], ['inv_ventas_alias', 'created_by', 'inventario'], ['inv_ventas_pendientes', 'created_by', 'inventario'], ['inv_import_mapeos', 'updated_by', 'inventario'],
  ['inv_pedidos', 'enviado_por', 'inventario'], ['inv_pedidos', 'recibido_por', 'inventario'], ['inv_pedidos', 'created_by', 'inventario'], ['inv_pedidos', 'updated_by', 'inventario'], ['inv_pedido_historial', 'created_by', 'inventario'],
  ['inv_lotes', 'created_by', 'inventario'], ['inv_lotes', 'updated_by', 'inventario'], ['inv_lotes', 'cerrado_por', 'inventario'],
  ['inv_desperdicios', 'cargado_por', 'inventario'], ['inv_desperdicios', 'updated_by', 'inventario'],
  ['inv_carpetas', 'created_by', 'inventario'],
  ['inv_notas', 'autor_id', 'inventario'], ['inv_notas', 'updated_by', 'inventario'],
];

const NO_HISTORIAL = [
  ['user_areas', 'user_id'], ['user_sucursales', 'user_id'], ['auth_sessions', 'user_id'],
  ['user_preferences', 'user_id'], ['notification_recipients', 'user_id'],
  ['task_reads', 'user_id'], ['rutina_instance_reads', 'user_id'], ['objective_comment_reads', 'user_id'],
  ['audit_log', 'actor_id'],
  // Saldo de puntos del mes: la app crea esta fila sola para cada staff
  // activo apenas alguien abre el Ranking, con los puntos iniciales. No es
  // historial propio: todo cambio de puntos queda además en
  // ranking_point_movements o ranking_evaluations (que sí cuentan). Si
  // contara, ningún staff de ejemplo se podría borrar.
  ['ranking_points', 'user_id'],
];

// Tabla inexistente (base vieja a la que todavía no se le corrió la
// migración): no tiene registros. Cualquier otro error se propaga.
function tablaInexistente(e) {
  const msg = String((e && e.message) || '');
  return !!(e && (e.code === '42P01' || /no such table/i.test(msg)));
}

// Devuelve los tipos de registro (sin repetir, en el orden de la lista) en
// los que aparece el usuario. [] = sin historial.
async function historialDeUsuario(db, userId) {
  const tipos = [];
  for (const [tabla, col, tipo] of HISTORIAL) {
    if (tipos.includes(tipo)) continue;
    try {
      if (await db.get(`SELECT 1 AS x FROM ${tabla} WHERE ${col} = ? LIMIT 1`, [userId])) tipos.push(tipo);
    } catch (e) {
      if (!tablaInexistente(e)) throw e;
    }
  }
  return tipos;
}

function mensajeConHistorial(tipos, yaInactivo) {
  const lista = tipos && tipos.length ? ` (${tipos.join(', ')})` : '';
  return `Este usuario tiene registros cargados${lista}. Para no perder el historial no se puede eliminar`
    + (yaInactivo ? '. Ya está desactivado, así que no puede entrar.' : ': desactivalo.');
}

function esErrorDeClaveForanea(e) {
  const msg = String((e && e.message) || '');
  return !!(e && (e.code === '23503' || /FOREIGN KEY constraint failed/i.test(msg) || /violates foreign key/i.test(msg)));
}

module.exports = { HISTORIAL, NO_HISTORIAL, historialDeUsuario, mensajeConHistorial, esErrorDeClaveForanea };
