const db = require('./db');
const { verifyPassword } = require('./auth');
const { RANKING_CATALOG } = require('./ranking_catalog_data');

// DDL levemente distinto entre SQLite y Postgres (autoincremental, tipos).
async function init() {
  const isPg = db.kind === 'pg';
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";

  await db.exec(`
    CREATE TABLE IF NOT EXISTS areas (
      id ${idType},
      name TEXT NOT NULL UNIQUE,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS sucursales (
      id ${idType},
      name TEXT NOT NULL UNIQUE,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS users (
      id ${idType},
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin_general','gerente_mantenimiento','gerente_operaciones','supervisor','staff_operaciones','staff_mantenimiento','directora_operaciones')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS user_areas (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      area_id INTEGER NOT NULL REFERENCES areas(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, area_id)
    );

    CREATE TABLE IF NOT EXISTS user_sucursales (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, sucursal_id)
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id ${idType},
      area_id INTEGER NOT NULL REFERENCES areas(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT,
      assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','en_progreso','completada')),
      created_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now},
      completed_at ${ts}
    );

    CREATE TABLE IF NOT EXISTS task_assignees (
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (task_id, user_id)
    );

    -- Ronda 13, punto 3: cuando se borra UNA ocurrencia puntual de una tarea
    -- recurrente (no toda la serie), se guarda su fecha acá para que
    -- ensureRecurrenceOccurrences (routes/tasks.js) nunca la vuelva a crear
    -- -- antes, borrar una ocurrencia no evitaba que reapareciera en el
    -- próximo load del tablero/calendario, porque esa fecha seguía
    -- "faltando" según la raíz. root_id siempre apunta a la tarea que tiene
    -- la config de recurrencia activa en ese momento (normalmente la raíz
    -- original, pero puede pasar a ser una ocurrencia ascendida si la raíz
    -- original se borró con la opción "solo esta", ver deleteSingleRecurrenceOccurrence).
    CREATE TABLE IF NOT EXISTS recurrence_exceptions (
      root_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      excluded_date TEXT NOT NULL,
      created_at ${ts} DEFAULT ${now},
      PRIMARY KEY (root_id, excluded_date)
    );

    CREATE TABLE IF NOT EXISTS subtasks (
      id ${idType},
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS task_images (
      id ${idType},
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      data_url TEXT NOT NULL,
      uploaded_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS task_comments (
      id ${idType},
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id),
      body TEXT NOT NULL,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS objectives (
      id ${idType},
      period_label TEXT NOT NULL,
      percap_target REAL,
      percap_actual REAL,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS sub_objectives (
      id ${idType},
      objective_id INTEGER NOT NULL REFERENCES objectives(id) ON DELETE CASCADE,
      area_id INTEGER REFERENCES areas(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      target TEXT,
      actual TEXT,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS evaluations (
      id ${idType},
      supervisor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      period_label TEXT NOT NULL,
      score REAL NOT NULL,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS personal_tasks (
      id ${idType},
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','en_progreso','completada')),
      position INTEGER NOT NULL DEFAULT 0,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id ${idType},
      sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      body TEXT,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS notification_recipients (
      notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      read_at ${ts},
      PRIMARY KEY (notification_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS notification_replies (
      id ${idType},
      notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      body TEXT NOT NULL,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS maintenance_reports (
      id ${idType},
      sucursal_id INTEGER REFERENCES sucursales(id),
      area TEXT NOT NULL,
      description TEXT NOT NULL,
      urgent INTEGER NOT NULL DEFAULT 0,
      dangerous INTEGER NOT NULL DEFAULT 0,
      visible_to_client INTEGER NOT NULL DEFAULT 0,
      blocks_operation INTEGER NOT NULL DEFAULT 0,
      priority TEXT NOT NULL DEFAULT 'media',
      photo_data_url TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now},
      is_read INTEGER NOT NULL DEFAULT 0,
      read_at ${ts},
      read_by INTEGER REFERENCES users(id),
      materials TEXT,
      scheduled_date TEXT,
      due_date TEXT,
      manager_notes TEXT,
      assigned_to INTEGER REFERENCES users(id),
      assigned_at ${ts},
      status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','asignada','finalizada')),
      staff_notes TEXT,
      completed_at ${ts}
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      id INTEGER PRIMARY KEY,
      logo_data_url TEXT,
      updated_at ${ts} DEFAULT ${now}
    );

    -- Ronda 9, punto 1: registro de migraciones de DATOS (no de esquema) que
    -- tienen que correr UNA sola vez en la vida de una base — p.ej. un
    -- backfill. Antes de esto, backfillTaskReads() corría en cada arranque
    -- del servidor (ver migrationApplied/markMigrationApplied más abajo).
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS calendar_events (
      id ${idType},
      title TEXT NOT NULL,
      description TEXT,
      sucursal_id INTEGER REFERENCES sucursales(id) ON DELETE CASCADE,
      event_date TEXT NOT NULL,
      event_type TEXT NOT NULL DEFAULT 'otro' CHECK (event_type IN (
        'cumpleanos_cliente','avant_premiere','colegio_empresa','alquiler_sala',
        'reserva_aliado','show','feriado','no_laborable','otro'
      )),
      requires_maintenance INTEGER NOT NULL DEFAULT 0,
      maintenance_description TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now}
    );
  `);

  await migrateNewTaskColumns(isPg);
  await migrateNewUserColumns(isPg);
  await migrateUserRoles(isPg);
  await migrateNewAppSettingsColumns(isPg);
  await migrateNewAreaSucursalColumns(isPg);
  await migrateNewNotificationRecipientColumns(isPg);
  await migrateNewNotificationColumns(isPg);
  await migrateNewPersonalTaskColumns(isPg);
  await migrateObjectivesTables(isPg);
  await migrateObjectiveStatusColumn(isPg);
  await migrateMaintenanceEvaluationsTable(isPg);
  await migrateMaintenanceReportsColumns(isPg);
  await migrateMaintenanceReportImagesTable(isPg);
  await migrateUserRolesAddDirectora(isPg);
  await migrateSubtaskOwnership(isPg);
  await migrateObjectiveAssigneesTable(isPg);
  await migrateTaskObjectiveLink(isPg);
  await migrateSucursalDisplayOrder(isPg);
  await migrateObjectiveReviewsTable(isPg);
  await migrateTaskCommentImage(isPg);
  await migratePerformanceIndexes();
  await backfillTaskAssignees();
  await backfillDefaultSucursal();
  await ensureAppSettingsRow();
  const personalIds = await ensurePersonalPlaceholder();
  await migratePersonalTasksIntoTasks(personalIds);

  // ---------------------------------------------------------------------
  // Ronda 8
  // ---------------------------------------------------------------------
  await migrateTaskAssigneeViaSubtask(isPg);
  await migrateTaskReadsTable(isPg);
  await migrateRecurrenceV2Columns(isPg);
  await migrateRutinasTables(isPg);
  await migrateRonda8Indexes();

  // ---------------------------------------------------------------------
  // Ronda 13, Punto 1: antes de evaluar CUALQUIER migración de "una sola
  // vez", nos asegura que las que ya corrieron de verdad en producción
  // (antes de este fix) queden marcadas como aplicadas, para que el fix de
  // markMigrationApplied/db.js no las vuelva a correr una vez más en el
  // primer restart post-deploy. Tiene que ir ANTES de backfillTaskReads()
  // y cleanupFalseAssigneeTaskReads() -- las primeras migraciones
  // guardadas que se evalúan en este init().
  // ---------------------------------------------------------------------
  await preserveMigrationsThatAlreadyRanBeforeThisFix();

  await backfillTaskReads();
  await cleanupFalseAssigneeTaskReads();

  // ---------------------------------------------------------------------
  // Ronda 9
  // ---------------------------------------------------------------------
  // migrateTaskRutinaLink va DESPUÉS de migrateRutinasTables a propósito:
  // la columna nueva de tasks referencia rutina_instances(id), y en
  // Postgres un ALTER TABLE ... REFERENCES falla si la tabla referenciada
  // todavía no existe.
  await migrateTaskRutinaLink(isPg);
  await migrateNotificationTaskLink(isPg);
  await migrateRutinaTemplateSoftDelete(isPg);
  await migrateRonda9Indexes();
  await backfillRutinaTemplateOwnership();
  await migrateRutinaGenerationState();
  await migrateMustChangePassword(isPg);
  await backfillMustChangeSeedPassword();
  await fixRutinaTasksArea();
  await syncAssigneeIdWithTaskAssignees();
  await migrateDevolucionesTables(isPg);
  await migrateRonda10Indexes();

  // ---------------------------------------------------------------------
  // Ronda 11
  // ---------------------------------------------------------------------
  // deleteExistingAssignmentNotifications va ANTES de
  // cleanupInstancesOfDeletedRutinaTemplates a propósito: limpia de una
  // vez las notificaciones "Rutina asignada: ..." que puedan estar
  // referenciando (notifications.task_id) alguna de las tareas que la otra
  // migración está a punto de borrar -- aunque esa limpieza de tareas ya
  // es segura por su cuenta (ver deleteTasksSafely en routes/rutinas.js),
  // no tiene sentido dejar notificaciones de un tipo que ya no existe más
  // dando vueltas mientras tanto.
  await deleteExistingAssignmentNotifications();
  await cleanupInstancesOfDeletedRutinaTemplates();

  // ---------------------------------------------------------------------
  // Ajuste post-Ronda 11 (reportado después del deploy): tareas recurrentes
  // sin asignar apareciendo duplicadas en "Sin asignar".
  // ---------------------------------------------------------------------
  await deduplicateRecurrenceOccurrences();
  await addRecurrenceOccurrenceUniqueIndex();

  // ---------------------------------------------------------------------
  // Ronda 13, punto 3: la columna "Sin asignar" se sacó del tablero y la
  // generación de ocurrencias recurrentes ya nunca crea fechas pasadas (ver
  // routes/tasks.js), pero eso no limpia solo las ocurrencias VIEJAS que ya
  // habían quedado generadas en producción por el bug de antes. Esta
  // migración, de una sola vez, las revisa y decide qué hacer con cada una.
  // ---------------------------------------------------------------------
  await cleanupOrphanUnassignedRecurrenceOccurrences();

  // ---------------------------------------------------------------------
  // Ronda 14: dos niveles de asignación en Rutinas (supervisor a cargo,
  // separado de quién hace el trabajo de campo) + comentarios por
  // instancia + indicador de comentarios sin leer.
  // ---------------------------------------------------------------------
  await migrateRutinaSupervisorColumn(isPg);
  await migrateRutinaInstanceCommentsTable(isPg);
  await migrateRutinaInstanceReadsTable(isPg);

  // ---------------------------------------------------------------------
  // Ronda 15, punto 5: registro de auditoría — quién crea/edita/borra
  // usuarios, cambia contraseñas y exporta datos, con fecha e IP, visible
  // solo para admin_general (ver src/audit.js y routes/users.js/backup.js/
  // reports.js/devoluciones.js).
  // ---------------------------------------------------------------------
  await migrateAuditLogTable(isPg);

  // ---------------------------------------------------------------------
  // Ronda 16, puntos 2 y 3: tipo de objetivo (numérico diario / lista de
  // ítems), meta + unidad, valor numérico diario en el check-in, y la
  // tabla de ítems para el tipo "Lista".
  // ---------------------------------------------------------------------
  await migrateObjectiveTypeColumns(isPg);
  await migrateObjectiveItemsTable(isPg);

  // ---------------------------------------------------------------------
  // Ronda 17, punto 1: Ranking Mensual — Empleado del Mes.
  // ---------------------------------------------------------------------
  await migrateRankingTables(isPg);

  // ---------------------------------------------------------------------
  // Ronda 18: notificaciones filtradas por sucursal (punto 1), ranking
  // atómico/anulable (punto 2).
  // ---------------------------------------------------------------------
  await migrateRankingMovementVoidColumns(isPg);
  await fixRutinaTerminadaNotificationScope();
  await voidDuplicateRankingMovements();

  // ---------------------------------------------------------------------
  // Ronda 19: evaluación de Ranking por checklist (catálogo de ítems con
  // puntos predefinidos, en vez de cargar puntos sueltos a mano).
  // ---------------------------------------------------------------------
  await migrateRankingChecklistTables(isPg);
  await seedRankingChecklistCatalog();

  // ---------------------------------------------------------------------
  // Ronda 20: objetivo "Promedio diario" (percápita), 4 niveles de meta
  // (base/meta/buena/destacada) y comentarios en objetivos.
  // ---------------------------------------------------------------------
  await migrateObjectiveGoalLevelsColumns(isPg);
  await migrateObjectiveDailyValuesTable(isPg);
  await migrateObjectiveCommentsTables(isPg);
  await convertPercapObjectiveToPromedioDiario();
  await reportSuspiciousObjectiveTargets();

  // ---------------------------------------------------------------------
  // Ronda 21: nombre/apellido de usuarios, notificaciones solo de
  // Newsletter/Calendario, historial de estados de Mantenimiento, áreas de
  // Operaciones, Controles periódicos y Procedimientos. Todo aditivo, ver
  // src/schema_ronda21.js.
  // ---------------------------------------------------------------------
  await require('./schema_ronda21').run(isPg);
  // Ronda 22: sesiones persistidas, Controles (fecha de fabricación,
  // duplicados, vencimientos), respuestas a notificaciones y Rutinas
  // reprogramadas. Ver src/schema_ronda22.js.
  await require('./schema_ronda22').run(isPg);
  // Ronda 23: ranking de supervisores (ranking_type), autor de ítems de
  // lista, respuestas anidadas en objetivos y preferencias por usuario.
  // Ver src/schema_ronda23.js.
  await require('./schema_ronda23').run(isPg);
  // Módulo Concesiones (Ronda C1): tablas conc_*, equivalencias de código de
  // sucursal y modo de cálculo por defecto. Ver src/schema_concesiones.js.
  await require('./schema_concesiones').run(isPg);
  // Módulo Proyección: rol Proyeccionista (CHECK de users.role), tablas
  // proy_* y salas iniciales de cada complejo. Ver src/schema_proyeccion.js.
  await require('./schema_proyeccion').run(isPg);
  // Módulo Inventario: tablas inv_* y planillas iniciales de cada complejo.
  // Ver src/schema_inventario.js.
  await require('./schema_inventario').run(isPg);
  // Ajustes de diciembre 2026: rutinas por número de día, nombre de servidor
  // de Proyección e índices de rendimiento. Ver src/schema_ajustes_dic2026.js.
  await require('./schema_ajustes_dic2026').run(isPg);
  // Inventario: transferencias, productos por planilla y catálogo.
  // Proyección: Carga de DCP. Ver src/schema_transferencias_dcp.js.
  await require('./schema_transferencias_dcp').run(isPg);
  // Ronda Novedades: días de aviso de vencimientos (inv_config) y la
  // sección Novedades (muro de la intranet). Ver src/schema_novedades.js.
  await require('./schema_novedades').run(isPg);
  // El orden fijo de sucursales se recalcula al final también: en una base
  // nueva, seed.js crea las sucursales DESPUÉS de la primera llamada a
  // migrateSucursalDisplayOrder, y quedaban todas con 999 hasta el
  // siguiente reinicio.
  await migrateSucursalDisplayOrder(isPg);
}

// Agrega columnas nuevas a "tasks" si vienen de una versión anterior de la
// app (bases ya existentes en Supabase u otro Postgres, o un data/cine.db
// viejo). Es seguro correrlo siempre: si la columna ya existe, no hace nada.
async function columnExists(table, column, isPg) {
  // Misma respuesta que antes, con memoria para no repetir la consulta (ver schema_cache.js).
  return require('./schema_cache').columnExists(table, column, isPg);
}

async function migrateNewTaskColumns(isPg) {
  const newColumns = [
    { name: 'priority', ddl: "TEXT NOT NULL DEFAULT 'media'" },
    { name: 'shift', ddl: 'TEXT' },
    { name: 'sucursal_id', ddl: 'INTEGER REFERENCES sucursales(id)' },
    { name: 'recurrence_freq', ddl: 'TEXT' },
    { name: 'recurrence_weekdays', ddl: 'TEXT' },
    { name: 'recurrence_until', ddl: 'TEXT' },
    { name: 'recurrence_root_id', ddl: 'INTEGER REFERENCES tasks(id)' },
    { name: 'source', ddl: 'TEXT' },
    { name: 'is_personal', ddl: 'INTEGER NOT NULL DEFAULT 0' },
    { name: 'owner_id', ddl: 'INTEGER REFERENCES users(id)' },
  ];

  for (const col of newColumns) {
    if (!(await columnExists('tasks', col.name, isPg))) {
      await db.exec(`ALTER TABLE tasks ADD COLUMN ${col.name} ${col.ddl}`);
    }
  }
}

// Ronda 9, punto 2: vínculo tarea <-> instancia de rutina de tipo "staff".
// Cuando se asigna una instancia de rutina de responsable "Staff" se crea
// (una sola vez) una tarea de Operaciones vinculada acá — a partir de ese
// momento, Staff ya no interactúa con la pantalla de Rutinas ni con su API
// (eso queda exclusivo de Gerencia/Supervisor): hace su trabajo de campo
// con la tarea, como cualquier otra, y la sincronización bidireccional
// (ver routes/rutinas.js y routes/tasks.js) mantiene a las dos en el mismo
// estado. NULL para cualquier tarea común, y también para una instancia de
// responsable "Supervisor" (esas nunca generan tarea).
async function migrateTaskRutinaLink(isPg) {
  if (!(await columnExists('tasks', 'rutina_instance_id', isPg))) {
    await db.exec('ALTER TABLE tasks ADD COLUMN rutina_instance_id INTEGER REFERENCES rutina_instances(id)');
  }
}

// Ronda 9, punto 2: para que "la notificación de asignación abre esa
// tarea" (pedido explícito), la notificación necesita poder referenciar
// una tarea — no existía ningún vínculo de ese tipo en notifications
// (siempre fueron solo título/cuerpo). NULL para cualquier notificación
// que no apunte a una tarea (la gran mayoría).
async function migrateNotificationTaskLink(isPg) {
  if (!(await columnExists('notifications', 'task_id', isPg))) {
    await db.exec('ALTER TABLE notifications ADD COLUMN task_id INTEGER REFERENCES tasks(id)');
  }
}

// failed_attempts/locked_until: para el bloqueo temporal de login por
// intentos fallidos (ver routes/auth.js). birth_date: fecha de nacimiento,
// para generar automáticamente el evento de cumpleaños en el Calendario.
async function migrateNewUserColumns(isPg) {
  const newColumns = [
    { name: 'failed_attempts', ddl: 'INTEGER NOT NULL DEFAULT 0' },
    { name: 'locked_until', ddl: 'TEXT' },
    { name: 'birth_date', ddl: 'TEXT' },
  ];
  for (const col of newColumns) {
    if (!(await columnExists('users', col.name, isPg))) {
      await db.exec(`ALTER TABLE users ADD COLUMN ${col.name} ${col.ddl}`);
    }
  }
}

// Pasa del modelo viejo de 3 roles (gerente/supervisor/staff) al nuevo de
// 6 roles (admin_general/gerente_mantenimiento/gerente_operaciones/
// supervisor/staff_operaciones/staff_mantenimiento), traduciendo las
// cuentas existentes: "gerente" -> "admin_general" (conserva TODO el
// acceso que ya tenía), "staff" -> "staff_operaciones" (conserva el mismo
// acceso a Operaciones que ya tenía). "supervisor" no cambia de nombre.
// Se detecta solo si hace falta migrar (idempotente): si ya no queda
// ninguna cuenta con los roles viejos, no hace nada.
const NEW_ROLES = [
  'admin_general', 'gerente_mantenimiento', 'gerente_operaciones',
  'supervisor', 'staff_operaciones', 'staff_mantenimiento',
];
async function roleCheckAllowsNewRoles(isPg) {
  // Mira la definición real del CHECK de la columna "role" (no las filas:
  // una tabla vieja recién creada y todavía sin usuarios también necesita
  // que se le actualice el CHECK).
  if (isPg) {
    const row = await db.get(
      `SELECT cc.check_clause AS def FROM information_schema.check_constraints cc
       JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = cc.constraint_name
       WHERE ccu.table_name = 'users' AND ccu.column_name = 'role'`
    );
    return !!(row && row.def && row.def.includes('admin_general'));
  }
  const row = await db.get(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'`);
  return !!(row && row.sql && row.sql.includes('admin_general'));
}

async function migrateUserRoles(isPg) {
  if (await roleCheckAllowsNewRoles(isPg)) return;

  if (isPg) {
    // Postgres permite sacar y poner el CHECK directamente, sin tocar filas.
    await db.exec('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check');
    await db.run(`UPDATE users SET role = 'admin_general' WHERE role = 'gerente'`);
    await db.run(`UPDATE users SET role = 'staff_operaciones' WHERE role = 'staff'`);
    await db.exec(`ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN (${NEW_ROLES.map((r) => `'${r}'`).join(',')}))`);
  } else {
    // SQLite no permite modificar un CHECK con ALTER TABLE: se reconstruye
    // la tabla (patrón estándar de SQLite), conservando los mismos ids
    // para que ninguna referencia existente (tareas, comentarios, fotos,
    // notificaciones, mantenimiento, etc.) se rompa.
    await db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN (${NEW_ROLES.map((r) => `'${r}'`).join(',')})),
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now')),
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT
      );
      INSERT INTO users_new (id, name, username, password_hash, role, active, created_at, failed_attempts, locked_until)
        SELECT id, name, username, password_hash,
          CASE role WHEN 'gerente' THEN 'admin_general' WHEN 'staff' THEN 'staff_operaciones' ELSE role END,
          active, created_at, failed_attempts, locked_until
        FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
      PRAGMA foreign_keys = ON;
    `);
  }
}

// marca de agua para la landing (login): misma lógica que el logo, en
// una columna aparte para poder cambiarlas por separado.
async function migrateNewAppSettingsColumns(isPg) {
  if (!(await columnExists('app_settings', 'watermark_data_url', isPg))) {
    await db.exec('ALTER TABLE app_settings ADD COLUMN watermark_data_url TEXT');
  }
}

// "is_system": marca la Área y Sucursal reservadas para tareas personales
// (Mi Tablero). Se ocultan de los listados normales (admin, tabs de
// tableros) para no confundir a nadie.
async function migrateNewAreaSucursalColumns(isPg) {
  if (!(await columnExists('areas', 'is_system', isPg))) {
    await db.exec('ALTER TABLE areas ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0');
  }
  if (!(await columnExists('sucursales', 'is_system', isPg))) {
    await db.exec('ALTER TABLE sucursales ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0');
  }
}

// "reaction": 👍/👎 del Staff a una notificación (en vez de responder por texto).
async function migrateNewNotificationRecipientColumns(isPg) {
  if (!(await columnExists('notification_recipients', 'reaction', isPg))) {
    await db.exec('ALTER TABLE notification_recipients ADD COLUMN reaction TEXT');
  }
}

// "related_event_id": para que una notificación de "evento requiere
// mantenimiento" (ver routes/calendar_events.js) pueda enlazar al detalle
// completo del evento del Calendario, en vez de mostrar solo el texto
// genérico. Se agrega por ALTER (no en el CREATE TABLE de más arriba)
// porque calendar_events se define más abajo en este mismo script: en
// Postgres el CREATE TABLE de notifications se ejecutaría antes de que
// exista la tabla referenciada.
async function migrateNewNotificationColumns(isPg) {
  if (!(await columnExists('notifications', 'related_event_id', isPg))) {
    await db.exec('ALTER TABLE notifications ADD COLUMN related_event_id INTEGER REFERENCES calendar_events(id) ON DELETE SET NULL');
  }
  // Ronda 18, punto 1: "sucursal_id" -- para que un aviso atado a una
  // sucursal puntual (hoy: "Rutina terminada, pendiente de validar") quede
  // registrado de qué sucursal es, y así se pueda auditar/depurar a quién
  // le llegó y con qué filtro (ver fixRutinaTerminadaNotificationScope,
  // más abajo, que la usa para la limpieza de este mismo cambio) sin tener
  // que adivinarlo parseando el título/cuerpo del aviso. Opcional (NULL):
  // no todos los tipos de aviso están atados a una sucursal (ej. "Te
  // enviaron una notificación" manual, o un evento de Mantenimiento que
  // puede no tener sucursal puntual).
  if (!(await columnExists('notifications', 'sucursal_id', isPg))) {
    await db.exec('ALTER TABLE notifications ADD COLUMN sucursal_id INTEGER REFERENCES sucursales(id)');
  }
}

// ---------------------------------------------------------------------
// Objetivos individuales (nueva lógica jerárquica, ADITIVA a la existente
// de percap/sub-objetivos por período, que sigue igual y solo la edita
// Admin): Gerente de Operaciones -> Supervisores, Supervisor -> Staff de
// Operaciones. Cada objetivo tiene checklist de subtareas, imágenes, un
// link externo opcional ("Visualizar en") y seguimiento diario
// (observación + foto) que va calculando el progreso.
// ---------------------------------------------------------------------
async function migrateObjectivesTables(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";

  await db.exec(`
    CREATE TABLE IF NOT EXISTS personal_objectives (
      id ${idType},
      title TEXT NOT NULL,
      description TEXT,
      start_date TEXT,
      end_date TEXT,
      assigned_to INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      external_link TEXT,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS personal_objective_images (
      id ${idType},
      objective_id INTEGER NOT NULL REFERENCES personal_objectives(id) ON DELETE CASCADE,
      data_url TEXT NOT NULL,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS personal_objective_subtasks (
      id ${idType},
      objective_id INTEGER NOT NULL REFERENCES personal_objectives(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS personal_objective_checkins (
      id ${idType},
      objective_id INTEGER NOT NULL REFERENCES personal_objectives(id) ON DELETE CASCADE,
      note TEXT NOT NULL,
      photo_data_url TEXT,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS staff_evaluations (
      id ${idType},
      staff_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      evaluated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      period_label TEXT NOT NULL,
      score REAL NOT NULL,
      notes TEXT,
      created_at ${ts} DEFAULT ${now}
    );
  `);
}

// "status": estado explícito del objetivo individual (ronda 4, sección 18),
// independiente del progreso por check-ins. PENDIENTE/EN_PROCESO/FINALIZADO;
// "sin cumplir" (sección 19) se calcula al vuelo (fecha de fin vencida sin
// llegar a finalizado), no se guarda como estado propio.
async function migrateObjectiveStatusColumn(isPg) {
  if (!(await columnExists('personal_objectives', 'status', isPg))) {
    await db.exec("ALTER TABLE personal_objectives ADD COLUMN status TEXT NOT NULL DEFAULT 'pendiente'");
  }
}

// Evaluaciones de Mantenimiento (ronda 4, secciones 29-33): a diferencia de
// las evaluaciones de Objetivos (que reutilizan tablas existentes), esta es
// una funcionalidad nueva sin tabla previa. Se relaciona con la tarea de
// mantenimiento finalizada (maintenance_report_id) para poder rastrearla
// desde ahí, con el Staff evaluado, quien evalúa, el área (de la lista de
// evaluación, distinta de MAINT_AREAS) y la fecha (created_at).
async function migrateMaintenanceEvaluationsTable(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";
  await db.exec(`
    CREATE TABLE IF NOT EXISTS maintenance_evaluations (
      id ${idType},
      maintenance_report_id INTEGER REFERENCES maintenance_reports(id) ON DELETE CASCADE,
      staff_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      evaluated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      area TEXT NOT NULL,
      diagnostico REAL NOT NULL,
      calidad REAL NOT NULL,
      orden REAL NOT NULL,
      limpieza REAL NOT NULL,
      materiales REAL NOT NULL,
      seguridad REAL NOT NULL,
      tiempo REAL NOT NULL,
      resultado REAL NOT NULL,
      documentacion REAL NOT NULL,
      notes TEXT,
      created_at ${ts} DEFAULT ${now}
    );
  `);
}

// Ronda 5: columnas nuevas de maintenance_reports.
//  - request_token: para el bloqueo REAL de tareas duplicadas (sección 4).
//    El frontend genera un token nuevo cada vez que se abre el formulario
//    y lo manda en el POST; si llega dos veces (doble click antes de que
//    la primera respuesta vuelva), el índice UNIQUE de abajo hace que la
//    segunda inserción falle y el backend devuelve la tarea YA creada en
//    vez de crear una segunda — no es una pantalla que "oculta el botón",
//    es imposible crear dos filas con el mismo token.
//  - completion_photo_data_url: foto obligatoria al finalizar (sección 9),
//    columna aparte de photo_data_url (que es la foto inicial del
//    problema) para no mezclar ambos momentos.
async function migrateMaintenanceReportsColumns(isPg) {
  const newColumns = [
    { name: 'request_token', ddl: 'TEXT' },
    { name: 'completion_photo_data_url', ddl: 'TEXT' },
    // Sección 13: marca una tarea cargada por Staff de Mantenimiento para
    // registrar trabajo propio ya realizado (vía /api/maintenance/self-report),
    // distinta de una observación cargada por gerencia. Sirve para
    // reportes/auditoría; los permisos de ESE endpoint no dependen de esta
    // columna (están fijados en el código del endpoint), es solo un dato.
    { name: 'self_reported', ddl: 'INTEGER NOT NULL DEFAULT 0' },
  ];
  for (const col of newColumns) {
    if (!(await columnExists('maintenance_reports', col.name, isPg))) {
      await db.exec(`ALTER TABLE maintenance_reports ADD COLUMN ${col.name} ${col.ddl}`);
    }
  }
  // Único salvo NULL (sucursales/reportes viejos no tienen request_token).
  // IF NOT EXISTS hace que correrlo de nuevo en cada arranque no rompa nada.
  await db.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS maintenance_reports_request_token_uidx
     ON maintenance_reports(request_token) WHERE request_token IS NOT NULL`
  );
}

// Ronda 5, secciones 2-3: fotos múltiples (varias a la vez y agregadas
// después de creada la tarea), tanto para la foto inicial del problema
// como para la(s) foto(s) de finalización — mismo patrón ya usado para
// task_images/personal_objective_images. "kind" distingue el momento
// ('inicial' | 'finalizacion') sin necesitar dos tablas. photo_data_url y
// completion_photo_data_url en maintenance_reports se conservan (no se
// borran) como "foto de portada" de cada momento, para no romper nada que
// ya las use (miniaturas de listado, tarjetas de Staff); esta tabla nueva
// es la fuente para la GALERÍA completa.
async function migrateMaintenanceReportImagesTable(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";
  await db.exec(`
    CREATE TABLE IF NOT EXISTS maintenance_report_images (
      id ${idType},
      maintenance_report_id INTEGER NOT NULL REFERENCES maintenance_reports(id) ON DELETE CASCADE,
      data_url TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'inicial' CHECK (kind IN ('inicial','finalizacion')),
      uploaded_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now}
    );
  `);
}

// ---------------------------------------------------------------------
// Ronda 6
// ---------------------------------------------------------------------

// Sección 5: agrega el rol "Directora de Operaciones" (mismos permisos que
// Administrador General, ver src/roles.js) a la lista permitida por el
// CHECK de users.role. Mismo patrón que migrateUserRoles de más arriba:
// SQLite no permite modificar un CHECK existente con ALTER TABLE, así que
// hay que reconstruir la tabla conservando todas las columnas actuales
// (incluida birth_date, que no existía todavía cuando se escribió
// migrateUserRoles). Postgres sí permite sacar y poner el CHECK directo.
const ROLES_WITH_DIRECTORA = [
  'admin_general', 'gerente_mantenimiento', 'gerente_operaciones',
  'supervisor', 'staff_operaciones', 'staff_mantenimiento', 'directora_operaciones',
];
async function roleCheckAllowsDirectora(isPg) {
  if (isPg) {
    const row = await db.get(
      `SELECT cc.check_clause AS def FROM information_schema.check_constraints cc
       JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = cc.constraint_name
       WHERE ccu.table_name = 'users' AND ccu.column_name = 'role'`
    );
    return !!(row && row.def && row.def.includes('directora_operaciones'));
  }
  const row = await db.get(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'`);
  return !!(row && row.sql && row.sql.includes('directora_operaciones'));
}
async function migrateUserRolesAddDirectora(isPg) {
  if (await roleCheckAllowsDirectora(isPg)) return;
  if (isPg) {
    await db.exec('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check');
    await db.exec(`ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN (${ROLES_WITH_DIRECTORA.map((r) => `'${r}'`).join(',')}))`);
  } else {
    await db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN (${ROLES_WITH_DIRECTORA.map((r) => `'${r}'`).join(',')})),
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now')),
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        birth_date TEXT
      );
      INSERT INTO users_new (id, name, username, password_hash, role, active, created_at, failed_attempts, locked_until, birth_date)
        SELECT id, name, username, password_hash, role, active, created_at, failed_attempts, locked_until, birth_date FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
      PRAGMA foreign_keys = ON;
    `);
  }
}

// Secciones 10/11/20: las subtareas de Operaciones ahora necesitan saber
// quién las creó (para que un Supervisor solo pueda borrar las que creó él
// mismo, sección 20.3) y a quién fueron delegadas (para que el control de
// progreso de esa subtarea le corresponda a su propio responsable, sección
// 11). Para las subtareas que ya existían (sin forma de saber quién las
// creó de verdad, nunca se registró), se les asigna como creador el mismo
// creador de la tarea principal — es la mejor aproximación disponible sin
// inventar un dato que no existía, y se documenta acá y en el informe final.
async function migrateSubtaskOwnership(isPg) {
  if (!(await columnExists('subtasks', 'created_by', isPg))) {
    await db.exec('ALTER TABLE subtasks ADD COLUMN created_by INTEGER REFERENCES users(id)');
  }
  if (!(await columnExists('subtasks', 'assigned_to', isPg))) {
    await db.exec('ALTER TABLE subtasks ADD COLUMN assigned_to INTEGER REFERENCES users(id)');
  }
  await db.run(`
    UPDATE subtasks SET created_by = (
      SELECT t.created_by FROM tasks t WHERE t.id = subtasks.task_id
    ) WHERE created_by IS NULL
  `);
}

// Ronda 7, punto 9: un comentario de tarea ahora puede llevar una foto
// adjunta además del texto (Supervisor y Staff, los mismos roles que ya
// podían comentar). Columna nueva y nullable, igual que el resto de las
// fotos de la app (base64 en texto) — los comentarios de solo texto que ya
// existen quedan con esta columna en NULL y se siguen viendo exactamente
// igual (ver POST /api/tasks/:id/comments y renderComments en task-detail.js).
async function migrateTaskCommentImage(isPg) {
  if (!(await columnExists('task_comments', 'image_data_url', isPg))) {
    await db.exec('ALTER TABLE task_comments ADD COLUMN image_data_url TEXT');
  }
}

// Sección 13: un objetivo individual ahora puede tener varios usuarios
// asignados (antes, una sola columna assigned_to). En vez de migrar/romper
// esa columna (la sigue usando el resto del sistema — notificaciones,
// permisos existentes, reportes — como "el asignador" o el asignado
// original), se agrega una tabla puente ADITIVA con TODOS los asignados
// (incluido el que ya estaba en assigned_to, para no perder objetivos
// existentes), y el backend pasa a usarla como fuente de verdad para "a
// quién está asignado este objetivo". assigned_to se sigue completando con
// el PRIMER asignado elegido, solo por compatibilidad hacia atrás.
async function migrateObjectiveAssigneesTable(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  await db.exec(`
    CREATE TABLE IF NOT EXISTS personal_objective_assignees (
      id ${idType},
      objective_id INTEGER NOT NULL REFERENCES personal_objectives(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  await db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS personal_objective_assignees_uidx
    ON personal_objective_assignees(objective_id, user_id)
  `);
  // Backfill: todo objetivo existente que todavía no tenga ninguna fila en
  // la tabla puente recibe la de su assigned_to original (idempotente: si
  // ya se corrió antes, no inserta de nuevo).
  const pending = await db.all(
    `SELECT id, assigned_to FROM personal_objectives
     WHERE assigned_to IS NOT NULL
       AND id NOT IN (SELECT objective_id FROM personal_objective_assignees)`
  );
  for (const o of pending) {
    await db.run('INSERT INTO personal_objective_assignees (objective_id, user_id) VALUES (?, ?)', [o.id, o.assigned_to]);
  }
}

// Sección 14: una tarea de Operaciones puede nacer DENTRO de un objetivo
// (vinculada a él) para que se vea y se trabaje desde ambos lugares sin
// crear dos registros para lo mismo.
async function migrateTaskObjectiveLink(isPg) {
  if (!(await columnExists('tasks', 'objective_id', isPg))) {
    await db.exec('ALTER TABLE tasks ADD COLUMN objective_id INTEGER REFERENCES personal_objectives(id) ON DELETE SET NULL');
  }
}

// Sección 9: orden fijo de sucursales en el tablero de Operaciones (no
// alfabético). display_order es el mecanismo centralizado: las 5
// sucursales nombradas en el pedido reciben el orden pedido; cualquier
// sucursal nueva o con otro nombre (no prevista en la lista) se agrega al
// final, ordenada alfabéticamente entre sí, para no perder ninguna.
const SUCURSAL_ORDER = ['Alto Verde', 'Ruta 20', 'Alta Gracia', 'Salsipuedes', '60 Cuadras'];
async function migrateSucursalDisplayOrder(isPg) {
  if (!(await columnExists('sucursales', 'display_order', isPg))) {
    await db.exec('ALTER TABLE sucursales ADD COLUMN display_order INTEGER NOT NULL DEFAULT 999');
  }
  const rows = await db.all('SELECT id, name, display_order FROM sucursales');
  for (const r of rows) {
    const idx = SUCURSAL_ORDER.findIndex((n) => n.toLowerCase() === String(r.name).trim().toLowerCase());
    const order = idx === -1 ? 999 : idx;
    // Solo se escribe si cambió (antes se reescribía cada sucursal en cada arranque).
    if (Number(r.display_order) === order) continue;
    await db.run('UPDATE sucursales SET display_order = ? WHERE id = ?', [order, r.id]);
  }
}

// Sección 16: evaluar un objetivo YA EXISTENTE (finalizado, o vencido sin
// cumplir aunque siga abierto) — distinto de evaluar a una PERSONA (tabla
// "evaluations"/"staff_evaluations", flujo "Nueva evaluación" que queda
// intacto y sin mezclarse con esto). Es una tabla nueva y propia: una
// evaluación del objetivo en sí (qué tan bien se cumplió), no del
// desempeño general de quien lo tenía asignado.
async function migrateObjectiveReviewsTable(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMPTZ' : 'TEXT';
  const now = isPg ? 'now()' : "(datetime('now'))";
  await db.exec(`
    CREATE TABLE IF NOT EXISTS personal_objective_reviews (
      id ${idType},
      objective_id INTEGER NOT NULL REFERENCES personal_objectives(id) ON DELETE CASCADE,
      reviewed_by INTEGER REFERENCES users(id),
      score INTEGER NOT NULL,
      notes TEXT,
      created_at ${ts} DEFAULT ${now}
    );
  `);
}

// Ronda 5, sección 15 (rendimiento): hasta ahora NINGUNA tabla tenía un
// índice propio además de su clave primaria/UNIQUE — toda consulta que
// filtra por sucursal, asignado, estado, área, etc. (las que más se usan:
// tableros, listado de Mantenimiento, "mis tareas") hacía un recorrido
// completo de la tabla. Son todas idempotentes (CREATE INDEX IF NOT
// EXISTS), así que correrlas en cada arranque no tiene costo.
async function migratePerformanceIndexes() {
  await db.exec(`
    CREATE INDEX IF NOT EXISTS tasks_area_id_idx ON tasks(area_id);
    CREATE INDEX IF NOT EXISTS tasks_sucursal_id_idx ON tasks(sucursal_id);
    CREATE INDEX IF NOT EXISTS tasks_assignee_id_idx ON tasks(assignee_id);
    CREATE INDEX IF NOT EXISTS tasks_status_idx ON tasks(status);
    CREATE INDEX IF NOT EXISTS tasks_owner_id_idx ON tasks(owner_id);
    CREATE INDEX IF NOT EXISTS task_assignees_user_id_idx ON task_assignees(user_id);
    CREATE INDEX IF NOT EXISTS maintenance_reports_sucursal_id_idx ON maintenance_reports(sucursal_id);
    CREATE INDEX IF NOT EXISTS maintenance_reports_assigned_to_idx ON maintenance_reports(assigned_to);
    CREATE INDEX IF NOT EXISTS maintenance_reports_status_idx ON maintenance_reports(status);
    CREATE INDEX IF NOT EXISTS maintenance_reports_created_by_idx ON maintenance_reports(created_by);
    CREATE INDEX IF NOT EXISTS maintenance_report_images_report_id_idx ON maintenance_report_images(maintenance_report_id);
    CREATE INDEX IF NOT EXISTS notification_recipients_user_id_idx ON notification_recipients(user_id);
    CREATE INDEX IF NOT EXISTS personal_objectives_assigned_to_idx ON personal_objectives(assigned_to);
    CREATE INDEX IF NOT EXISTS staff_evaluations_staff_id_idx ON staff_evaluations(staff_id);
    CREATE INDEX IF NOT EXISTS maintenance_evaluations_report_id_idx ON maintenance_evaluations(maintenance_report_id);
    CREATE INDEX IF NOT EXISTS tasks_objective_id_idx ON tasks(objective_id);
    CREATE INDEX IF NOT EXISTS subtasks_created_by_idx ON subtasks(created_by);
    CREATE INDEX IF NOT EXISTS subtasks_assigned_to_idx ON subtasks(assigned_to);
    CREATE INDEX IF NOT EXISTS personal_objective_assignees_user_id_idx ON personal_objective_assignees(user_id);
    CREATE INDEX IF NOT EXISTS sucursales_display_order_idx ON sucursales(display_order);
    CREATE INDEX IF NOT EXISTS personal_objective_reviews_objective_id_idx ON personal_objective_reviews(objective_id);
  `);
}

// "migrated": para no volver a copiar una tarea personal vieja dos veces.
async function migrateNewPersonalTaskColumns(isPg) {
  if (!(await columnExists('personal_tasks', 'migrated', isPg))) {
    await db.exec('ALTER TABLE personal_tasks ADD COLUMN migrated INTEGER NOT NULL DEFAULT 0');
  }
}

// Las tareas creadas antes de la multi-asignación tienen su persona en
// tasks.assignee_id. Las copiamos a task_assignees una sola vez (si ya
// están copiadas, no duplica nada).
async function backfillTaskAssignees() {
  const pending = await db.all(
    `SELECT id, assignee_id FROM tasks
     WHERE assignee_id IS NOT NULL
       AND id NOT IN (SELECT task_id FROM task_assignees)`
  );
  for (const t of pending) {
    await db.run(
      `INSERT INTO task_assignees (task_id, user_id) VALUES (?, ?)`,
      [t.id, t.assignee_id]
    );
  }
}

// Las tareas y usuarios creados antes de que existieran las Sucursales
// quedan asignados a "Ruta 20" (la sucursal original) para no perder nada
// ni romper el acceso de nadie.
async function backfillDefaultSucursal() {
  let ruta20 = await db.get('SELECT * FROM sucursales WHERE name = ?', ['Ruta 20']);
  if (!ruta20) {
    const r = await db.run('INSERT INTO sucursales (name) VALUES (?)', ['Ruta 20']);
    ruta20 = { id: r.lastInsertRowid };
  }
  await db.run('UPDATE tasks SET sucursal_id = ? WHERE sucursal_id IS NULL', [ruta20.id]);

  const usersWithoutSucursal = await db.all(
    `SELECT id FROM users WHERE id NOT IN (SELECT user_id FROM user_sucursales)`
  );
  for (const u of usersWithoutSucursal) {
    await db.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [u.id, ruta20.id]);
  }
}

async function ensureAppSettingsRow() {
  const row = await db.get('SELECT * FROM app_settings WHERE id = 1');
  if (!row) {
    await db.run('INSERT INTO app_settings (id, logo_data_url) VALUES (1, NULL)');
  }
}

const PERSONAL_PLACEHOLDER_NAME = '— Personal (uso interno) —';

// Las tareas personales (Mi Tablero) reutilizan la tabla "tasks" para tener
// el mismo formulario/lógica que las tareas normales (fotos, subtareas,
// fuente, etc.), pero no pertenecen a ninguna Área/Sucursal real: son
// privadas de cada usuario. Como area_id es NOT NULL, se les asigna una
// Área y Sucursal "placeholder" ocultas (is_system = 1), que nunca se
// muestran en Administración ni en las pestañas del tablero, y que jamás
// se usan para calcular permisos (canAccessTask trata is_personal aparte).
async function ensurePersonalPlaceholder() {
  let area = await db.get('SELECT * FROM areas WHERE name = ?', [PERSONAL_PLACEHOLDER_NAME]);
  if (!area) {
    const r = await db.run('INSERT INTO areas (name, is_system) VALUES (?, 1)', [PERSONAL_PLACEHOLDER_NAME]);
    area = { id: r.lastInsertRowid };
  } else if (!area.is_system) {
    await db.run('UPDATE areas SET is_system = 1 WHERE id = ?', [area.id]);
  }
  let sucursal = await db.get('SELECT * FROM sucursales WHERE name = ?', [PERSONAL_PLACEHOLDER_NAME]);
  if (!sucursal) {
    const r = await db.run('INSERT INTO sucursales (name, is_system) VALUES (?, 1)', [PERSONAL_PLACEHOLDER_NAME]);
    sucursal = { id: r.lastInsertRowid };
  } else if (!sucursal.is_system) {
    await db.run('UPDATE sucursales SET is_system = 1 WHERE id = ?', [sucursal.id]);
  }
  return { areaId: area.id, sucursalId: sucursal.id };
}

// Copia, una sola vez, las tareas de la vieja tabla "personal_tasks" a la
// tabla "tasks" (marcadas is_personal=1, con dueño = owner_id) para que
// pasen a usar el mismo formulario/funcionalidad completa que el resto de
// las tareas. La tabla vieja NO se borra (por las dudas), solo se marca
// cada fila como "migrated" para no duplicarla en el próximo arranque.
async function migratePersonalTasksIntoTasks({ areaId, sucursalId }) {
  const pending = await db.all('SELECT * FROM personal_tasks WHERE migrated = 0');
  for (const t of pending) {
    await db.run(
      `INSERT INTO tasks (area_id, sucursal_id, title, description, due_date, status, created_by, is_personal, owner_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [areaId, sucursalId, t.title, t.description, t.due_date, t.status, t.user_id, t.user_id]
    );
    await db.run('UPDATE personal_tasks SET migrated = 1 WHERE id = ?', [t.id]);
  }
}

// ---------------------------------------------------------------------
// Ronda 8
// ---------------------------------------------------------------------

// Punto A1: distingue si una fila de task_assignees se agregó de forma
// DIRECTA (alguien con gestión puso a esa persona en "Asignados", o la
// delegación de la tarea COMPLETA) de si se agregó SOLO como efecto
// colateral de delegarle una subtarea (ensureAssignee, Ronda 7 punto 8).
// Hace falta para poder sacarla de la tarea principal cuando esa subtarea
// se borra o se redelega, sin tocar a nadie que de verdad fue asignado a
// propósito. Las filas que ya existían quedan en 0 (directas) por default:
// es la mejor aproximación posible sin inventar un historial que no existía
// (mismo criterio que ya usa migrateSubtaskOwnership más arriba).
async function migrateTaskAssigneeViaSubtask(isPg) {
  if (!(await columnExists('task_assignees', 'via_subtask', isPg))) {
    await db.exec('ALTER TABLE task_assignees ADD COLUMN via_subtask INTEGER NOT NULL DEFAULT 0');
  }
}

// Puntos A2/A3: "leída" por usuario (read_at = la primera vez que la abrió,
// para mostrarle a quien creó/asignó la tarea quién la leyó y cuándo) y
// "última vez que la abrió" (last_opened_at, que se actualiza en CADA
// apertura) — esta segunda columna es la que decide si hay comentarios
// nuevos sin leer (cualquier comentario posterior a la última apertura de
// ESE usuario cuenta como "sin leer" para él).
async function migrateTaskReadsTable(isPg) {
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  await db.exec(`
    CREATE TABLE IF NOT EXISTS task_reads (
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      read_at ${ts},
      last_opened_at ${ts},
      PRIMARY KEY (task_id, user_id)
    );
  `);
}

// Punto A4: columnas nuevas para los modos de recurrencia que se agregan
// esta ronda (antes solo existían diaria/semanal/mensual-por-día/anual).
//  - recurrence_month_mode: 'dia' (el día del mes de siempre, es el default
//    si la tarea ya tenía mensual) | 'nth_weekday' ("primer/último X del
//    mes", nuevo).
//  - recurrence_weekday / recurrence_week_ordinal: para 'nth_weekday'
//    (0=domingo..6=sábado; ordinal 1..4 = esa semana del mes, -1 = última).
//  - recurrence_copy_assignees: si al generar una ocurrencia nueva se
//    copian los asignados actuales de la tarea (0 = no, que pasa a ser el
//    comportamiento por default pedido esta ronda; antes siempre se
//    copiaban, sin que hubiera manera de elegir).
async function migrateRecurrenceV2Columns(isPg) {
  const newColumns = [
    { name: 'recurrence_month_mode', ddl: "TEXT DEFAULT 'dia'" },
    { name: 'recurrence_weekday', ddl: 'INTEGER' },
    { name: 'recurrence_week_ordinal', ddl: 'INTEGER' },
    { name: 'recurrence_copy_assignees', ddl: 'INTEGER NOT NULL DEFAULT 0' },
  ];
  for (const col of newColumns) {
    if (!(await columnExists('tasks', col.name, isPg))) {
      await db.exec(`ALTER TABLE tasks ADD COLUMN ${col.name} ${col.ddl}`);
    }
  }
}

// ---------------------------------------------------------------------
// Parte B: módulo "Rutinas" — obligaciones fijas de limpieza/control que se
// miden por cumplimiento, separadas de las tareas de Operaciones y del
// Calendario de eventos existente. Dos niveles: la PLANTILLA (lo que carga
// Gerencia, con su frecuencia/checklist) y la INSTANCIA semanal (una fila
// por semana real, con su propio estado/checklist/foto — igual patrón que
// "root recurrente" vs. "ocurrencia" ya usado en tasks, pero en tablas
// propias porque el ciclo de vida (validar, rehacer, parcial, reprogramar)
// no tiene nada que ver con el de una tarea).
// ---------------------------------------------------------------------
const RUTINA_SECTORS = ['salas', 'banos', 'candy', 'hall', 'deposito', 'staff', 'administracion', 'otro'];
const RUTINA_RESPONSIBLE_TYPES = ['staff', 'supervisor'];
const RUTINA_FREQUENCIES = ['semanal', 'quincenal', 'mensual'];
const RUTINA_MOMENTS = ['apertura', 'durante_dia', 'cierre'];
const RUTINA_INSTANCE_STATUSES = [
  'pendiente', 'asignada', 'en_curso', 'terminada', 'validada', 'rehacer', 'parcial', 'reprogramada', 'no_hecha',
];

async function migrateRutinasTables(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";

  await db.exec(`
    CREATE TABLE IF NOT EXISTS rutina_templates (
      id ${idType},
      title TEXT NOT NULL,
      description TEXT,
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id) ON DELETE CASCADE,
      sector TEXT NOT NULL CHECK (sector IN (${RUTINA_SECTORS.map((s) => `'${s}'`).join(',')})),
      responsible_type TEXT NOT NULL CHECK (responsible_type IN (${RUTINA_RESPONSIBLE_TYPES.map((s) => `'${s}'`).join(',')})),
      frequency_type TEXT NOT NULL CHECK (frequency_type IN (${RUTINA_FREQUENCIES.map((s) => `'${s}'`).join(',')})),
      weekdays TEXT,
      quincenal_week TEXT CHECK (quincenal_week IN ('A','B')),
      monthly_week_ordinal INTEGER,
      monthly_weekday INTEGER,
      ab_enabled INTEGER NOT NULL DEFAULT 0,
      ab_anchor_date TEXT,
      description_b TEXT,
      backup_weekday INTEGER,
      moment TEXT NOT NULL DEFAULT 'durante_dia' CHECK (moment IN (${RUTINA_MOMENTS.map((s) => `'${s}'`).join(',')})),
      shift TEXT,
      photo_required INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      start_date TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS rutina_template_items (
      id ${idType},
      template_id INTEGER NOT NULL REFERENCES rutina_templates(id) ON DELETE CASCADE,
      version TEXT CHECK (version IN ('A','B')),
      title TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS rutina_instances (
      id ${idType},
      template_id INTEGER NOT NULL REFERENCES rutina_templates(id) ON DELETE CASCADE,
      occurrence_key TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
      sector TEXT NOT NULL,
      responsible_type TEXT NOT NULL,
      moment TEXT NOT NULL,
      shift TEXT,
      photo_required INTEGER NOT NULL DEFAULT 0,
      version TEXT CHECK (version IN ('A','B')),
      week_start_date TEXT NOT NULL,
      scheduled_date TEXT NOT NULL,
      original_scheduled_date TEXT NOT NULL,
      backup_weekday INTEGER,
      status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN (${RUTINA_INSTANCE_STATUSES.map((s) => `'${s}'`).join(',')})),
      assigned_to INTEGER REFERENCES users(id),
      assigned_by INTEGER REFERENCES users(id),
      assigned_at ${ts},
      started_at ${ts},
      completed_at ${ts},
      completed_by INTEGER REFERENCES users(id),
      photo_data_url TEXT,
      partial_note TEXT,
      validated_by INTEGER REFERENCES users(id),
      validated_at ${ts},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS rutina_instances_template_occurrence_uidx ON rutina_instances(template_id, occurrence_key);

    CREATE TABLE IF NOT EXISTS rutina_instance_items (
      id ${idType},
      instance_id INTEGER NOT NULL REFERENCES rutina_instances(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS rutina_instance_history (
      id ${idType},
      instance_id INTEGER NOT NULL REFERENCES rutina_instances(id) ON DELETE CASCADE,
      changed_by INTEGER REFERENCES users(id),
      old_status TEXT,
      new_status TEXT NOT NULL,
      note TEXT,
      created_at ${ts} DEFAULT ${now}
    );
  `);
}

async function migrateRonda8Indexes() {
  await db.exec(`
    CREATE INDEX IF NOT EXISTS task_reads_user_id_idx ON task_reads(user_id);
    CREATE INDEX IF NOT EXISTS rutina_templates_sucursal_id_idx ON rutina_templates(sucursal_id);
    CREATE INDEX IF NOT EXISTS rutina_templates_active_idx ON rutina_templates(active);
    CREATE INDEX IF NOT EXISTS rutina_template_items_template_id_idx ON rutina_template_items(template_id);
    CREATE INDEX IF NOT EXISTS rutina_instances_template_id_idx ON rutina_instances(template_id);
    CREATE INDEX IF NOT EXISTS rutina_instances_sucursal_id_idx ON rutina_instances(sucursal_id);
    CREATE INDEX IF NOT EXISTS rutina_instances_scheduled_date_idx ON rutina_instances(scheduled_date);
    CREATE INDEX IF NOT EXISTS rutina_instances_status_idx ON rutina_instances(status);
    CREATE INDEX IF NOT EXISTS rutina_instances_assigned_to_idx ON rutina_instances(assigned_to);
    CREATE INDEX IF NOT EXISTS rutina_instance_items_instance_id_idx ON rutina_instance_items(instance_id);
    CREATE INDEX IF NOT EXISTS rutina_instance_history_instance_id_idx ON rutina_instance_history(instance_id);
  `);
}

// Ronda 9, punto 4: "eliminar" una plantilla no puede borrar su historial
// de cumplimiento (las instancias ya generadas) — así que es un soft-delete
// aparte de "active" (que ya existía, y solo controla si se siguen
// generando instancias NUEVAS). "deleted" en cambio la saca por completo
// de los listados activos de Rutinas, pero las instancias que ya tiene
// (pasadas, en curso o futuras-ya-generadas) se conservan intactas.
async function migrateRutinaTemplateSoftDelete(isPg) {
  if (!(await columnExists('rutina_templates', 'deleted', isPg))) {
    await db.exec('ALTER TABLE rutina_templates ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0');
  }
}

// Ronda 14, punto 1: "supervisor a cargo" (lo asigna Gerencia desde el
// calendario semanal o "Rutinas de hoy", o lo toma un supervisor con
// "Me hago cargo" cuando nadie lo asignó todavía) es un campo DISTINTO de
// assigned_to — assigned_to sigue siendo exclusivamente "quién de Staff
// hace el trabajo" en una rutina de tipo 'staff' (no cambia en nada: ver
// nota grande al principio de routes/rutinas.js). supervisor_id en cambio
// aplica a CUALQUIER rutina (de Staff o de Supervisor) y nunca controla
// por sí solo el acceso — cualquier Supervisor/Gerencia de la sucursal
// puede seguir actuando sobre la instancia tenga o no alguien "a cargo"
// (punto 2: "si Gerencia no asignó, cualquier supervisor avanza igual" —
// ver canManagerAccessSucursal en routes/rutinas.js, que ya no cambia).
async function migrateRutinaSupervisorColumn(isPg) {
  if (!(await columnExists('rutina_instances', 'supervisor_id', isPg))) {
    await db.exec('ALTER TABLE rutina_instances ADD COLUMN supervisor_id INTEGER REFERENCES users(id)');
  }
}

// Ronda 14, punto 3: comentarios por instancia de rutina, visibles para
// todos los supervisores de la sucursal + Gerencia (mismo alcance que ya
// usa canManagerAccessSucursal). `kind` distingue un comentario común de
// una nota de "Parcial"/"Rehacer" que TAMBIÉN se inserta acá (además de
// seguir quedando en rutina_instance_history, que no se toca) para que el
// pedido "que las notas de Parcial/Rehacer aparezcan en esta lista,
// marcadas como tales" salga de una sola tabla ordenada por fecha, sin
// tener que mezclar dos consultas distintas del lado del frontend.
async function migrateRutinaInstanceCommentsTable(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";
  await db.exec(`
    CREATE TABLE IF NOT EXISTS rutina_instance_comments (
      id ${idType},
      instance_id INTEGER NOT NULL REFERENCES rutina_instances(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id),
      body TEXT NOT NULL,
      image_data_url TEXT,
      kind TEXT NOT NULL DEFAULT 'comentario' CHECK (kind IN ('comentario','parcial','rehacer')),
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS rutina_instance_comments_instance_id_idx ON rutina_instance_comments(instance_id);
  `);
}

// Ronda 14, punto 3: "globito con cantidad de comentarios (+ sin leer)" —
// mismo patrón exacto que ya usa task_reads/last_opened_at para el mismo
// indicador en Tareas (ver markTaskRead/nowSqlTimestamp en routes/tasks.js
// y el comentario largo ahí sobre el formato de fecha): last_opened_at
// tiene que guardarse en el MISMO formato de texto que usa
// rutina_instance_comments.created_at (datetime('now') de SQLite), nunca
// new Date().toISOString() — si no, la comparación de texto ">" sale mal
// y ningún comentario se marcaría nunca como "nuevo" (ver
// nowSqlTimestamp() en routes/rutinas.js, agregado para esto).
async function migrateRutinaInstanceReadsTable(isPg) {
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  await db.exec(`
    CREATE TABLE IF NOT EXISTS rutina_instance_reads (
      instance_id INTEGER NOT NULL REFERENCES rutina_instances(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_opened_at ${ts},
      PRIMARY KEY (instance_id, user_id)
    );
  `);
}

// Ronda 9, punto 5 (rendimiento): antes, CADA GET a /api/rutinas/instances
// o /api/rutinas/today recorría TODAS las plantillas activas (recalculando
// sus fechas de ocurrencia desde start_date, a veces años atrás) y además
// barría la tabla entera de instancias buscando vencidas — en cada carga de
// pantalla, la hiciera quien la hiciera. Esta tabla de una sola fila guarda
// "hasta cuándo ya está generado" (horizon_to) y "qué día se corrió por
// última vez" (last_run_date), para que ese barrido pesado se dispare como
// mucho una vez por día (o cuando alguien pide un rango que todavía no está
// generado) en vez de en cada visita — ver ensureRutinasUpToDate en
// routes/rutinas.js.
// Ronda 9, punto 7 (seguridad): "forzar cambio de la contraseña semilla
// 'cambiar123'". must_change_password marca una cuenta que tiene que
// cambiar su contraseña en el próximo login antes de poder usar el resto
// del sistema (ver PATCH /api/me/password y login.html/cambiar-password.html).
async function migrateMustChangePassword(isPg) {
  if (!(await columnExists('users', 'must_change_password', isPg))) {
    await db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
  }
}

// Migración de DATOS (una sola vez): cualquier cuenta que a esta altura
// TODAVÍA tenga la contraseña semilla literal 'cambiar123' (la hayan creado
// por `npm run seed` o no — lo que importa es la contraseña actual, no el
// origen de la fila) se marca para forzar el cambio. No se puede comparar
// password_hash directamente entre cuentas (cada una tiene su propia sal
// aleatoria), así que se verifica con la misma función que usa el login.
async function backfillMustChangeSeedPassword() {
  const MIGRATION = 'backfill_must_change_seed_password_v1';
  if (await migrationApplied(MIGRATION)) return;
  const users = await db.all('SELECT id, password_hash FROM users');
  for (const u of users) {
    if (verifyPassword('cambiar123', u.password_hash)) {
      await db.run('UPDATE users SET must_change_password = 1 WHERE id = ?', [u.id]);
    }
  }
  await markMigrationApplied(MIGRATION);
}

async function migrateRutinaGenerationState() {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS rutina_generation_state (
      id INTEGER PRIMARY KEY,
      last_run_date TEXT,
      horizon_to TEXT
    )
  `);
  const row = await db.get('SELECT id FROM rutina_generation_state WHERE id = 1');
  if (!row) {
    await db.run('INSERT INTO rutina_generation_state (id, last_run_date, horizon_to) VALUES (1, NULL, NULL)');
  }
}

async function migrateRonda9Indexes() {
  await db.exec(`
    CREATE INDEX IF NOT EXISTS tasks_rutina_instance_id_idx ON tasks(rutina_instance_id);
    CREATE INDEX IF NOT EXISTS notifications_task_id_idx ON notifications(task_id);
    CREATE INDEX IF NOT EXISTS tasks_recurrence_root_id_idx ON tasks(recurrence_root_id);
    CREATE INDEX IF NOT EXISTS tasks_due_date_idx ON tasks(due_date);
    CREATE INDEX IF NOT EXISTS task_comments_task_id_idx ON task_comments(task_id);
    CREATE INDEX IF NOT EXISTS rutina_instances_sucursal_scheduled_idx ON rutina_instances(sucursal_id, scheduled_date);
    CREATE INDEX IF NOT EXISTS rutina_instances_template_occurrence_idx ON rutina_instances(template_id, scheduled_date);
  `);
}

// Ronda 9, punto 6: "solo quien creó una rutina puede editarla/eliminarla".
// created_by viene desde el origen del módulo (ronda 8), pero cualquier
// plantilla que se haya cargado por un camino que no lo haya completado
// (o datos viejos) queda sin dueño — el pedido es explícito: asignarlas a
// la cuenta admin_general principal en vez de dejarlas sin dueño (lo que
// las dejaría sin que NADIE pueda editarlas/eliminarlas, ya que la regla
// server-side exige created_by === quien pide la acción). Es una
// migración de DATOS (no de esquema) — una sola vez, igual patrón que
// backfillTaskReads.
async function backfillRutinaTemplateOwnership() {
  const MIGRATION = 'backfill_rutina_template_ownership_v1';
  if (await migrationApplied(MIGRATION)) return;
  const admin = await db.get(
    `SELECT id FROM users WHERE role = 'admin_general' ORDER BY id LIMIT 1`
  );
  if (admin) {
    await db.run('UPDATE rutina_templates SET created_by = ? WHERE created_by IS NULL', [admin.id]);
  }
  await markMigrationApplied(MIGRATION);
}

// Ronda 10, punto 1 — CORRECCIÓN DE DATOS (bug real encontrado y reportado
// en producción): la tarea vinculada a una rutina (tasks.source='rutina')
// se creaba en la PRIMERA área (por id) de la persona asignada, que podía
// no ser Operaciones — esas tareas quedaban invisibles en el tablero de
// Operaciones, aunque la notificación sí llegara. Se corrige acá, una sola
// vez, moviendo TODA tarea de rutina que no esté ya en Operaciones a esa
// área, y de paso se desarma el área "Rutinas" que el camino viejo podía
// llegar a crear (caso de borde: alguien sin ninguna área todavía) —
// usuarios con acceso a esa área la pierden (ya no hace falta, de ahora en
// más la tarea vinculada siempre es de Operaciones) y la propia área se
// borra si quedó sin ninguna tarea apuntándole. Se deja un console.log con
// cuántas filas se corrigieron, para que quede registro en el log de
// arranque de esta corrección puntual.
async function fixRutinaTasksArea() {
  const MIGRATION = 'ronda10_fix_rutina_tasks_area_v1';
  if (await migrationApplied(MIGRATION)) return;
  const opsArea = await db.get(`SELECT id FROM areas WHERE name = 'Operaciones'`);
  if (!opsArea) {
    // Hallazgo al probar esto contra una base COMPLETAMENTE nueva (no
    // contra la de producción, que ya tiene el área creada de rondas
    // anteriores): seed.js llama a schema.init() ANTES de crear las áreas
    // por defecto — así que en una base recién creada esta función corre
    // sin que "Operaciones" exista todavía. El comentario original decía
    // "no debería pasar" y marcaba la migración como aplicada para
    // siempre apenas pasaba una vez; en los hechos SÍ pasa en cualquier
    // base nueva, y marcarla como aplicada la dejaba sin volver a
    // correr nunca más — aunque no hay nada que corregir todavía (una
    // base nueva no tiene tareas), si alguna vez el área tarda en existir
    // por otro motivo, esto tiene que poder reintentarse. No se marca
    // como aplicada: se reintenta en el próximo arranque, cuando el área
    // ya exista (seed.js la crea siempre).
    console.log('Ronda 10, punto 1: el área "Operaciones" todavía no existe (normal en una base recién creada) — se reintenta en el próximo arranque.');
    return;
  }
  const fixed = await db.run('UPDATE tasks SET area_id = ? WHERE source = ? AND area_id != ?', [opsArea.id, 'rutina', opsArea.id]);
  const rutinasArea = await db.get(`SELECT id FROM areas WHERE name = 'Rutinas'`);
  let removedArea = false;
  if (rutinasArea) {
    // Por las dudas, antes de borrar el área: que no quede NINGUNA tarea
    // apuntándole (la de arriba ya cubre las de source='rutina', pero esto
    // es más robusto si por algún motivo quedó alguna otra).
    await db.run('UPDATE tasks SET area_id = ? WHERE area_id = ?', [opsArea.id, rutinasArea.id]);
    await db.run('DELETE FROM user_areas WHERE area_id = ?', [rutinasArea.id]);
    await db.run('DELETE FROM areas WHERE id = ?', [rutinasArea.id]);
    removedArea = true;
  }
  console.log(`Ronda 10, punto 1: ${fixed.changes || 0} tarea(s) de rutina movida(s) al área Operaciones.${removedArea ? ' Se eliminó el área "Rutinas" que había quedado de la Ronda 9.' : ''}`);
  await markMigrationApplied(MIGRATION);
}

// Ronda 10, punto 5: "sincronizar assignee_id con task_assignees". No es la
// causa real del bug "Sin asignar" (los dos causantes reales, confirmados
// con datos reales, son: 1- el ON DELETE CASCADE/SET NULL al borrar un
// usuario asignado, sin aviso previo; 2- una ocurrencia recurrente nueva
// nace sin asignados y el Supervisor no podía asignarla por un bug aparte
// en el PATCH) — tasks.js ya mantiene assignee_id al día en cada
// creación/edición (ver setAssignees). Pero se pidió explícitamente, así
// que se corrige además cualquier desincronización que pueda haber quedado
// de datos viejos (de antes de que setAssignees existiera, o de alguna
// edición manual directa a la base).
async function syncAssigneeIdWithTaskAssignees() {
  const MIGRATION = 'ronda10_sync_assignee_id_v1';
  if (await migrationApplied(MIGRATION)) return;
  // "Primer asignado" = el de menor id en task_assignees, mismo criterio
  // que usa setAssignees (ids[0] de la lista que se guardó).
  const mismatched = await db.all(`
    SELECT t.id AS task_id, t.assignee_id AS old_assignee_id,
      (SELECT MIN(ta.user_id) FROM task_assignees ta WHERE ta.task_id = t.id) AS correct_assignee_id
    FROM tasks t
    WHERE t.is_personal = 0
  `);
  let fixed = 0;
  for (const row of mismatched) {
    const correct = row.correct_assignee_id ?? null;
    if (row.old_assignee_id !== correct) {
      await db.run('UPDATE tasks SET assignee_id = ? WHERE id = ?', [correct, row.task_id]);
      fixed += 1;
    }
  }
  console.log(`Ronda 10, punto 5: ${fixed} tarea(s) con assignee_id desincronizado de task_assignees, corregida(s).`);
  await markMigrationApplied(MIGRATION);
}

// Ronda 11, punto 3: "asignar/reasignar una tarea, rutina o subtarea NO
// genera notificación en el panel" -- de ahora en más (ver notifyAssigned
// en routes/rutinas.js y notifySubtaskDelegate en routes/tasks.js, ambas
// eliminadas), pero las que ya se mandaron ANTES de este cambio quedan
// dando vueltas en el panel de cualquier Staff que las haya recibido. Se
// identifican por su título exacto (estas dos funciones nunca variaron el
// título, solo el cuerpo): "Rutina asignada: ..." (el resto del título es
// el nombre de la rutina, por eso el LIKE) y "Te delegaron una subtarea"
// (siempre literal). notification_recipients y notification_replies
// cascadean solas al borrar la fila de notifications (ver su ON DELETE
// CASCADE en este archivo), así que no hace falta limpiarlas a mano.
async function deleteExistingAssignmentNotifications() {
  const MIGRATION = 'ronda11_delete_assignment_notifications_v1';
  if (await migrationApplied(MIGRATION)) return;
  const removed = await db.run(
    `DELETE FROM notifications WHERE title = 'Te delegaron una subtarea' OR title LIKE 'Rutina asignada: %'`
  );
  console.log(`Ronda 11, punto 3: ${removed.changes || 0} notificación(es) vieja(s) de asignación de tarea/rutina/subtarea, borrada(s) del panel.`);
  await markMigrationApplied(MIGRATION);
}

// Ronda 11, punto 1: corrige, UNA sola vez, las rutinas que ya se habían
// eliminado ANTES de este cambio (rutina_templates.deleted = 1) -- el
// DELETE viejo solo borraba instancias 'pendiente' futuras, así que
// cualquier instancia futura ya asignada/en curso/reprogramada/para
// rehacer (y su tarea vinculada en Operaciones) había quedado huérfana de
// su plantilla pero seguía viva en el calendario y en el tablero del
// Staff -- el mismo bug reportado, pero para rutinas eliminadas en el
// pasado. Mismo criterio y mismo SQL que removeFutureUnfinishedInstances
// (routes/rutinas.js): se duplica a propósito, no se importa ese módulo
// desde acá (mismo criterio de "módulos separados" que ya usa el resto de
// esta app -- ver notifyRutinaTerminadaFromTask en tasks.js).
async function cleanupInstancesOfDeletedRutinaTemplates() {
  const MIGRATION = 'ronda11_cleanup_deleted_rutina_instances_v1';
  if (await migrationApplied(MIGRATION)) return;
  const deletedTemplates = await db.all('SELECT id FROM rutina_templates WHERE deleted = 1');
  if (deletedTemplates.length === 0) {
    console.log('Ronda 11, punto 1: no hay rutinas eliminadas de antes de este cambio -- nada para corregir.');
    await markMigrationApplied(MIGRATION);
    return;
  }
  const todayStr = new Date().toISOString().slice(0, 10);
  const statuses = ['pendiente', 'asignada', 'en_curso', 'reprogramada', 'rehacer'];
  const statusPlaceholders = statuses.map(() => '?').join(',');
  let totalInstances = 0;
  let totalTasks = 0;
  for (const tpl of deletedTemplates) {
    const toRemove = await db.all(
      `SELECT id FROM rutina_instances WHERE template_id = ? AND scheduled_date >= ? AND status IN (${statusPlaceholders})`,
      [tpl.id, todayStr, ...statuses]
    );
    if (toRemove.length === 0) continue;
    const ids = toRemove.map((r) => r.id);
    const idPlaceholders = ids.map(() => '?').join(',');
    const linkedTasks = await db.all(`SELECT id FROM tasks WHERE rutina_instance_id IN (${idPlaceholders})`, ids);
    const taskIds = linkedTasks.map((t) => t.id);
    if (taskIds.length > 0) {
      const taskPlaceholders = taskIds.map(() => '?').join(',');
      await db.run(`UPDATE notifications SET task_id = NULL WHERE task_id IN (${taskPlaceholders})`, taskIds);
      await db.run(`DELETE FROM tasks WHERE id IN (${taskPlaceholders})`, taskIds);
    }
    await db.run(`DELETE FROM rutina_instance_items WHERE instance_id IN (${idPlaceholders})`, ids);
    await db.run(`DELETE FROM rutina_instance_history WHERE instance_id IN (${idPlaceholders})`, ids);
    await db.run(`DELETE FROM rutina_instances WHERE id IN (${idPlaceholders})`, ids);
    totalInstances += ids.length;
    totalTasks += taskIds.length;
  }
  console.log(`Ronda 11, punto 1: ${totalInstances} instancia(s) futura(s) sin terminar de rutinas ya eliminadas, corregida(s) (${totalTasks} tarea(s) vinculada(s) borrada(s) junto con ellas).`);
  await markMigrationApplied(MIGRATION);
}

// Ajuste post-Ronda 11: "una tarea recurrente sin asignar aparece
// multiplicada en 'Sin asignar'". Causa real: ensureRecurrenceOccurrences
// (routes/tasks.js) hace, para cada tarea raíz recurrente, un SELECT de
// las fechas ya generadas y, si falta la de hoy, un INSERT -- sin
// transacción ni índice UNIQUE que lo proteja. En SQLite (dev) cada
// consulta es sincrónica, así que esa ventana entre el SELECT y el INSERT
// prácticamente no existe. En Postgres (producción) cada consulta es un
// viaje de red real, así que SÍ hay una ventana real: si dos pedidos a
// /api/tasks llegan casi juntos (dos pestañas, el tablero y Mi Tablero
// cargando a la vez, el celular y la compu, etc.), los dos pueden hacer el
// SELECT antes de que cualquiera termine el INSERT, ver que "falta" la
// ocurrencia de hoy, y crearla los dos -- misma tarea, misma fecha,
// duplicada. Como pasa en CUALQUIER día en que se dé esa coincidencia
// (no todos), el resultado con el tiempo es justo lo que se ve: varias
// fechas con una sola ocurrencia, y alguna con dos o más. Se corrige en
// dos partes:
//  1) Esta migración, UNA sola vez, junta los duplicados que ya existan
//     (mismo recurrence_root_id + due_date) y se queda con el más viejo
//     (menor id) de cada grupo -- es el que se generó primero, osea el
//     que corresponde.
//  2) addRecurrenceOccurrenceUniqueIndex (justo abajo) agrega un índice
//     UNIQUE parcial que, de ahora en más, hace imposible que se vuelva a
//     duplicar -- mismo criterio que ya se usa en esta app para el mismo
//     tipo de problema (ver rutina_instances_template_occurrence_uidx y
//     maintenance_reports_request_token_uidx). createRecurrenceOccurrence
//     (routes/tasks.js) ahora atrapa la violación de ese índice y la
//     ignora en vez de fallar, para el caso (raro, pero ahora sí posible)
//     de que dos pedidos lleguen a intentar el INSERT casi a la vez.
async function deduplicateRecurrenceOccurrences() {
  const MIGRATION = 'post_ronda11_dedupe_recurrence_occurrences_v1';
  if (await migrationApplied(MIGRATION)) return;
  const dupGroups = await db.all(
    `SELECT recurrence_root_id, due_date, COUNT(*) AS total, MIN(id) AS keep_id
     FROM tasks
     WHERE recurrence_root_id IS NOT NULL
     GROUP BY recurrence_root_id, due_date
     HAVING COUNT(*) > 1`
  );
  let totalRemoved = 0;
  for (const g of dupGroups) {
    const dupRows = await db.all(
      'SELECT id FROM tasks WHERE recurrence_root_id = ? AND due_date = ? AND id != ?',
      [g.recurrence_root_id, g.due_date, g.keep_id]
    );
    const dupIds = dupRows.map((r) => r.id);
    if (dupIds.length === 0) continue;
    const placeholders = dupIds.map(() => '?').join(',');
    // Mismo cuidado que en deleteTasksSafely (routes/rutinas.js): notifications.task_id
    // no tiene ON DELETE, hay que desvincularlo antes de borrar la tarea.
    await db.run(`UPDATE notifications SET task_id = NULL WHERE task_id IN (${placeholders})`, dupIds);
    await db.run(`DELETE FROM tasks WHERE id IN (${placeholders})`, dupIds);
    totalRemoved += dupIds.length;
  }
  console.log(`Ajuste post-Ronda 11: ${totalRemoved} tarea(s) duplicada(s) por la condición de carrera en la generación de recurrentes, borrada(s) (se conservó la más vieja de cada grupo).`);
  await markMigrationApplied(MIGRATION);
}

// Ver comentario de deduplicateRecurrenceOccurrences — debe correr SIEMPRE
// después de esa limpieza (si hubiera duplicados viejos, el índice UNIQUE
// fallaría al crearse). Índice parcial (WHERE recurrence_root_id IS NOT
// NULL): las tareas raíz y las tareas normales (sin recurrencia) no entran
// en esta regla, solo las ocurrencias generadas. Mismo estilo que
// people_profiles_user_id_uidx, más abajo en este archivo.
async function addRecurrenceOccurrenceUniqueIndex() {
  await db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS tasks_recurrence_occurrence_uidx
      ON tasks(recurrence_root_id, due_date) WHERE recurrence_root_id IS NOT NULL
  `);
}

// Ronda 13, punto 3: limpieza de una sola vez de las ocurrencias
// recurrentes YA generadas (de antes de este fix) que quedaron sin
// asignar -- las mismas que llenaban la columna "Sin asignar" que ahora se
// sacó del tablero. Por cada una:
//  - Si nadie hizo ningún trabajo sobre ella (sin comentarios, sin fotos,
//    sin ningún ítem del checklist tildado): se borra directamente, no
//    aporta nada conservarla.
//  - Si alguien SÍ dejó algo (un comentario, una foto, o tildó algo del
//    checklist) aunque nunca se haya asignado formalmente: se reasigna a
//    quien creó la tarea raíz de esa serie, para que no se pierda ese
//    trabajo y alguien quede responsable de seguirla.
// Devuelve los contadores (se usan en el log y en el informe).
async function cleanupOrphanUnassignedRecurrenceOccurrences() {
  const MIGRATION = 'ronda13_cleanup_unassigned_recurrence_occurrences_v1';
  if (await migrationApplied(MIGRATION)) return;
  const candidates = await db.all(`
    SELECT t.id, root.created_by AS root_creator
    FROM tasks t
    LEFT JOIN tasks root ON root.id = t.recurrence_root_id
    WHERE t.recurrence_root_id IS NOT NULL
      AND t.status = 'pendiente'
      AND NOT EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = t.id)
  `);
  let deletedCount = 0;
  let reassignedCount = 0;
  for (const c of candidates) {
    const hasComment = await db.get('SELECT 1 FROM task_comments WHERE task_id = ?', [c.id]);
    const hasImage = await db.get('SELECT 1 FROM task_images WHERE task_id = ?', [c.id]);
    const hasCheckedSubtask = await db.get('SELECT 1 FROM subtasks WHERE task_id = ? AND completed = 1', [c.id]);
    const hasWork = !!(hasComment || hasImage || hasCheckedSubtask);
    if (hasWork && c.root_creator) {
      await db.run('DELETE FROM task_assignees WHERE task_id = ?', [c.id]);
      await db.run('INSERT INTO task_assignees (task_id, user_id, via_subtask) VALUES (?, ?, 0)', [c.id, c.root_creator]);
      await db.run('UPDATE tasks SET assignee_id = ? WHERE id = ?', [c.root_creator, c.id]);
      reassignedCount += 1;
    } else {
      await db.run('DELETE FROM tasks WHERE id = ?', [c.id]);
      deletedCount += 1;
    }
  }
  console.log(`Ronda 13, punto 3: limpieza de ocurrencias recurrentes sin asignar -- ${deletedCount} borrada(s) (sin ningún trabajo encima), ${reassignedCount} reasignada(s) a quien creó la serie (tenían comentarios, fotos o checklist marcado).`);
  await markMigrationApplied(MIGRATION);
}

// Ronda 9, punto 1: una migración de datos (a diferencia de una de esquema,
// como las ALTER TABLE de más arriba) se ejecuta UNA sola vez en la vida de
// la base, nunca más — se registra acá para no repetirla en el próximo
// arranque.
async function migrationApplied(name) {
  return require('./schema_cache').migrationApplied(name);
}
async function markMigrationApplied(name) {
  // Ronda 13, Punto 1: antes este INSERT tenía un .catch(() => {}) que
  // tragaba CUALQUIER error silenciosamente. En Postgres, el INSERT fallaba
  // SIEMPRE (porque db.js le pedía "RETURNING id" a una tabla sin columna
  // "id") así que esta función nunca marcaba nada como aplicado, y cada
  // migración de "una sola vez" se repetía en cada restart del servidor,
  // ronda tras ronda. Se saca el catch para que, si vuelve a fallar por
  // cualquier motivo, quede un error visible en el log en vez de fallar en
  // silencio otra vez.
  await db.run('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
}

// Ronda 13, Punto 1: por el bug de arriba (markMigrationApplied nunca
// insertaba nada en Postgres, silenciado por el catch que acabamos de
// sacar), ninguna de las 9 migraciones de "una sola vez" que ya corrieron
// en producción quedó realmente registrada en schema_migrations -- así que,
// apenas se despliegue este fix, todas intentarían correr una vez más en el
// próximo restart. Eso es seguro para la mayoría (son idempotentes), pero
// NO para cleanupFalseAssigneeTaskReads: esa borra TODAS las lecturas de
// tareas de los asignados sin condición, y dejarla correr una vez más
// volvería a hacer exactamente lo que venía pasando (ver Punto 2 del
// informe). Esta función corre una sola vez (ella misma usa el mismo
// mecanismo) y marca las 9 migraciones históricas como ya aplicadas SIN
// ejecutar sus cuerpos -- asumiendo que, si estamos en producción, ya
// corrieron al menos una vez de verdad (su daño o backfill ya está hecho).
// En SQLite (donde el bug nunca existió, porque ese motor no necesita
// RETURNING id) esto es un no-op: las 9 ya están marcadas de antes, así que
// el loop de abajo no inserta nada -- sólo queda registrada esta migración
// nueva para no volver a entrar.
async function preserveMigrationsThatAlreadyRanBeforeThisFix() {
  const MIGRATION = 'ronda13_preserve_already_ran_migrations_v1';
  if (await migrationApplied(MIGRATION)) return;
  const alreadyRan = [
    'backfill_must_change_seed_password_v1',
    'backfill_rutina_template_ownership_v1',
    'ronda10_fix_rutina_tasks_area_v1',
    'ronda10_sync_assignee_id_v1',
    'ronda11_delete_assignment_notifications_v1',
    'ronda11_cleanup_deleted_rutina_instances_v1',
    'post_ronda11_dedupe_recurrence_occurrences_v1',
    'backfill_task_reads_creator_owner_v2',
    'cleanup_false_assignee_task_reads_v1',
  ];
  for (const name of alreadyRan) {
    const exists = await db.get('SELECT 1 FROM schema_migrations WHERE name = ?', [name]);
    if (!exists) await db.run('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
  }
  await markMigrationApplied(MIGRATION);
}

// Punto A2 (Ronda 8): evita que, apenas se desplegó esa ronda, TODAS las
// tareas ya existentes aparecieran como "Nueva" para todo el mundo. Se
// marcan como ya leídas (a esa fecha) para quien la creó y — en tareas
// personales — su dueño.
//
// Ronda 9, punto 1 — CORRECCIÓN DE RAÍZ DE DOS BUGS:
//
// 1) Esta función corría en CADA arranque del servidor (se llamaba desde
//    init(), sin ningún control de "ya corrió"). Render reinicia seguido,
//    así que cualquier persona recién asignada a una tarea quedaba
//    marcada como que ya la había "leído" el día que el servidor
//    reiniciara, sin haberla abierto nunca — ver captura de Rocío.  Ahora
//    corre UNA sola vez en la vida de la base (migrationApplied/
//    markMigrationApplied, tabla schema_migrations).
//
// 2) El bucle que marcaba como "leída" a cada ASIGNADO pendiente
//    (`assigneePending` en la versión anterior) era conceptualmente
//    incorrecto incluso corriendo una sola vez: para una tarea ya
//    asignada antes de que existiera esta función de "leído", no hay
//    forma de saber si esa persona realmente la abrió o no — insertar un
//    read_at igual sería inventar un dato. Se ELIMINA ese bucle por
//    completo: de acá en más, la única forma de que un ASIGNADO figure
//    como "leída" es que de verdad la abra (markTaskRead(), en
//    routes/tasks.js). El backfill de creador/dueño de tarea personal sí
//    se mantiene, porque ahí no hay ambigüedad: quien crea una tarea (o
//    es dueño de una personal) la conoce por definición, aunque nunca
//    haya "abierto el detalle" en el sentido de esta función.
async function backfillTaskReads() {
  const MIGRATION = 'backfill_task_reads_creator_owner_v2';
  if (await migrationApplied(MIGRATION)) return;
  // Mismo formato que `datetime('now')` de SQLite ("YYYY-MM-DD HH:MM:SS",
  // sin milisegundos ni "T"/"Z") — ver el comentario en nowSqlTimestamp()
  // de src/routes/tasks.js: si esto quedara en formato ISO, la comparación
  // de texto contra task_comments.created_at (columna TEXT) nunca
  // detectaría comentarios nuevos como "no leídos".
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const creatorPending = await db.all(`
    SELECT id AS task_id, created_by AS user_id FROM tasks
    WHERE created_by IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM task_reads tr WHERE tr.task_id = tasks.id AND tr.user_id = tasks.created_by)
  `);
  for (const r of creatorPending) {
    await db.run(
      'INSERT INTO task_reads (task_id, user_id, read_at, last_opened_at) VALUES (?, ?, ?, ?)',
      [r.task_id, r.user_id, now, now]
    );
  }
  const ownerPending = await db.all(`
    SELECT id AS task_id, owner_id AS user_id FROM tasks
    WHERE is_personal = 1 AND owner_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM task_reads tr WHERE tr.task_id = tasks.id AND tr.user_id = tasks.owner_id)
  `);
  for (const r of ownerPending) {
    await db.run(
      'INSERT INTO task_reads (task_id, user_id, read_at, last_opened_at) VALUES (?, ?, ?, ?)',
      [r.task_id, r.user_id, now, now]
    );
  }
  await markMigrationApplied(MIGRATION);
}

// Ronda 9, punto 1 — limpieza de los registros falsos que ya generaron las
// corridas repetidas (en cada arranque) de la versión anterior de
// backfillTaskReads(): borra, una sola vez, toda fila de task_reads que
// pertenezca a un ASIGNADO (vía task_assignees) de esa tarea. No se puede
// distinguir, con los datos que quedaron, cuáles de esas filas son un
// backfill fantasma y cuáles son una lectura real de alguien que sí abrió
// la tarea (ambas tienen la misma forma: mismo task_id/user_id, un
// read_at/last_opened_at iguales entre sí) — así que, para no dejar
// ninguna "leída" falsa en pie, se borran TODAS las de asignados sin
// excepción, incluidas las que podrían haber sido reales. Quien de verdad
// ya la había abierto simplemente vuelve a figurar como "Sin leer" hasta
// que la abra una vez más — el costo de ese falso negativo puntual es
// preferible a mantener cualquier "leída" que no se pueda garantizar
// cierta. Las filas del CREADOR (o dueño de una tarea personal) no se
// tocan: esas nunca fueron el problema (ver backfillTaskReads() arriba).
async function cleanupFalseAssigneeTaskReads() {
  const MIGRATION = 'cleanup_false_assignee_task_reads_v1';
  if (await migrationApplied(MIGRATION)) return;
  await db.exec(`
    DELETE FROM task_reads WHERE EXISTS (
      SELECT 1 FROM task_assignees ta
      WHERE ta.task_id = task_reads.task_id AND ta.user_id = task_reads.user_id
    )
  `);
  await markMigrationApplied(MIGRATION);
}

// ---------------------------------------------------------------------
// Ronda 10, punto 6: módulo nuevo "Devoluciones" — notas de desempeño
// positivas/a mejorar, separadas de la evaluación con puntaje
// (personal_objectives). Dos tablas: "people_profiles" (la ficha de cada
// persona — de un usuario existente o de alguien sin cuenta, agregado a
// mano por Gerencia) y "feedback_entries" (cada nota individual dentro de
// esa ficha).
//
// Interpretación marcada para el informe: tu pedido decía "categoría
// opcional (8 opciones)" pero no las nombraba — elegí 8 categorías
// genéricas de desempeño para un cine; si no son las que tenías en mente,
// es un array (FEEDBACK_CATEGORIES, acá abajo) que se cambia en un minuto.
// ---------------------------------------------------------------------
const FEEDBACK_TYPES = ['positivo', 'a_mejorar'];
const FEEDBACK_CATEGORIES = [
  'puntualidad',
  'atencion_al_cliente',
  'trabajo_en_equipo',
  'iniciativa',
  'cumplimiento_de_tareas',
  'presentacion_uniforme',
  'seguridad_e_higiene',
  'actitud_companerismo',
];

async function migrateDevolucionesTables(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";

  await db.exec(`
    CREATE TABLE IF NOT EXISTS people_profiles (
      id ${idType},
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id) ON DELETE CASCADE,
      archived INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS feedback_entries (
      id ${idType},
      person_id INTEGER NOT NULL REFERENCES people_profiles(id) ON DELETE CASCADE,
      fecha TEXT NOT NULL,
      tipo TEXT NOT NULL CHECK (tipo IN (${FEEDBACK_TYPES.map((t) => `'${t}'`).join(',')})),
      categoria TEXT CHECK (categoria IS NULL OR categoria IN (${FEEDBACK_CATEGORIES.map((c) => `'${c}'`).join(',')})),
      texto TEXT NOT NULL,
      se_le_dio INTEGER NOT NULL DEFAULT 0,
      respuesta TEXT,
      author_id INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now},
      updated_at ${ts} DEFAULT ${now},
      hidden_by INTEGER REFERENCES users(id),
      hidden_reason TEXT,
      hidden_at ${ts}
    );
  `);

  // Un usuario existente solo puede tener UNA ficha ("sin duplicados",
  // pedido explícito) — las personas sin usuario (user_id NULL) no entran
  // en esta restricción, puede haber varias con el mismo nombre. Índice
  // único PARCIAL (WHERE user_id IS NOT NULL): sintaxis soportada tanto por
  // SQLite como por Postgres, así que es la misma sentencia para los dos.
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS people_profiles_user_id_uidx ON people_profiles(user_id) WHERE user_id IS NOT NULL`);
}

async function migrateRonda10Indexes() {
  await db.exec(`
    CREATE INDEX IF NOT EXISTS people_profiles_sucursal_id_idx ON people_profiles(sucursal_id);
    CREATE INDEX IF NOT EXISTS people_profiles_archived_idx ON people_profiles(archived);
    CREATE INDEX IF NOT EXISTS feedback_entries_person_id_idx ON feedback_entries(person_id);
    CREATE INDEX IF NOT EXISTS feedback_entries_fecha_idx ON feedback_entries(fecha);
  `);
}

// Ronda 15, punto 5: tabla de auditoría. "actor_id" puede quedar NULL (por
// ejemplo, un intento de login fallido contra un usuario inexistente no
// tiene actor conocido) — se guarda igual "actor_name"/"actor_role" como
// texto plano por las dudas de que el usuario actor se borre después (no
// hay ON DELETE CASCADE a propósito: el registro de auditoría tiene que
// sobrevivir aunque el usuario que hizo la acción, o el usuario afectado,
// se borren más adelante). "target_id" es quién/qué fue afectado (otro
// usuario, un backup, una exportación); "detail" es texto libre corto
// (ej. "rol: supervisor -> staff_operaciones"), nunca datos sensibles
// (nunca password_hash ni la contraseña en texto plano).
async function migrateAuditLogTable(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";
  await db.exec(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id ${idType},
      action TEXT NOT NULL,
      actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_name TEXT,
      actor_role TEXT,
      target_type TEXT,
      target_id INTEGER,
      detail TEXT,
      ip TEXT,
      created_at ${ts} DEFAULT ${now}
    );
  `);
  await db.exec(`
    CREATE INDEX IF NOT EXISTS audit_log_created_at_idx ON audit_log(created_at);
    CREATE INDEX IF NOT EXISTS audit_log_actor_id_idx ON audit_log(actor_id);
    CREATE INDEX IF NOT EXISTS audit_log_action_idx ON audit_log(action);
  `);
}

// Ronda 16, punto 2/3: "obj_type" distingue el tipo de objetivo individual
// — 'numeric' (valor numérico diario + meta, el comportamiento de siempre,
// y el default para no romper los objetivos que ya existen) o 'list'
// (lista de ítems, punto 3). "target_value"/"target_unit" son la meta de
// referencia y su unidad ($ , cantidad, butacas, etc.), solo tienen
// sentido para 'numeric' — para 'list' el avance sale de los ítems (ver
// migrateObjectiveItemsTable), no de estos dos campos, que quedan NULL.
// "value" en el check-in diario es el valor numérico del día (solo
// 'numeric'; para 'list' el check-in diario de nota+foto se sigue
// llenando igual que siempre, pero sin este campo).
async function migrateObjectiveTypeColumns(isPg) {
  if (!(await columnExists('personal_objectives', 'obj_type', isPg))) {
    await db.exec("ALTER TABLE personal_objectives ADD COLUMN obj_type TEXT NOT NULL DEFAULT 'numeric'");
  }
  if (!(await columnExists('personal_objectives', 'target_value', isPg))) {
    await db.exec('ALTER TABLE personal_objectives ADD COLUMN target_value REAL');
  }
  if (!(await columnExists('personal_objectives', 'target_unit', isPg))) {
    await db.exec('ALTER TABLE personal_objectives ADD COLUMN target_unit TEXT');
  }
  if (!(await columnExists('personal_objective_checkins', 'value', isPg))) {
    await db.exec('ALTER TABLE personal_objective_checkins ADD COLUMN value REAL');
  }
}

// Ronda 16, punto 3: ítems de un objetivo tipo "Lista" (ej. cada butaca a
// revisar). "volvio_a_pasar" es el caso explícito del pedido (una butaca
// que vuelve a sonar después de tratada) — es un estado propio, no un
// booleano "hecho/no hecho", para poder distinguirlo de "pendiente" (nunca
// tratado) en la lista.
async function migrateObjectiveItemsTable(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";
  await db.exec(`
    CREATE TABLE IF NOT EXISTS personal_objective_items (
      id ${idType},
      objective_id INTEGER NOT NULL REFERENCES personal_objectives(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','hecho','volvio_a_pasar')),
      position INTEGER NOT NULL DEFAULT 0,
      created_at ${ts} DEFAULT ${now}
    );
  `);
}

// Ronda 20, puntos 1 y 2: tercer tipo de objetivo "promedio_diario" (junto a
// 'numeric'/'list', ver migrateObjectiveTypeColumns más arriba) y los 4
// niveles de meta. "target_value" (ya existía) sigue siendo "Meta" (la
// obligatoria); se agregan target_base/target_buena/target_destacada
// (opcionales). Ninguna se valida con CHECK de SQL (SQLite y Postgres la
// escriben distinto y ya hay precedente en este archivo de no usar CHECK
// para esto -- se valida en la capa de la app, en personal_objectives.js).
// "target_is_money" (punto 3, acotado por Rocío a "por el momento solo
// objetivos de percápita"): marca qué objetivos muestran/interpretan sus
// metas y cargas diarias en formato argentino con $ -- default 0 (ningún
// objetivo existente cambia de comportamiento), se prende a mano al crear/
// editar un objetivo de tipo 'promedio_diario' (o 'numeric').
async function migrateObjectiveGoalLevelsColumns(isPg) {
  if (!(await columnExists('personal_objectives', 'target_base', isPg))) {
    await db.exec('ALTER TABLE personal_objectives ADD COLUMN target_base REAL');
  }
  if (!(await columnExists('personal_objectives', 'target_buena', isPg))) {
    await db.exec('ALTER TABLE personal_objectives ADD COLUMN target_buena REAL');
  }
  if (!(await columnExists('personal_objectives', 'target_destacada', isPg))) {
    await db.exec('ALTER TABLE personal_objectives ADD COLUMN target_destacada REAL');
  }
  if (!(await columnExists('personal_objectives', 'target_is_money', isPg))) {
    await db.exec('ALTER TABLE personal_objectives ADD COLUMN target_is_money INTEGER NOT NULL DEFAULT 0');
  }
}

// Ronda 20, punto 1: un valor por día para un objetivo 'promedio_diario' --
// tabla APARTE de personal_objective_checkins a propósito (esa exige nota de
// 30+ caracteres y casi siempre foto, pensada para el seguimiento de
// desempeño de 'numeric'/'list'; acá Rocío pide "un valor, ya calculado por
// él", sin nota ni foto). UNIQUE(objective_id, value_date) es lo que hace
// posible el "si se carga dos veces la misma fecha, vale la última carga
// (se reemplaza, no se suma ni cuenta doble)" como un UPDATE real en vez de
// "insertar de nuevo y long que el cálculo ignore la fila vieja" -- así
// "queda registrado quién la cambió" (updated_by/updated_at) es un dato real
// y no hay que inventarlo a partir del historial.
async function migrateObjectiveDailyValuesTable(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";
  await db.exec(`
    CREATE TABLE IF NOT EXISTS personal_objective_daily_values (
      id ${idType},
      objective_id INTEGER NOT NULL REFERENCES personal_objectives(id) ON DELETE CASCADE,
      value_date TEXT NOT NULL,
      value REAL NOT NULL,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at ${ts} DEFAULT ${now},
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at ${ts}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS personal_objective_daily_values_uidx ON personal_objective_daily_values(objective_id, value_date);
  `);
}

// Ronda 20, punto 4: comentarios en objetivos -- "objective_comments" con
// DOS referencias opcionales ("responder a una carga") en vez de la única
// "checkin_id" que menciona el pedido como ejemplo técnico: hace falta
// poder referenciar tanto una fila de personal_objective_checkins (carga
// diaria de 'numeric'/'list') COMO una de personal_objective_daily_values
// (carga de 'promedio_diario', que no pasa por personal_objective_checkins)
// -- el pedido pide explícitamente que los comentarios funcionen en los
// TRES tipos de objetivo (ver prueba 3 del checklist). Ambas nulas =
// comentario de la "Conversación del objetivo" general. Mismo patrón que
// rutina_instance_comments/rutina_instance_reads (Ronda 14, punto 3) para
// el globito de no leídos -- ver migrateRutinaInstanceCommentsTable/
// migrateRutinaInstanceReadsTable y su comentario largo sobre por qué
// last_opened_at tiene que guardarse con el mismo formato de texto que
// created_at (nowSqlTimestamp(), no new Date().toISOString()).
async function migrateObjectiveCommentsTables(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";
  await db.exec(`
    CREATE TABLE IF NOT EXISTS objective_comments (
      id ${idType},
      objective_id INTEGER NOT NULL REFERENCES personal_objectives(id) ON DELETE CASCADE,
      checkin_id INTEGER REFERENCES personal_objective_checkins(id) ON DELETE CASCADE,
      daily_value_id INTEGER REFERENCES personal_objective_daily_values(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      body TEXT NOT NULL,
      created_at ${ts} DEFAULT ${now},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS objective_comments_objective_id_idx ON objective_comments(objective_id);

    CREATE TABLE IF NOT EXISTS objective_comment_reads (
      objective_id INTEGER NOT NULL REFERENCES personal_objectives(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_opened_at ${ts},
      PRIMARY KEY (objective_id, user_id)
    );
  `);
}

// Ronda 20, punto 3: corrección puntual pedida por Rocío -- "Percap de este
// mes (Noviembre)" quedó con meta 6.9 (Number("6.900") tomó el punto como
// decimal) y hay que convertirlo a 'promedio_diario' con meta base 6.500 y
// meta 6.900, SIN perder lo ya cargado. Se busca por título exacto (con y
// sin mayúsculas/espacios de más) a propósito: si no hay NINGUNA coincidencia
// o hay MÁS DE UNA, no se toca nada y se deja constancia en el log -- un
// ajuste de datos en producción nunca debe adivinar sobre qué fila actuar.
// Lo ya cargado (si el objetivo era 'numeric') vivía en
// personal_objective_checkins.value -- se migra UN valor por día a
// personal_objective_daily_values con el mismo criterio de "el último
// cargado ese día gana" que ya usa computeAccumulatedValue en
// personal_objectives.js (ver toDayStr ahí sobre por qué nunca se usa
// substr()/una función de fecha de SQL para esto -- mismo motivo acá:
// created_at llega como string en SQLite y como objeto Date en Postgres).
async function convertPercapObjectiveToPromedioDiario() {
  const MIGRATION = 'ronda20_convert_percap_objective_v1';
  if (await migrationApplied(MIGRATION)) return;
  function toDayStrLocal(createdAt) {
    if (createdAt instanceof Date) return createdAt.toISOString().slice(0, 10);
    return String(createdAt).slice(0, 10);
  }
  const candidates = await db.all(
    `SELECT * FROM personal_objectives WHERE LOWER(TRIM(title)) = LOWER(TRIM(?))`,
    ['Percap de este mes (Noviembre)']
  );
  if (candidates.length !== 1) {
    console.log(
      `Ronda 20, punto 3: se buscó el objetivo "Percap de este mes (Noviembre)" para convertirlo a "Promedio diario" -- se encontraron ${candidates.length} coincidencia(s) (se esperaba exactamente 1), así que NO SE TOCÓ NADA. Si el objetivo existe con otro título, hay que convertirlo a mano desde la pantalla de Objetivos.`
    );
    await markMigrationApplied(MIGRATION);
    return;
  }
  const obj = candidates[0];
  if (obj.obj_type === 'numeric') {
    const rows = await db.all(
      'SELECT value, created_at, created_by FROM personal_objective_checkins WHERE objective_id = ? AND value IS NOT NULL ORDER BY id ASC',
      [obj.id]
    );
    const byDay = new Map();
    for (const r of rows) byDay.set(toDayStrLocal(r.created_at), r); // el último de ese día (ASC) pisa al anterior
    // Chequeo-y-después-inserto en vez de "ON CONFLICT" (sin precedente en
    // este archivo, y esta migración corre UNA sola vez por MIGRATION key
    // de todos modos -- no hace falta nada más fino que esto, en ningún
    // motor).
    for (const [day, r] of byDay) {
      const exists = await db.get(
        'SELECT 1 FROM personal_objective_daily_values WHERE objective_id = ? AND value_date = ?',
        [obj.id, day]
      );
      if (!exists) {
        await db.run(
          'INSERT INTO personal_objective_daily_values (objective_id, value_date, value, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
          [obj.id, day, r.value, r.created_by, r.created_at]
        );
      }
    }
    console.log(`Ronda 20, punto 3: migrados ${byDay.size} día(s) de carga de "${obj.title}" (#${obj.id}) desde los check-ins viejos a la tabla de valores diarios de "Promedio diario".`);
  }
  await db.run(
    `UPDATE personal_objectives SET obj_type = 'promedio_diario', target_value = 6900, target_base = 6500, target_is_money = 1 WHERE id = ?`,
    [obj.id]
  );
  console.log(`Ronda 20, punto 3: objetivo "${obj.title}" (#${obj.id}) convertido a "Promedio diario" -- meta base $6.500, meta $6.900 (meta buena y destacada quedan sin cargar, las completa Rocío).`);
  await markMigrationApplied(MIGRATION);
}

// Ronda 20, punto 3: "buscar otras metas o valores que parezcan haber
// perdido los miles... y listarlos para que yo confirme antes de
// corregirlos" -- esto NUNCA corrige nada solo, solo lo deja escrito en el
// log del servidor (Render > Logs) para que Rocío lo revise. Heurística
// simple y declarada como tal: una meta/base/buena/destacada puesta y
// menor a 100 es rara para un monto en pesos (perder ",000" de los miles da
// justamente números así de chicos) -- puede perfectamente ser un objetivo
// de cantidad (no de plata) cuya meta real ES chica, así que esto es una
// LISTA PARA REVISAR, nunca una corrección automática.
async function reportSuspiciousObjectiveTargets() {
  const MIGRATION = 'ronda20_report_suspicious_targets_v1';
  if (await migrationApplied(MIGRATION)) return;
  const rows = await db.all(
    `SELECT id, title, target_value, target_base, target_buena, target_destacada FROM personal_objectives
     WHERE (target_value IS NOT NULL AND target_value > 0 AND target_value < 100)
        OR (target_base IS NOT NULL AND target_base > 0 AND target_base < 100)
        OR (target_buena IS NOT NULL AND target_buena > 0 AND target_buena < 100)
        OR (target_destacada IS NOT NULL AND target_destacada > 0 AND target_destacada < 100)`
  );
  if (rows.length === 0) {
    console.log('Ronda 20, punto 3: no se encontraron metas de objetivos sospechosas de haber perdido los miles (ningún target menor a 100 cargado).');
  } else {
    console.log(
      `Ronda 20, punto 3: OJO -- ${rows.length} objetivo(s) con una meta menor a 100 (posible "6.900" guardado como "6.9"). Revisar y corregir A MANO desde Objetivos si corresponde, NO se tocó nada automáticamente:\n`
      + rows.map((r) => `  - #${r.id} "${r.title}": meta=${r.target_value ?? '—'} base=${r.target_base ?? '—'} buena=${r.target_buena ?? '—'} destacada=${r.target_destacada ?? '—'}`).join('\n')
    );
  }
  await markMigrationApplied(MIGRATION);
}

// Ronda 17, punto 1: Ranking Mensual — Empleado del Mes.
async function migrateRankingTables(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";
  // "El ranking debe reiniciarse automáticamente al comenzar cada mes... no
  // perder ni sobrescribir información de meses anteriores": en vez de
  // resetear nada, cada usuario tiene una fila de puntos POR MES (month =
  // 'YYYY-MM'). Un mes nuevo simplemente no tiene fila todavía -- se crea
  // sola, con el valor inicial configurado, la primera vez que hace falta
  // (ver ensureRankingRow en routes/ranking.js). Así el "reinicio" es
  // automático y ningún mes anterior se toca ni se borra jamás.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS ranking_points (
      id ${idType},
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      points INTEGER NOT NULL DEFAULT 0,
      updated_at ${ts} DEFAULT ${now}
    );
  `);
  await db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS ranking_points_uidx ON ranking_points(user_id, month)
  `);
  // Historial de movimientos: registra cada suma/resta por separado (nunca
  // se edita ni se borra) -- de acá sale "quién lo hizo", "cuándo" y "por
  // qué", visible solo para Gerencia (nunca para Staff, ver ranking.js).
  await db.exec(`
    CREATE TABLE IF NOT EXISTS ranking_point_movements (
      id ${idType},
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      delta INTEGER NOT NULL,
      reason TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now}
    );
  `);
  await db.exec(`
    CREATE INDEX IF NOT EXISTS ranking_point_movements_user_month_idx ON ranking_point_movements(user_id, month)
  `);
  // "Cada empleado comienza el mes con una cantidad inicial de puntos
  // establecida por el gerente o supervisor (por ejemplo, 100)": un único
  // valor configurable (no por empleado) -- se guarda junto con el resto de
  // la configuración general de la app.
  if (!(await columnExists('app_settings', 'ranking_initial_points', isPg))) {
    await db.exec('ALTER TABLE app_settings ADD COLUMN ranking_initial_points INTEGER NOT NULL DEFAULT 100');
  }
}

// Ronda 18, punto 2: columnas nuevas para "Anular" un movimiento de
// Ranking cargado por error -- no se borra (el historial completo tiene
// que quedar, incluidos los errores), se marca tachado con quién lo anuló,
// cuándo y por qué, y se registra el movimiento inverso (ver POST
// /api/ranking/movements/:id/void en routes/ranking.js) para que la suma
// de puntos quede bien sin tener que recalcular nada por fuera.
async function migrateRankingMovementVoidColumns(isPg) {
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  if (!(await columnExists('ranking_point_movements', 'voided_at', isPg))) {
    await db.exec(`ALTER TABLE ranking_point_movements ADD COLUMN voided_at ${ts}`);
  }
  if (!(await columnExists('ranking_point_movements', 'voided_by', isPg))) {
    await db.exec('ALTER TABLE ranking_point_movements ADD COLUMN voided_by INTEGER REFERENCES users(id)');
  }
  if (!(await columnExists('ranking_point_movements', 'void_reason', isPg))) {
    await db.exec('ALTER TABLE ranking_point_movements ADD COLUMN void_reason TEXT');
  }
  // El movimiento inverso que genera "Anular" (la resta de puntos) apunta
  // al original que anula, para poder mostrarlos relacionados en el
  // historial ("Anulado por este movimiento") y para que un movimiento
  // inverso no pueda, a su vez, volver a anularse.
  if (!(await columnExists('ranking_point_movements', 'voids_movement_id', isPg))) {
    await db.exec('ALTER TABLE ranking_point_movements ADD COLUMN voids_movement_id INTEGER REFERENCES ranking_point_movements(id)');
  }
  // Clave de idempotencia opcional que manda el frontend (ver
  // withButtonLoading/postIdempotent en public/js/api.js): si dos
  // pedidos llegan con la misma clave (por un doble clic, un reintento de
  // red, etc.), el segundo no inserta un movimiento nuevo -- devuelve el
  // que ya se había creado con esa misma clave.
  if (!(await columnExists('ranking_point_movements', 'idempotency_key', isPg))) {
    await db.exec('ALTER TABLE ranking_point_movements ADD COLUMN idempotency_key TEXT');
  }
  // Índice único PARCIAL (solo cuando hay clave -- la mayoría de los
  // movimientos viejos no tienen una): tanto SQLite como Postgres
  // soportan "WHERE" en CREATE UNIQUE INDEX con la misma sintaxis.
  await db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS ranking_movements_idempotency_uidx
    ON ranking_point_movements(idempotency_key) WHERE idempotency_key IS NOT NULL
  `);
}

// Ronda 18, punto 1: ver sucursalScopedManagementIds en routes/tasks.js
// para el criterio nuevo completo. ESTA función corrige, UNA sola vez, los
// avisos de "Rutina terminada, pendiente de validar" que ya se habían
// mandado ANTES de esta ronda con el query viejo (sin filtrar por
// sucursal) -- a un gerente de OTRA sucursal que la de la rutina.
//
// Esos avisos viejos no tienen sucursal_id guardado (la columna es nueva
// de esta ronda), así que hay que reconstruirla: se busca, por cada aviso
// de este tipo sin sucursal_id, la instancia de rutina terminada cuyo
// título y fecha coincidan con los que quedaron en el título/cuerpo del
// aviso (son los únicos datos que guardaba antes). Cuando ese cruce da
// UNA sola instancia posible, se usa su sucursal para completar
// notifications.sucursal_id (de paso, deja el dato bien para cualquier
// auditoría futura) y recién ahí se borran -- SOLO de notification_recipients,
// nunca la notificación entera, porque a los destinatarios que sí
// correspondían (supervisores y gerencia de la sucursal correcta) el aviso
// les sigue sirviendo -- los registros de quien NO debería haberlo
// recibido según el criterio nuevo (sucursalScopedManagementIds).
//
// Cuando el cruce da CERO o MÁS DE UNA instancia posible (puede pasar si
// dos sucursales tienen una rutina con el mismo título programada para el
// mismo día), no se toca nada -- mejor dejar un aviso de más sin corregir
// que arriesgarse a borrarle a alguien un aviso que sí le correspondía.
// Esos casos ambiguos quedan contados en el log del servidor (Render,
// pestaña Logs) para que Rocío los revise a mano si quiere.
async function fixRutinaTerminadaNotificationScope() {
  const MIGRATION = 'ronda18_fix_rutina_terminada_notification_scope_v1';
  if (await migrationApplied(MIGRATION)) return;

  const pending = await db.all(
    `SELECT id, title, body FROM notifications WHERE title LIKE 'Rutina terminada, pendiente de validar: %' AND sucursal_id IS NULL`
  );

  let backfilled = 0;
  let ambiguous = 0;
  let recipientsRemoved = 0;

  for (const n of pending) {
    const titleMatch = /^Rutina terminada, pendiente de validar: "(.*)"$/.exec(n.title || '');
    const dateMatch = /^Vencía el (\d{4}-\d{2}-\d{2})\.$/.exec(n.body || '');
    if (!titleMatch || !dateMatch) { ambiguous += 1; continue; }
    const candidates = await db.all(
      `SELECT sucursal_id FROM rutina_instances WHERE status = 'terminada' AND title = ? AND scheduled_date = ?`,
      [titleMatch[1], dateMatch[1]]
    );
    if (candidates.length !== 1) { ambiguous += 1; continue; }
    const sucursalId = candidates[0].sucursal_id;
    await db.run('UPDATE notifications SET sucursal_id = ? WHERE id = ?', [sucursalId, n.id]);
    backfilled += 1;

    const recipients = await db.all(
      `SELECT nr.user_id, u.role FROM notification_recipients nr
       JOIN users u ON u.id = nr.user_id
       WHERE nr.notification_id = ? AND u.role IN ('admin_general', 'directora_operaciones', 'gerente_operaciones')`,
      [n.id]
    );
    for (const r of recipients) {
      const assigned = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [r.user_id]);
      const assignedIds = assigned.map((a) => a.sucursal_id);
      // Mismo criterio que sucursalScopedManagementIds: sin sucursal
      // asignada = recibe todo (no se le borra nada); con sucursal(es)
      // asignada(s) que NO incluyen la de este aviso, se le borra.
      if (assignedIds.length > 0 && !assignedIds.includes(sucursalId)) {
        await db.run('DELETE FROM notification_recipients WHERE notification_id = ? AND user_id = ?', [n.id, r.user_id]);
        recipientsRemoved += 1;
      }
    }
  }

  console.log(
    `Ronda 18, punto 1: revisados ${pending.length} aviso(s) viejo(s) de "Rutina terminada" sin sucursal registrada -- `
    + `${backfilled} se pudieron ubicar (y se les completó la sucursal), ${ambiguous} quedaron ambiguos (sin tocar), `
    + `${recipientsRemoved} destinatario(s) de gerencia de otra sucursal, borrados de esos avisos.`
  );
  await markMigrationApplied(MIGRATION);
}

// Ronda 18, punto 2: antes de esta ronda, un doble clic (o un reintento de
// red) en "Guardar" de +/- Puntos insertaba el mismo movimiento dos veces
// -- el caso real reportado fue el de Sabrina Pino, con el mismo movimiento
// cargado dos veces a las 00:22 del 08/11. Esta migración corre UNA sola
// vez y anula (nunca borra) los duplicados que ya existan en la base, con
// el mismo mecanismo de "Anular" que ahora usa Gerencia a mano: deja el
// original tachado, inserta un movimiento inverso que resta los puntos, y
// registra quién/cuándo lo anuló (acá, el propio sistema).
//
// Un "duplicado" es: mismo empleado + mismo autor + mismos puntos (delta) +
// mismo motivo (reason), con menos de 10 segundos de diferencia -- la
// misma ventana de 10s que usa el chequeo de idempotencia para pedidos sin
// clave propia (ver POST /api/ranking/movements). Dentro de un grupo así,
// se conserva el PRIMERO (orden cronológico) y se anula cualquier otro que
// esté a menos de 10s del último que se conservó -- así, si hubiera 3
// copias seguidas del mismo clic, las 3 quedan resueltas (se anulan la 2da
// y la 3ra contra la 1ra), en vez de comparar siempre contra la primera y
// dejar pasar una 3ra que esté a más de 10s de esa pero pegada a la 2da.
//
// Se excluyen de este análisis los movimientos ya anulados y los
// movimientos que SON una anulación (voids_movement_id no nulo) -- esos
// nunca deberían tratarse como "el mismo movimiento cargado de nuevo".
async function voidDuplicateRankingMovements() {
  const MIGRATION = 'ronda18_void_duplicate_ranking_movements_v1';
  if (await migrationApplied(MIGRATION)) return;

  // Se atribuye la anulación automática a algún admin_general/directora de
  // operaciones existente (si hay uno), para que en el historial se vea
  // "Anulado por <nombre>" en lugar de un autor vacío; si no hubiera
  // ninguno (no debería pasar), se deja sin asignar (voided_by admite NULL).
  const admin = await db.get(
    `SELECT id FROM users WHERE role IN ('admin_general', 'directora_operaciones') AND active = 1 ORDER BY id LIMIT 1`
  );
  const systemUserId = admin ? admin.id : null;
  const VOID_REASON = 'Duplicado detectado automáticamente (Ronda 18): el mismo movimiento se cargó dos veces en menos de 10 segundos (doble clic o reintento).';

  const rows = await db.all(
    `SELECT id, user_id, month, delta, reason, created_by, created_at FROM ranking_point_movements
     WHERE voided_at IS NULL AND voids_movement_id IS NULL
     ORDER BY user_id, created_by, delta, reason, created_at`
  );

  const groups = new Map();
  for (const r of rows) {
    const key = `${r.user_id}|${r.created_by}|${r.delta}|${r.reason || ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }

  // Nota (fix post-Ronda 19): created_at llega como string en SQLite (TEXT,
  // "YYYY-MM-DD HH:MM:SS") pero como objeto Date nativo en Postgres (columna
  // TIMESTAMP vía el driver `pg`) -- esta función solo se probó contra
  // SQLite, así que el .replace() de abajo rompía en producción (Postgres)
  // con "created_at.replace is not a function". parseCreatedAt soporta
  // ambos casos.
  const parseCreatedAt = (value) => {
    if (value instanceof Date) return value.getTime();
    const s = String(value);
    return new Date(s.replace(' ', 'T') + (s.includes('Z') ? '' : 'Z')).getTime();
  };

  let voided = 0;
  const voidedDetails = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    let lastKeptTime = parseCreatedAt(group[0].created_at);
    let lastKeptId = group[0].id;
    for (let i = 1; i < group.length; i++) {
      const cur = group[i];
      const curTime = parseCreatedAt(cur.created_at);
      if (Number.isFinite(curTime) && Number.isFinite(lastKeptTime) && Math.abs(curTime - lastKeptTime) <= 10000) {
        const nowIso = isPgNow();
        await db.transaction(async (tx) => {
          await tx.run(
            'UPDATE ranking_point_movements SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?',
            [nowIso, systemUserId, VOID_REASON, cur.id]
          );
          await tx.run(
            'INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, voids_movement_id) VALUES (?, ?, ?, ?, ?, ?)',
            [cur.user_id, cur.month, -cur.delta, `Anulación automática de "${cur.reason || 'sin motivo'}" (duplicado)`, systemUserId, cur.id]
          );
          await tx.run(
            'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ?',
            [-cur.delta, nowIso, cur.user_id, cur.month]
          );
        });
        voided += 1;
        voidedDetails.push({ id: cur.id, user_id: cur.user_id, month: cur.month, delta: cur.delta, reason: cur.reason, created_at: cur.created_at });
        // No se actualiza lastKeptTime/lastKeptId: éste se anuló contra el
        // mismo "conservado" de antes, no pasa a ser el nuevo punto de
        // referencia.
      } else {
        lastKeptTime = curTime;
        lastKeptId = cur.id;
      }
    }
  }

  console.log(
    `Ronda 18, punto 2: revisados los movimientos de ranking existentes en busca de duplicados (mismo empleado/autor/puntos/motivo a menos de 10s) -- ${voided} anulado(s) automáticamente.`
    + (voided > 0 ? ` Detalle: ${JSON.stringify(voidedDetails)}` : '')
  );
  await markMigrationApplied(MIGRATION);
}

function isPgNow() {
  return new Date().toISOString();
}

// ---------------------------------------------------------------------
// Ronda 19: catálogo de ítems de evaluación de Ranking (reemplaza/completa
// la carga manual de puntos por una carga por checklist, con ítems
// predefinidos y sus puntos).
//
// ranking_categories / ranking_items: el catálogo en sí, administrable
// desde "Ranking > Ítems" (ver routes/ranking_items.js). "points" puede ser
// NULL -- hay un caso real en el catálogo inicial (ver
// ranking_catalog_data.js) de un ítem sin puntaje todavía definido, que se
// carga inactivo hasta que Gerencia le ponga un valor.
//
// ranking_evaluations / ranking_evaluation_items: una evaluación por
// carga (staff + autor + fecha + categorías + comentario + total) con un
// renglón por ítem tildado, copiando texto/puntos del catálogo EN ESE
// MOMENTO (si después se edita el catálogo, lo ya evaluado no cambia).
// "qty" permite tildar el mismo ítem más de una vez en la misma carga
// (pedido opcional del punto 2, ej. "Llegada tarde" x2).
//
// Cada evaluación guardada deja TAMBIÉN una fila en
// ranking_point_movements (con evaluation_id apuntando a ella) para que
// aparezca en el mismo historial unificado que ya usa la carga manual --
// así no hace falta un historial aparte ni mezclar dos fuentes distintas
// en la pantalla. sucursal_id en el movimiento (y en la evaluación) es la
// sucursal EN LA QUE se hizo la carga -- hace falta guardarla aparte
// porque un staff puede tener más de una sucursal asignada (ver
// rankedStaffInScope en routes/ranking.js) y, en ese caso, la sucursal no
// se puede deducir solo del staff evaluado.
async function migrateRankingChecklistTables(isPg) {
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";

  await db.exec(`
    CREATE TABLE IF NOT EXISTS ranking_categories (
      id ${idType},
      name TEXT NOT NULL UNIQUE,
      display_order INTEGER NOT NULL DEFAULT 999,
      active INTEGER NOT NULL DEFAULT 1,
      created_at ${ts} DEFAULT ${now}
    );
  `);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS ranking_items (
      id ${idType},
      category_id INTEGER NOT NULL REFERENCES ranking_categories(id) ON DELETE CASCADE,
      subgroup TEXT,
      text TEXT NOT NULL,
      item_type TEXT NOT NULL CHECK (item_type IN ('positivo', 'negativo')),
      points INTEGER,
      active INTEGER NOT NULL DEFAULT 1,
      display_order INTEGER NOT NULL DEFAULT 999,
      created_at ${ts} DEFAULT ${now}
    );
  `);
  await db.exec(`CREATE INDEX IF NOT EXISTS ranking_items_category_idx ON ranking_items(category_id)`);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS ranking_evaluations (
      id ${idType},
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      sucursal_id INTEGER REFERENCES sucursales(id),
      created_by INTEGER REFERENCES users(id),
      comment TEXT,
      total INTEGER NOT NULL DEFAULT 0,
      created_at ${ts} DEFAULT ${now},
      voided_at ${ts},
      voided_by INTEGER REFERENCES users(id),
      void_reason TEXT
    );
  `);
  await db.exec(`CREATE INDEX IF NOT EXISTS ranking_evaluations_user_month_idx ON ranking_evaluations(user_id, month)`);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS ranking_evaluation_items (
      id ${idType},
      evaluation_id INTEGER NOT NULL REFERENCES ranking_evaluations(id) ON DELETE CASCADE,
      item_id INTEGER REFERENCES ranking_items(id),
      category_id INTEGER REFERENCES ranking_categories(id),
      category_name TEXT NOT NULL,
      item_text TEXT NOT NULL,
      item_type TEXT NOT NULL CHECK (item_type IN ('positivo', 'negativo')),
      points INTEGER NOT NULL,
      qty INTEGER NOT NULL DEFAULT 1,
      voided_at ${ts},
      voided_by INTEGER REFERENCES users(id),
      void_reason TEXT
    );
  `);
  await db.exec(`CREATE INDEX IF NOT EXISTS ranking_evaluation_items_eval_idx ON ranking_evaluation_items(evaluation_id)`);

  // El movimiento que representa una evaluación completa en el historial
  // unificado (ver arriba) necesita saber de qué evaluación viene (para
  // poder desplegarla) y en qué sucursal se cargó (para reportes/alcance).
  if (!(await columnExists('ranking_point_movements', 'evaluation_id', isPg))) {
    await db.exec('ALTER TABLE ranking_point_movements ADD COLUMN evaluation_id INTEGER REFERENCES ranking_evaluations(id)');
  }
  if (!(await columnExists('ranking_point_movements', 'sucursal_id', isPg))) {
    await db.exec('ALTER TABLE ranking_point_movements ADD COLUMN sucursal_id INTEGER REFERENCES sucursales(id)');
  }
}

// Carga el catálogo inicial (239 ítems, ver ranking_catalog_data.js) UNA
// sola vez -- si Gerencia después edita/desactiva/reordena ítems desde
// "Ranking > Ítems", un reinicio del servidor nunca tiene que volver a
// pisar esos cambios. Si la carga se interrumpiera a mitad de camino (ej.
// el servidor se reinicia en medio), 'migrationApplied' todavía no se
// marcó, así que el próximo arranque la vuelve a intentar completa -- no
// hay problema de duplicados porque las categorías son UNIQUE por nombre
// y los ítems de esta migración en particular no se tocan a mano antes de
// que termine.
async function seedRankingChecklistCatalog() {
  const MIGRATION = 'ronda19_seed_ranking_checklist_catalog_v1';
  if (await migrationApplied(MIGRATION)) return;

  const categoryIds = {};
  let catOrder = 1;
  for (const row of RANKING_CATALOG) {
    const name = row[0];
    if (categoryIds[name] !== undefined) continue;
    const existing = await db.get('SELECT id FROM ranking_categories WHERE name = ?', [name]);
    if (existing) { categoryIds[name] = existing.id; continue; }
    const r = await db.run(
      'INSERT INTO ranking_categories (name, display_order) VALUES (?, ?)',
      [name, catOrder]
    );
    categoryIds[name] = r.lastInsertRowid;
    catOrder += 1;
  }

  let itemOrder = 1;
  let inserted = 0;
  let inactiveNoPoints = 0;
  const inactiveList = [];
  for (const [categoryName, subgroup, itemType, text, points] of RANKING_CATALOG) {
    const categoryId = categoryIds[categoryName];
    // Ronda 19, punto 1 (pedido explícito): el único ítem del catálogo
    // inicial sin puntaje definido ("apagado de lámpara", positivo) se
    // carga INACTIVO y sin puntos, para que Gerencia le ponga el valor y
    // lo active desde Ranking > Ítems -- no se inventa ningún puntaje acá.
    const active = points === null ? 0 : 1;
    if (active === 0) { inactiveNoPoints += 1; inactiveList.push(text); }
    await db.run(
      'INSERT INTO ranking_items (category_id, subgroup, text, item_type, points, active, display_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [categoryId, subgroup, text, itemType, points, active, itemOrder]
    );
    inserted += 1;
    itemOrder += 1;
  }

  console.log(
    `Ronda 19: catálogo inicial de Ranking cargado -- ${Object.keys(categoryIds).length} categoría(s), `
    + `${inserted} ítem(s) (${inactiveNoPoints} inactivo(s) sin puntaje: ${inactiveList.join(', ') || 'ninguno'}).`
  );
  await markMigrationApplied(MIGRATION);
}

module.exports = {
  init,
  RUTINA_SECTORS, RUTINA_RESPONSIBLE_TYPES, RUTINA_FREQUENCIES, RUTINA_MOMENTS, RUTINA_INSTANCE_STATUSES,
  FEEDBACK_TYPES, FEEDBACK_CATEGORIES,
};
