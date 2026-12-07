// Base de prueba CON VOLUMEN para el chequeo de rendimiento. Los datos son de
// relleno (solo sirven para medir tiempos); nunca se cargan en la base real.
// Uso: SQLITE_PATH=<base de prueba nueva> node setup-db.js
require('../proyeccion/guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const db = require(path.join(REPO, 'src/db'));
const { hashPassword } = require(path.join(REPO, 'src/auth'));
const PASSWORD = process.env.TEST_PASSWORD || 'PruebaSegura2026';

// "Foto" de relleno: data URL del tamaño de una foto comprimida por la app.
const foto = (kb) => 'data:image/jpeg;base64,' + 'A'.repeat(kb * 1024);
const dia = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const ts = (offset) => `${dia(offset)} 12:00:00`;
const N = { staff: 30, tareas: 1500, mantenimiento: 300, objetivos: 120, avisos: 600 };

(async () => {
  const sucs = (await db.all('SELECT id FROM sucursales WHERE is_system = 0')).map((s) => s.id);
  const area = (await db.get("SELECT id FROM areas WHERE name = 'Operaciones'")).id;
  const admin = (await db.get("SELECT id FROM users WHERE username = 't_admin_general'")).id;
  const hash = hashPassword(PASSWORD);
  await db.transaction(async (tx) => {
    const staff = [];
    for (let i = 0; i < N.staff; i++) {
      const role = i % 6 === 0 ? 'supervisor' : 'staff_operaciones';
      const r = await tx.run("INSERT INTO users (name, first_name, last_name, username, password_hash, role, must_change_password, birth_date) VALUES (?, ?, ?, ?, ?, ?, 0, '1990-01-01')",
        [`Persona ${i}`, 'Persona', String(i), `p_${i}`, hash, role]);
      const id = Number(r.lastInsertRowid); staff.push(id);
      await tx.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [id, sucs[i % sucs.length]]);
      await tx.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [id, area]);
    }
    const st = ['pendiente', 'en_progreso', 'completada'];
    for (let i = 0; i < N.tareas; i++) {
      const d = -(i % 180);
      const r = await tx.run('INSERT INTO tasks (area_id, sucursal_id, title, description, status, priority, due_date, created_by, created_at, assignee_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [area, sucs[i % sucs.length], `Tarea ${i}`, 'Descripción de la tarea de relleno', st[i % 3], 'media', dia(d + 7), admin, ts(d), staff[i % staff.length]]);
      const id = Number(r.lastInsertRowid);
      await tx.run('INSERT INTO task_assignees (task_id, user_id, via_subtask) VALUES (?, ?, 0), (?, ?, 0)', [id, staff[i % staff.length], id, staff[(i + 1) % staff.length]]);
      for (let k = 0; k < 3; k++) await tx.run('INSERT INTO subtasks (task_id, title, completed, position) VALUES (?, ?, ?, ?)', [id, `Paso ${k}`, k % 2, k]);
      for (let k = 0; k < 2; k++) await tx.run('INSERT INTO task_comments (task_id, user_id, body, image_data_url) VALUES (?, ?, ?, ?)', [id, admin, 'Comentario de relleno', i % 10 === 0 && k === 0 ? foto(120) : null]);
    }
    for (let i = 0; i < N.mantenimiento; i++) {
      const d = -(i % 180); const fin = i % 2 === 0;
      const r = await tx.run('INSERT INTO maintenance_reports (sucursal_id, area, description, priority, photo_data_url, created_by, created_at, status, completion_photo_data_url, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [sucs[i % sucs.length], 'Sala', 'Reporte de relleno', 'media', foto(120), admin, ts(d), fin ? 'finalizada' : 'pendiente', fin ? foto(120) : null, fin ? ts(d + 2) : null]);
      for (let k = 0; k < 2; k++) await tx.run("INSERT INTO maintenance_report_images (maintenance_report_id, data_url, kind, uploaded_by) VALUES (?, ?, 'inicial', ?)", [Number(r.lastInsertRowid), foto(120), admin]);
    }
    const tipos = ['numeric', 'list', 'promedio_diario'];
    for (let i = 0; i < N.objetivos; i++) {
      const ini = -30 - (i % 60); const tipo = tipos[i % 3]; const quien = staff[i % staff.length];
      const r = await tx.run('INSERT INTO personal_objectives (title, description, start_date, end_date, assigned_to, assigned_by, obj_type, target_value, target_base, target_buena, target_destacada, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [`Objetivo ${i}`, 'Relleno', dia(ini), dia(ini + 45), quien, admin, tipo, tipo === 'list' ? null : 100, tipo === 'list' ? null : 80, tipo === 'list' ? null : 110, tipo === 'list' ? null : 130, ts(ini)]);
      const id = Number(r.lastInsertRowid);
      await tx.run('INSERT INTO personal_objective_assignees (objective_id, user_id) VALUES (?, ?)', [id, quien]);
      for (let k = 0; k < 30; k++) {
        if (tipo === 'promedio_diario') await tx.run('INSERT INTO personal_objective_daily_values (objective_id, value_date, value, created_by) VALUES (?, ?, ?, ?)', [id, dia(ini + k), 90 + (k % 30), quien]);
        else await tx.run('INSERT INTO personal_objective_checkins (objective_id, note, photo_data_url, created_by, created_at, value) VALUES (?, ?, ?, ?, ?, ?)', [id, 'Observación de relleno con más de treinta caracteres', k % 7 === 0 ? foto(120) : null, quien, ts(ini + k), tipo === 'numeric' ? 3 : null]);
      }
      if (tipo === 'list') for (let k = 0; k < 5; k++) await tx.run("INSERT INTO personal_objective_items (objective_id, text, status, position) VALUES (?, ?, ?, ?)", [id, `Punto ${k}`, k % 2 ? 'hecho' : 'pendiente', k]);
      for (let k = 0; k < 3; k++) await tx.run('INSERT INTO personal_objective_subtasks (objective_id, title, completed, position) VALUES (?, ?, ?, ?)', [id, `Subtarea ${k}`, k % 2, k]);
    }
    for (let i = 0; i < N.avisos; i++) {
      const r = await tx.run('INSERT INTO notifications (sender_id, title, body, created_at) VALUES (?, ?, ?, ?)', [admin, `Aviso ${i}`, 'Cuerpo del aviso de relleno', ts(-(i % 120))]);
      const todos = [admin, ...staff.slice(0, 11)];
      for (const u of todos) await tx.run('INSERT INTO notification_recipients (notification_id, user_id, read_at) VALUES (?, ?, ?)', [Number(r.lastInsertRowid), u, i % 4 ? ts(0) : null]);
    }
    await tx.run('UPDATE app_settings SET logo_data_url = ? WHERE id = 1', [foto(80)]);
  });
  console.log('ok volumen: ' + JSON.stringify(N));
})().catch((e) => { console.error(e); process.exit(1); });
