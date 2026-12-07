// ---------------------------------------------------------------------
// Ajustes de diciembre 2026 (rutinas por número de día, nombre de servidor
// de Proyección y chequeo de rendimiento). Mismo criterio que el resto de
// las migraciones: todo aditivo e idempotente (corre en cada arranque sin
// efectos repetidos) y funciona igual en SQLite y en Postgres. No se borra
// ni se modifica ningún dato existente.
// ---------------------------------------------------------------------
const db = require('./db');
const { addColumnIfMissing } = require('./schema_ronda22');

// Rutinas: "por número de día".
//  - monthly_mode: 'ordinal' (el comportamiento de siempre: semanal por día
//    de semana, quincenal A/B, mensual "2º martes") o 'dia_mes' (fechas fijas
//    del mes). Las rutinas existentes quedan sin valor (NULL), que se trata
//    igual que 'ordinal': no cambia nada de lo que ya estaba cargado.
//  - month_days: los días elegidos, separados por coma. Números del 1 al 31
//    y "L" para el último día del mes. Ej.: "1,15" o "15,L".
async function migrateRutinaMonthDays(isPg) {
  await addColumnIfMissing('rutina_templates', 'monthly_mode', 'TEXT', isPg);
  await addColumnIfMissing('rutina_templates', 'month_days', 'TEXT', isPg);
}

// Proyección: nombre propio (opcional) de cada servidor.
async function migrateServidorNombre(isPg) {
  await addColumnIfMissing('proy_servidores', 'nombre', 'TEXT', isPg);
}

// Chequeo de rendimiento: índices que faltaban en columnas por las que se
// filtra o se une en cada apertura de pantalla. Sin ellos, cada consulta
// recorría la tabla entera (y en Postgres las claves foráneas no traen índice
// propio). El más pesado: subtasks(task_id), que se consulta en cada tablero.
// A propósito NO se indexan las columnas created_at por las que se ordenan
// las listas: con ese índice, las filas creadas en el mismo segundo salían en
// otro orden que antes, y la regla de este chequeo es no cambiar resultados.
const INDICES = [
  ['subtasks_task_id_idx', 'subtasks(task_id)'],
  ['task_images_task_id_idx', 'task_images(task_id)'],
  ['tasks_created_by_idx', 'tasks(created_by)'],
  ['notifications_sender_id_idx', 'notifications(sender_id)'],
  ['personal_objectives_assigned_by_idx', 'personal_objectives(assigned_by)'],
  ['personal_objectives_dates_idx', 'personal_objectives(start_date, end_date)'],
  ['personal_objective_checkins_objective_idx', 'personal_objective_checkins(objective_id)'],
  ['personal_objective_subtasks_objective_idx', 'personal_objective_subtasks(objective_id)'],
  ['personal_objective_items_objective_idx', 'personal_objective_items(objective_id)'],
  ['personal_objective_images_objective_idx', 'personal_objective_images(objective_id)'],
  ['sub_objectives_objective_id_idx', 'sub_objectives(objective_id)'],
  ['evaluations_supervisor_id_idx', 'evaluations(supervisor_id)'],
  ['user_sucursales_sucursal_id_idx', 'user_sucursales(sucursal_id)'],
  ['user_areas_area_id_idx', 'user_areas(area_id)'],
  ['rutina_instances_supervisor_id_idx', 'rutina_instances(supervisor_id)'],
  ['proy_equipos_sala_id_idx', 'proy_equipos(sala_id)'],
];
async function migrateIndices() {
  for (const [name, target] of INDICES) {
    await db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${target}`);
  }
}

async function run(isPg) {
  await migrateRutinaMonthDays(isPg);
  await migrateServidorNombre(isPg);
  await migrateIndices();
}

module.exports = { run, INDICES };
