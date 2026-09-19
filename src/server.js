// Servidor principal. Cero dependencias de npm: solo módulos nativos de
// Node.js (http, node:sqlite) + 'pg' opcional si se define DATABASE_URL.

loadDotEnvIfPresent();

const path = require('node:path');
const { createApp } = require('./http-lite');
const schema = require('./schema');

const authRoutes = require('./routes/auth');
const areaRoutes = require('./routes/areas');
const userRoutes = require('./routes/users');
const taskRoutes = require('./routes/tasks');
const objectiveRoutes = require('./routes/objectives');
const backupRoutes = require('./routes/backup');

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
  userRoutes.register(router);
  taskRoutes.register(router);
  objectiveRoutes.register(router);
  backupRoutes.register(router);

  const port = process.env.PORT || 3000;
  server.listen(port, () => {
    console.log(`Cine Gestion escuchando en http://localhost:${port}`);
  });
}

main().catch((err) => {
  console.error('Error al iniciar el servidor:', err);
  process.exit(1);
});
