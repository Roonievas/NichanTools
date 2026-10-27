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
  await schema.init();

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

  if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
    console.warn(
      '\n⚠️  ADVERTENCIA DE SEGURIDAD: no configuraste la variable de entorno SESSION_SECRET.\n' +
      '   Se está usando una clave por defecto conocida para firmar las sesiones.\n' +
      '   Configurá SESSION_SECRET (cualquier texto largo al azar) en Render > Environment.\n'
    );
  }

  const port = process.env.PORT || 3000;
  server.listen(port, () => {
    console.log(`Cine Gestion escuchando en http://localhost:${port}`);
  });
}

main().catch((err) => {
  console.error('Error al iniciar el servidor:', err);
  process.exit(1);
});
