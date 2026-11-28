# Informe — Ronda 21

Mismo sistema, misma arquitectura (Node.js sin dependencias + SQLite/Postgres).
Todo lo de esta ronda es aditivo: no se borró ninguna tabla ni dato existente.

**Antes de desplegar, leé "11. Pendientes y limitaciones"**: hay tres
puntos que no se pudieron verificar desde acá. Los Excel de Controles no
estaban disponibles, no se probó contra Postgres y no se pudo ver cómo quedan
los nombres de los usuarios reales.

---

## 1. Qué se implementó

| Punto | Estado |
|---|---|
| 1.1 Gerente de Mantenimiento cambia estado sin foto | Hecho y probado |
| 1.1 Reversión de finalizadas (borra solo la evidencia de finalización) | Hecho y probado |
| 1.2 Archivo de finalizadas (Activas / Archivadas) | Hecho y probado |
| 2 Controles (4 subcategorías, catálogos, rondas, filtros, reportes) | Hecho y probado con datos de prueba |
| 2.2 Importación de los Excel | Script hecho y probado con planillas de prueba; **no se corrió con los Excel reales** |
| 3 Procedimientos (PDF por área, permisos en backend) | Hecho y probado |
| 4 Reportes: Gerente de Mantenimiento sin Operaciones/Objetivos | Hecho y probado |
| 5.1 Registro de movimientos de usuarios (filtros y paginación) | Hecho y probado |
| 5.2 Usuarios: 10 por página, búsqueda, MAYÚSCULAS | Hecho y probado |
| 5.3 Fecha de nacimiento obligatoria | Hecho y probado |
| 5.4 Nombre y Apellido separados + migración | Hecho y probado (con usuarios de prueba) |
| 6 Notificaciones solo Newsletter/Calendario + Leídas | Hecho y probado |
| 7 Navegación reorganizada, Sucursal → Área, sin Devoluciones | Hecho y probado |
| 8 Rediseño de la interfaz | Hecho en el sistema completo (detalle abajo) |

## 2. Módulos modificados

- **Mantenimiento**: estados, archivo, reversión, historial de estados y
  vista Evaluaciones como subsección.
- **Operaciones > Tareas** (`board.html`): selección en dos pasos.
- **Administración**: usuarios, registro de movimientos y pestañas.
- **Notificaciones**.
- **Reportes**.
- **Calendario**: barra de navegación del mes, que se desbordaba en celular.
- **Mi Tablero**: tenía dos títulos principales en la misma pantalla; se dejó uno.
- **Login**: accesibilidad.
- **Navegación general y estilos de todas las pantallas**.

## 3. Módulos nuevos

### Controles (`controles.html`, `src/routes/controles.js`)

Las cuatro subcategorías tienen cada una su tabla con campo Sucursal:
Matafuegos, Handys, Maquinarias y Luces de emergencia.

**Modelo de datos**

- **Matafuegos:** equipo (`ctl_extinguishers`, número único por sucursal) y
  controles (`ctl_extinguisher_checks`), para tener el historial de cada
  matafuego.
- **Handys:** ítem (`ctl_handy_items`, código único) y movimientos
  (`ctl_handy_movements`). El estado y el destino actuales salen del último
  movimiento. Los responsables se vinculan a usuarios
  (`ctl_handy_movement_users`) y se pueden agregar como texto.
- **Maquinarias:** `ctl_machine_interventions`.
- **Luces:** `ctl_emergency_light_checks`, con los cuatro estados separados
  (placa, fusibles, fuente, relés).

**Catálogos**

- Se guardan en `ctl_catalog_items` y se administran desde "Listas y
  configuración", sin tocar código.
- Se agregan valores o se desactivan; nunca se borran, y un registro que ya
  usa un valor desactivado se sigue pudiendo editar.
- Las salas de Luces son propias de cada sucursal.
- Qué columnas de estado usa cada sucursal en Luces (placa/fusibles o
  fuente/relés) también es configurable desde la interfaz
  (`ctl_sucursal_config`).

**Carga**

- **Registro individual.**
- **"Nuevo control de sucursal"** (Matafuegos y Luces):
  - precarga la lista del último control de esa sucursal;
  - no crea nada hasta que se confirma;
  - guarda todas las filas en una sola transacción, o ninguna.
- **Vencimientos sugeridos** (prueba hidráulica + 5 años, carga + 1 año),
  editables.

**Estado calculado**

- VIGENTE, POR VENCER (próximos 30 días), VENCIDO o SIN DATO. Nunca se guarda
  a mano.
- Criterio: un vencimiento 11/2026 cuenta como vencido desde el 01/11/2026.

**Seguridad y auditoría**

- Cada registro guarda creado por / modificado por, con fecha.
- Eliminar y otras acciones destructivas piden confirmación.
- Doble clic: el botón se deshabilita y además el backend usa un token
  (`request_token`), así que dos pedidos iguales crean un solo registro.

**Interfaz**

- Paginación del lado del servidor.
- En celular, las tablas pasan a tarjetas.
- Las etiquetas de estado siempre llevan texto, no solo color.

**Campos [PROPUESTO] implementados**, todos opcionales. Necesito que los
confirmes:

| Control | Campo | Valores |
|---|---|---|
| Matafuegos | Situación | EN UBICACIÓN / FALTANTE / RETIRADO PARA RECARGA |
| Matafuegos | Estado de presión | OK / AL LÍMITE / SIN MEDIDOR |
| Maquinarias | Identificación del equipo | texto |
| Maquinarias | Realizado por | INTERNO / TERCERIZADO |
| Maquinarias | Técnico o proveedor | texto |
| Maquinarias | Estado | RESUELTO / PENDIENTE |
| Luces | Cantidad con falla | número |

- En Matafuegos, los registros importados con zona "FALTAN TRAER" quedan con
  situación FALTANTE.
- En Maquinarias, costo y facturación se muestran y se guardan solo si
  "Realizado por" es TERCERIZADO.

**Inconsistencias de los Excel y cómo las trata el importador.** Están
tomadas de tu análisis; no pude verificarlas contra los archivos.

*Matafuegos*

- ZONA = "FALTAN TRAER" → se importa con situación FALTANTE, sin zona y sin
  fecha, y queda marcada.
- RUTA 20: si Observaciones es exactamente "PRESION OK", "AL LIMITE" o "NO
  TIENE MEDIDOR", se completa el Estado de presión y se conserva el texto
  original.
- Fechas de SALSIPUEDES escritas como "11-25" → se guardan como 11/2025.
- Vencimientos distintos de la regla (+5 años / +1 año, por ejemplo
  `0-733346` y `0-120249`) → se importan como están y quedan marcados.
- Capacidad que no se puede separar en número y unidad → queda marcada.
- Un número de matafuego que ya existe con otro tipo o capacidad → se conserva
  el primero y la fila queda marcada.

*Handys*

- Códigos ilegibles (`AV-E`, `AV-B`) → se importan tal cual, como ítems con
  código ilegible, sin inventar número, y quedan marcados.
- Código de una sucursal con destino GERENCIA (`60C-BR-xx`, `ADM-BR-01`) → se
  respeta el destino cargado y queda marcado.
- Filas sin estado → quedan marcadas.
- La primera aparición de un código es ENTREGA; una posterior FUERA DE
  USO/ROTO es DEVOLUCIÓN.
- Responsables: solo se vinculan si coinciden sin ambigüedad con un usuario;
  si no, quedan como texto y la fila se marca.

*Luces*

- Estado OK con una observación que indica falla → queda marcada.
- Sin cantidad o sin ningún estado → queda marcada.

*En todos los controles*

- Un valor que no está en el catálogo se agrega al catálogo y la fila queda
  marcada.
- Los errores de tipeo no se corrigen: `LADO IZQQ`, `PASILLO IGRESO` y
  `64-40B-C` se importan tal cual.

Las filas marcadas se ven en la tabla con la etiqueta "Revisar importación" y
se pueden filtrar.

**Posibles duplicados en el catálogo de tipos de matafuego.** Se cargaron sin
unificar, para que decidas:

- BC / B-C
- AK / A-K
- ABC-K / A-B-C-K
- 64-40B-C (probable 6A-40B-C)

### Procedimientos (`procedimientos.html`, `src/routes/procedimientos.js`)

- Árbol de áreas desplegable: Administración, Operaciones, Concesiones,
  Mantenimiento y RRHH.
- Búsqueda por título.
- Cada documento tiene título, PDF, área y fecha de carga.

**Seguridad**

- El PDF se guarda en la base (`procedure_files`), igual que las fotos. El
  hosting gratuito no tiene disco persistente.
- Solo se descarga por `/api/procedures/:id/file`, que vuelve a validar la
  sesión y el área.
- Si alguien pide un documento de un área que no le corresponde, recibe 404:
  ni siquiera se le confirma que exista.
- Se valida que el archivo sea realmente un PDF (firma `%PDF-`), con un máximo
  de 10 MB.

## 4. Permisos

| Funcionalidad | Quién | Detalle |
|---|---|---|
| Cambio de estado manual en Mantenimiento (incluida la reversión) | Admin General, Directora, Gerente de Mantenimiento | Sin foto. El Staff de Mantenimiento sigue con foto obligatoria al finalizar. |
| Controles: ver y cargar | Admin, Directora, Gerente de Mantenimiento, Gerente de Operaciones, Supervisor | Gerente de Operaciones y Supervisor, solo en sus sucursales (mismo esquema que Mantenimiento) |
| Controles: editar, eliminar, catálogos y configuración | Admin, Directora, Gerente de Mantenimiento | |
| Controles | Staff | Sin acceso |
| Procedimientos: cargar, editar, mover y eliminar | Admin, Directora, Gerente de Mantenimiento, Gerente de Operaciones | |
| Procedimientos: ver todo | Los anteriores + Supervisor | |
| Procedimientos | Staff (de Operaciones y de Mantenimiento) | Solo el área Operaciones |
| Reportes | Gerente de Mantenimiento | Sin Operaciones ni Objetivos. Ve Mi Tablero, Mantenimiento y los 4 Controles. Validado en backend. |
| Registro de movimientos de usuarios | Solo Admin General | Sin cambios |
| Devoluciones | Nadie | Sin rutas ni pantalla |

Todo se valida en el backend y está probado con pedidos directos a la API.

## 5. Cambios en la base de datos

Todos son aditivos e idempotentes, en `src/schema_ronda21.js`, y se ejecutan
al arrancar:

- **`users`**: columnas `first_name`, `last_name`, `name_original` y
  `name_review`.
- **`notifications`**: columna `category`, más índice.
- **Tabla nueva `maintenance_status_history`**, más un índice por estado.
- **Tablas nuevas de Controles**: `ctl_catalog_items`, `ctl_sucursal_config`,
  `ctl_extinguishers`, `ctl_extinguisher_checks`, `ctl_handy_items`,
  `ctl_handy_movements`, `ctl_handy_movement_users`,
  `ctl_machine_interventions` y `ctl_emergency_light_checks`.
- **Tablas nuevas de Procedimientos**: `procedure_documents` y
  `procedure_files`.
- **Devoluciones**: `people_profiles` y `feedback_entries` **no se borraron**.
  Quedan sin uso, se siguen incluyendo en el respaldo JSON y no se pierde
  información.

## 6. Migraciones de datos (corren una sola vez, registradas en `schema_migrations`)

- **`ronda21_split_user_names`**: ver punto 7.
- **`ronda21_notification_category`**: clasifica las notificaciones
  existentes:
  - con evento del calendario → Calendario;
  - de tareas (`task_id`, "Nuevo comentario…", "…leyó la tarea", "Te
    delegaron…") → Operaciones (oculta);
  - de rutinas → Rutinas (oculta);
  - todo lo demás → Newsletter (son los mensajes escritos a mano).
- **`ronda21_ensure_ops_areas`**: crea las áreas "Operaciones" y "Proyección"
  si no existen.
- **Catálogos de Controles**: carga inicial con la unión de los valores de
  todas las hojas.

Además, el orden fijo de sucursales se recalcula al final del arranque. En una
base nueva quedaban todas con orden 999 hasta el segundo reinicio.

## 7. Migración de usuarios existentes

- `users.name` sigue existiendo y es lo que usan todas las relaciones y
  consultas. Ahora es siempre "NOMBRE APELLIDO", en mayúsculas.
- Antes de tocar nada, el nombre original de cada persona se guarda en
  `name_original`, lo que hace la migración verificable y reversible.
- **Se separa solo si no hay ambigüedad**: exactamente dos palabras de letras
  (se aceptan tildes, ñ, apóstrofo y guion).
- **El resto queda marcado para revisar**, con el nombre completo en
  mayúsculas y sin nombre ni apellido inventados: una sola palabra, tres o
  más, paréntesis o números. Por ejemplo, con "María José Pérez" no se puede
  saber cuál es el apellido.
- En Administración, los marcados aparecen con la etiqueta "Completar nombre y
  apellido" y el filtro "Para completar".
- **Usuarios sin fecha de nacimiento**: siguen entrando y se pueden
  activar, desactivar o cambiar la contraseña. Al abrir "Editar" se pide
  completar la fecha.
- Altas nuevas: nombre, apellido y fecha de nacimiento son obligatorios; no
  se aceptan nombres duplicados aunque cambien mayúsculas, tildes o espacios,
  ni nombres de usuario que solo difieren en mayúsculas.

## 8. Archivos

**Nuevos**

- `src/schema_ronda21.js`
- `src/names.js`
- `src/controles_catalog.js`
- `src/controles_rules.js`
- `src/controles_reports.js`
- `src/xlsx-reader.js`
- `src/routes/controles.js`
- `src/routes/procedimientos.js`
- `scripts/importar-controles.js`
- `public/controles.html`
- `public/procedimientos.html`
- `docs/controles/LEEME.md`

**Modificados**

- `src/schema.js`, `src/server.js`, `src/roles.js`, `src/db.js`
  (`SQLITE_PATH` opcional)
- `src/seed.js`
- `src/middleware/rate-limit.js` (topes configurables por variable de entorno;
  los valores por defecto no cambian)
- `src/xlsx-writer.js` (nombres de hoja válidos para Excel)
- `src/routes/maintenance.js`, `users.js`, `audit.js`, `notifications.js`,
  `reports.js`, `backup.js`, `calendar_events.js`, `tasks.js`
- `public/css/style.css`, `public/js/api.js`, `public/js/roles.js`
- `public/admin.html`, `board.html`, `mantenimiento.html`,
  `notificaciones.html`, `reportes.html`, `calendario.html`, `login.html`,
  `mi-tablero.html`
- `package.json` (script `importar-controles`)

**Eliminados**

- `src/routes/devoluciones.js`
- `public/devoluciones.html`

## 9. Pruebas y uso de los Skills

**`ui-ux-review`**

Se usó antes del rediseño, con la auditoría completa de la interfaz actual. Lo
que se resolvió:

- foco visible para teclado;
- Escape cierra modales, paneles y el menú;
- tarjetas y filas se abren con Enter;
- etiquetas de formulario vinculadas a sus campos y textos alternativos en
  las imágenes;
- textos de 9–11 px subidos a un mínimo de 12 px;
- confirmaciones y avisos propios en lugar de los del navegador;
- estados vacíos y de carga explicados;
- error al arrastrar tarjetas, que antes no se avisaba;
- estados que solo se distinguían por color (🟢 / 🔴) reemplazados por texto
  más color.

Se volvió a usar al final, con capturas en escritorio, tablet (820 px) y
celular (390 px). Se detectaron y corrigieron:

- el calendario se desbordaba 75 px en celular;
- en celular, las tarjetas de Controles empujaban la tabla fuera de la
  pantalla;
- el tablero vacío quedaba en blanco sin explicación;
- iniciales mal armadas ("R(");
- encabezados en minúscula en la ronda de Luces.

**`frontend-design`**

Rediseño completo, con un plan de diseño propio y no una plantilla:

- **Menú lateral "cabina de proyección"** en el azul marino de la marca. El
  único lugar con el degradé azul→violeta es el haz que marca la sección
  activa. Se sacó el degradé de fondo de toda la app.
- **Tipografía**: Bahnschrift (estilo cartelería) para títulos, en una escala
  definida.
- **Componentes unificados**: botones (principal / secundario / peligro),
  tablas con encabezado fijo, filtros, paginación, etiquetas de estado,
  modales con grupos de campos, avisos y confirmaciones.
- **Navegación responsive** con menú deslizable en celular y tablet.
- Se respetan los colores de marca y **todos** los nombres de clase
  existentes, así que ninguna pantalla perdió estilos.

**`webapp-testing`**

El skill trae scripts en Python, pero en esta PC no hay Python. Se usó el
mismo método con Playwright para Node (`playwright-core`, instalado fuera del
proyecto) sobre el Chrome del sistema, contra el servidor real levantado con
una base de prueba descartable. `data/cine.db` no se tocó.

## 10. Pruebas que pasaron

**Pruebas de API: 115 de 115**

- Mantenimiento:
  - cambio de estado sin foto por el Gerente de Mantenimiento;
  - el Staff y el Supervisor no pueden usar el cambio manual;
  - el Staff sigue necesitando la foto para finalizar;
  - archivado y reactivación;
  - al revertir se borra solo la evidencia de finalización, sin referencias
    colgadas, y las fotos iniciales quedan intactas;
  - una nueva finalización vuelve a guardar foto;
  - historial de estados;
  - persistencia.
- Controles:
  - permisos por rol y por sucursal;
  - doble clic sin duplicar, también en la ronda;
  - normalización a mayúsculas;
  - vencimientos calculados;
  - filtros;
  - historial por número;
  - precarga de la ronda;
  - estado actual de un handy según su último movimiento;
  - placa/fusibles o fuente/relés según la sucursal;
  - alta y desactivación en catálogos;
  - importación idempotente: la segunda corrida no duplica.
- Reportes:
  - permisos del Gerente de Mantenimiento (también por API directa);
  - los 4 reportes de Controles con datos y exportación a Excel;
  - mensaje claro cuando no hay resultados.
- Procedimientos:
  - carga, eliminación y cambio de área;
  - acceso por rol;
  - un Staff no puede bajar un PDF de RRHH ni con la URL directa;
  - se rechaza un archivo que no es PDF.
- Administración:
  - validaciones de nombre, apellido y fecha de nacimiento;
  - mayúsculas;
  - duplicados por formato;
  - migración de usuarios;
  - filtros y paginación del registro de movimientos.
- Notificaciones:
  - solo Newsletter y Calendario;
  - leída → archivada, y persiste;
  - el archivo es por persona.
- Devoluciones eliminada; el respaldo conserva sus tablas.

**Pruebas en navegador: 86 de 86**

- orden y subcategorías del menú, y sección activa;
- flujo Sucursal → Área;
- usuarios de a 10, validaciones y búsqueda;
- registro de movimientos;
- Escape cierra los modales;
- carga de un PDF y árbol de áreas;
- finalizar → Archivadas → revertir;
- Controles completo: doble clic, persistencia, vencimiento sugerido, ronda,
  catálogos;
- vistas de Staff;
- tablet y celular sin desborde horizontal en las 12 pantallas;
- menú deslizable;
- tarjetas en celular;
- sin errores de JavaScript en consola.

## 11. Pendientes y limitaciones

1. **No tuve los cuatro Excel.** No estaban en el repositorio ni en la PC. El
   importador se probó con planillas armadas según tu especificación, **no**
   con los archivos reales, así que **no** se verificaron los totales
   (102 / 186 / 25 / 121) ni las inconsistencias reales. Para hacerlo:
   1. Copiá los archivos a `docs/controles/`.
   2. Corré `node scripts/importar-controles.js --simular` y revisá el resumen.
   3. Recién ahí corré `npm run importar-controles`.

   Si algún encabezado del Excel real difiere mucho de lo especificado, la
   hoja se informa como "sin encabezados reconocibles" en vez de importarse
   mal.
2. **No se probó contra Postgres.** El SQL nuevo se revisó a mano para ese
   motor y todas las pruebas se corrieron sobre SQLite. Conviene un primer
   despliegue con un respaldo descargado antes.
3. **No conozco los nombres reales de los usuarios.** Después del despliegue,
   revisá en Administración el filtro "Para completar": ahí van a estar los
   que no se pudieron separar en nombre y apellido.
4. **Notificaciones de Rutinas.** Se dejó de generar el aviso automático
   "Rutina terminada, pendiente de validar". Ese estado se sigue viendo en
   Rutinas. Las conversaciones solo entre Gerencia y Supervisores se siguen
   borrando a los 30 días (era así antes; no lo toqué).
5. **Newsletter.** No existía ese concepto: se tomó como Newsletter a los
   mensajes que Gerencia y Supervisión mandan desde Notificaciones. Calendario
   son los avisos de eventos que requieren mantenimiento (los únicos que
   existían). No se agregaron avisos nuevos de calendario.
6. **"En curso" en Mantenimiento** es el estado `asignada` de siempre, con
   otro nombre en pantalla. Así no hizo falta reconstruir la tabla.
7. **Áreas en Tareas.** Además de Operaciones y Proyección, las áreas que ya
   tenían tareas (Mantenimiento, Administración) quedan detrás de "Otras
   áreas…", para que ninguna tarea quede inaccesible.
8. **Pantallas que heredan el rediseño sin reescribirse.** Objetivos, Ranking,
   Rutinas y el detalle de tareas toman el estilo nuevo, el menú y los avisos
   propios, pero conservan sus estilos internos y algunas confirmaciones
   nativas del navegador. Reescribirlas era un cambio grande sin pedido
   funcional.
9. **Límite de pedidos por IP.** El límite general (300 pedidos cada 5
   minutos) se comparte entre todas las personas que salen por la misma IP,
   por ejemplo una sucursal con un solo router. Ya era así. Ahora se puede
   subir con la variable `RATE_LIMIT_API_MAX` sin tocar código.
10. **Nada quedó commiteado** en git.
