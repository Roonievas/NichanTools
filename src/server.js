// Servidor principal. Cero dependencias de npm: solo módulos nativos de
// Node.js (http, node:sqlite) + 'pg' opcional si se define DATABASE_URL.

loadDotEnvIfPresent();

const path = require('node:path');
const { createApp } = require('./http-lite');
const schema = require('./schema');

const authRoutes = require('./routes/auth');
const areaRoutes = require('./routes/areas');
const sucursalRoutes = require('./routes/sucursales');
const userRoutes = require('./routes/users');
const taskRoutes = require('./routes/tasks');
const notificationRoutes = require('./routes/notifications');
const settingsRoutes = require('./routes/settings');
const objectiveRoutes = require('./routes/objectives');
const personalObjectiveRoutes = require('./routes/personal_objectives');
const maintenanceRoutes = require('./routes/maintenance');
const backupRoutes = require('./routes/backup');
const calendarEventRoutes = require('./routes/calendar_events');
const reportRoutes = require('./routes/reports');
const rutinasRoutes = require('./routes/rutinas');
const controlesRoutes = require('./routes/controles');
const procedimientosRoutes = require('./routes/procedimientos');
const auditRoutes = require('./routes/audit');
const rankingRoutes = require('./routes/ranking');
const preferenceRoutes = require('./routes/preferences');
const concesionesRoutes = require('./routes/concesiones');

function loadDotEnvIfPresent() {
  // Mini-parser de .env, sin depender del paquete "dotenv".
  const fs = require('node:fs');
  const path = require('node:path');
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

async function main() {
  // Ronda 9, punto 7 (seguridad) — CORRECCIÓN: antes esto era solo una
  // ADVERTENCIA en el log (console.warn) y el servidor arrancaba igual —
  // en la práctica, si alguna vez se reinicia en Render sin tener
  // SESSION_SECRET configurada, firma TODAS las sesiones con una clave
  // fija que cualquiera puede leer en este mismo archivo fuente (el
  // repositorio es del cine, pero el código corre en una plataforma
  // pública y cualquiera con acceso al código — o a una copia filtrada —
  // podría fabricar una cookie de sesión válida para CUALQUIER usuario,
  // incluida la cuenta de Administrador General). El pedido es explícito:
  // "SESSION_SECRET obligatoria en producción" — ahora el servidor se
  // NIEGA a arrancar en producción sin ella, en vez de arrancar igual con
  // la clave insegura. Se chequea ANTES que nada más (ni siquiera se toca
  // la base de datos) para fallar lo más rápido y claro posible.
  if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
    console.error(
      '\n🛑 No se puede iniciar en producción: falta la variable de entorno SESSION_SECRET.\n' +
      '   Sin ella, las sesiones se firmarían con una clave fija conocida (visible en el\n' +
      '   código fuente), lo que permitiría falsificar la sesión de cualquier usuario.\n' +
      '   Configurá SESSION_SECRET (un texto largo y al azar, por ejemplo generado con\n' +
      '   `openssl rand -hex 32`) en Render > Environment y volvé a desplegar.\n'
    );
    process.exit(1);
  }

  await schema.init();
  // Ronda 22, punto 1.2: recupera las sesiones vigentes guardadas en la
  // base, para que un reinicio/redeploy (o que Render "despierte" el
  // servicio) no deje afuera a todo el mundo antes de los 120 minutos.
  const restored = await require('./auth').loadPersistedSessions();
  if (restored) console.log(`Sesiones restauradas: ${restored}`);

  const staticDir = path.join(__dirname, '..', 'public');
  const { server, router } = createApp({ staticDir });

  authRoutes.register(router);
  areaRoutes.register(router);
  sucursalRoutes.register(router);
  userRoutes.register(router);
  taskRoutes.register(router);
  notificationRoutes.register(router);
  settingsRoutes.register(router);
  objectiveRoutes.register(router);
  personalObjectiveRoutes.register(router);
  maintenanceRoutes.register(router);
  backupRoutes.register(router);
  calendarEventRoutes.register(router);
  reportRoutes.register(router);
  rutinasRoutes.register(router);
  // Ronda 21: Devoluciones se eliminó (sus tablas y datos quedan en la
  // base, ver schema_ronda21.js). Se suman Controles y Procedimientos.
  controlesRoutes.register(router);
  procedimientosRoutes.register(router);
  auditRoutes.register(router);
  rankingRoutes.register(router);
  // Ronda 23: preferencias por usuario (último complejo elegido).
  preferenceRoutes.register(router);
  // Módulo Concesiones (docs/concesiones/PLAN.md).
  concesionesRoutes.register(router);
  // Módulo Proyección (docs/proyeccion/).
  require('./routes/proyeccion').register(router);
  // Módulo Inventario.
  require('./routes/inventario').register(router);
  // Novedades (muro de la intranet). Ver src/novedades.js.
  require('./novedades').register(router);

  const port = process.env.PORT || 3000;
  // Ronda 22, punto 5.7: detección periódica de vencimientos de matafuegos
  // (no depende de que alguien navegue a Controles).
  require('./controles_alerts').startExpiryAlertsJob();
  // Módulo Proyección: avisos de publicidades vencidas, lámparas y limpiezas.
  require('./proyeccion/avisos').startAvisosJob();
  // Módulo Inventario: aviso diario de lotes por vencer.
  require('./inventario/otros').startAvisosJob();

  server.listen(port, () => {
    console.log(`Cine Gestion escuchando en http://localhost:${port}`);
  });
}

main().catch((err) => {
  console.error('Error al iniciar el servidor:', err);
  process.exit(1);
});
