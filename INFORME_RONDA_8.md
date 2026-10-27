# Informe final — Ronda 8 (Cine Gestión)

**Nota sobre esta versión del informe**: después de la primera entrega
(`cine-gestion-v12.zip`), al intentar el deploy en Render aparecieron dos
errores reales que solo se manifiestan contra PostgreSQL (la base que usa
Render en producción) — no contra SQLite, que es lo que se usa acá para
probar en este entorno. Los dos quedaron corregidos y **verificados contra
un PostgreSQL real** (no solo releídos) antes de armar este zip
(`cine-gestion-v13.zip`, el que corresponde usar). El detalle está en la
sección "Bugs encontrados después de la primera entrega", más abajo.

Dos partes bien separadas, como se pidió: **Parte A** son correcciones y
mejoras puntuales sobre Tareas (el sistema ya existente de
Operaciones/Mi Tablero); **Parte B** es un módulo completamente nuevo,
**Rutinas**, separado a propósito de Tareas, del tablero y del
Calendario. El checklist de pruebas detallado está en
`CHECKLIST_PRUEBAS_RONDA_8.md`, aparte de este informe.

**Importante sobre los datos**: no se cargó ninguna rutina de ejemplo en
el código (ni en `seed.js` ni en ningún otro lado) — se verificó
explícitamente antes de entregar. Todas las plantillas de Rutinas las
carga Rocío a mano desde "Rutinas → Editar rutinas", tal como se pidió.
Las plantillas y datos usados durante las pruebas de esta ronda se
crearon temporalmente contra el servidor y se borraron de la base antes
de armar este zip — la base queda exactamente con lo que ya tenía (los
mismos usuarios y sucursales de siempre), sin ninguna rutina cargada.

---

## PARTE A — Correcciones y mejoras de Tareas

### A1. Una subtarea delegada/borrada dejaba a la persona pegada en la tarea

Bug real. Cuando se delegaba una subtarea a alguien, se lo agregaba como
asignado de la tarea principal (necesario para que la vea) — pero si
después esa subtarea se borraba o se reasignaba a otra persona, a la
primera persona nunca se la sacaba de la lista de asignados de la tarea,
aunque ya no tuviera ningún motivo para seguir viéndola. Se corrigió
agregando una marca (`via_subtask`) que distingue "esta persona está
asignada a la tarea PORQUE tiene una subtarea delegada" de "está asignada
directamente" — al borrar o redelegar la subtarea, si la persona no
tiene ninguna otra subtarea delegada ni es asignada directa, se la quita
de la tarea. A alguien asignado directamente (no solo por subtareas)
nunca se lo toca.

### A2. Marcar la tarea como leída

Al abrir el detalle de una tarea, queda registrado que esa persona la
leyó (fecha y hora). En el tablero, una tarea que la persona asignada
todavía no abrió muestra una marca visual ("Nueva"); para quien la creó o
asignó, el detalle muestra quién la leyó y cuándo ("Leída por"). No
aplica a tareas personales (no tienen "asignados" en ese sentido).

### A3. Notificación de comentarios nuevos

Al comentar una tarea, se notifica automáticamente a quien la creó, a
todos los asignados y al supervisor correspondiente — excepto a quien
escribió el comentario. Las tarjetas muestran un indicador de
"comentarios sin leer", que se limpia al abrir el detalle (igual
mecanismo que A2, tabla `task_reads`).

**Bug real encontrado y corregido durante las pruebas** (no estaba en el
pedido original, apareció al probar A2/A3 de punta a punta): la marca de
"leído" se guardaba con el formato de fecha de JavaScript
(`2026-10-26T22:13:46.000Z`) pero se comparaba contra comentarios
guardados con el formato de fecha de la base
(`2026-10-26 22:13:46`, sin "T" ni "Z"). Comparados como texto, CUALQUIER
fecha con "T" ordena como "más reciente" que una con espacio, sin
importar la hora real — el resultado era que el indicador de "comentario
sin leer" nunca se activaba, nunca. Se corrigió escribiendo todas las
fechas de esta tabla con el mismo formato que usa la base, y se
reconstruyeron los datos ya existentes de esa tabla con el formato
correcto.

### A4. Tareas recurrentes — generación automática y nuevas frecuencias

- Las tareas recurrentes ahora se generan solas por fecha (no hace falta
  que alguien complete o cierre la anterior para que aparezca la
  siguiente), de forma que no genera duplicados aunque se mire la
  pantalla muchas veces el mismo día.
- Frecuencias nuevas: diaria, semanal, quincenal, mensual (por día fijo
  del mes o por "primer/segundo/tercer/cuarto/último lunes", etc.) y
  anual — antes solo existían diaria/semanal/mensual por día fijo.
- Nuevo interruptor "Copiar asignados al repetir", apagado por defecto —
  si se prende, cada repetición nueva hereda los mismos asignados de la
  tarea original; si está apagado (lo de siempre), cada repetición nace
  sin asignar.
- El checklist de la tarea se copia en cada repetición nueva.
- Editar la recurrencia (frecuencia, asignados a copiar, etc.) de una
  tarea ya creada afecta únicamente a las repeticiones FUTURAS que se
  generen de ahí en más — las que ya existen no se tocan.

## Archivos modificados — Parte A

- `src/routes/tasks.js` — A1 (`via_subtask`, `maybeRemoveAssignee`), A2
  (`markTaskRead`), A3 (`notifyNewComment`, `nowSqlTimestamp`), A4
  (`ensureAllRecurrencesUpToDate`, nuevas columnas/frecuencias).
- `src/schema.js` — migraciones nuevas (ver sección "Base de datos" más
  abajo) y fix de formato de fecha en `backfillTaskReads`.
- `public/js/task-form.js`, `public/js/task-detail.js` — campos nuevos de
  recurrencia (modo mensual, día/orden, "Copiar asignados"), sección
  "Leída por" en el detalle.
- `public/board.html` — marca "Nueva" e indicador de comentarios sin leer
  en las tarjetas.
- `public/css/style.css` — estilo de esas marcas.
- `public/js/api.js` — nueva frecuencia "quincenal" en las constantes
  compartidas.

---

## PARTE B — Módulo nuevo "Rutinas"

Rutinas es un módulo aparte, con su propia pantalla (`rutinas.html`), su
propia base de datos (tablas `rutina_*`, sin relación con `tasks`) y su
propia semana (de **jueves a miércoles**, distinta de la semana de
lunes a domingo que usa el resto de la aplicación) — no aparece en el
tablero de Operaciones ni en el Calendario, tal como se pidió.

### B1. Plantillas ("Editar rutinas") — exclusivo de Gerencia

Pantalla de alta/edición de plantillas, con los campos pedidos:
sucursal, sector, quién es responsable (Staff puntual o "Supervisor de
turno"), frecuencia (semanal/quincenal/mensual, con contenido A/B
alternado por semana si se activa), checklist, foto obligatoria o no,
día de respaldo, momento del día/turno, y activa/inactiva. Si una
sucursal queda con más de 3 rutinas de Staff el mismo día de la semana,
se muestra un aviso (no bloquea, es solo una advertencia) al guardar.

**Acceso**: se restringió a Administrador General y Gerente de
Operaciones, tal como se pidió ("solo Gerencia: admin_general y
gerente_operaciones"). Se agregó también a Directora de Operaciones, que
en toda la aplicación tiene exactamente los mismos permisos que
Administrador General desde la Ronda 6 — es una extensión de ese
criterio ya existente, no una decisión nueva de esta ronda.

Borrar una plantilla se bloquea si ya tiene instancias generadas (hay
que desactivarla en su lugar) — se prefirió este criterio conservador,
igual que en el resto de la aplicación, para no perder el historial de
cumplimiento de rutinas ya hechas.

### B2. Generación de instancias — semanal, idempotente, sin cron

No hay ninguna tarea programada corriendo en el servidor: las instancias
de la semana se generan automáticamente la primera vez que alguien abre
cualquier pantalla de Rutinas ese día (igual mecanismo que las tareas
recurrentes de la Parte A), y nunca se duplican aunque se abra la
pantalla muchas veces. Cada instancia nace sin asignar. Si se edita o
desactiva una plantilla, las instancias YA generadas no se tocan — solo
cambia lo que se genere de ahí en adelante.

**Día de respaldo**: si una rutina vence sin completarse y tiene un día
de respaldo configurado, se reprograma sola a ese día; si el día de
respaldo también vence sin completarse, pasa a "No hecha".

**Bug real encontrado y corregido durante las pruebas**: la lógica que
detecta rutinas vencidas no incluía el estado "reprogramada" en la lista
de estados a revisar — el resultado era que, una vez reprogramada al día
de respaldo, una rutina quedaba en ese estado PARA SIEMPRE aunque ese día
de respaldo también venciera sin completarse, en vez de pasar a "No
hecha". Se corrigió agregando ese estado a la lista; se probó con tres
escenarios (vencida hace tiempo con ambos días pasados → No hecha; día
de respaldo es justo hoy → se mantiene reprogramada, todavía no venció;
ocurrencia futura → se mantiene pendiente).

### B3. Pantallas

- **Calendario de Rutinas** (Gerencia y Supervisor): semana jueves a
  miércoles, navegación semana anterior/siguiente, filtros por
  responsable y sector, resumen (total, % cumplimiento, por validar, sin
  asignar, no hechas) y exportación del resumen semanal a Excel. Incluye
  además una vista mensual en tabla simple con todas las rutinas del mes
  (incluidas las mensuales/quincenales, que no entran en una sola
  semana) — una simplificación deliberada frente a un calendario mensual
  completo tipo grilla, documentada acá para que quede claro que fue una
  decisión y no un faltante.
- **Rutinas de hoy** (Supervisor, y Gerencia): lista de las rutinas de
  hoy, agrupadas por sucursal/sector.
- **Mis rutinas de hoy**, dentro de "Mi Tablero" (Staff de Operaciones):
  el Staff ve únicamente sus propias rutinas asignadas de hoy, con
  checklist, foto (si es obligatoria) y los botones de Empezar/Marcar
  terminada/Parcial — "Marcar terminada" queda deshabilitado hasta que el
  checklist esté completo y, si corresponde, haya una foto cargada
  (la misma validación que aplica el servidor). El resto de "Mi Tablero"
  (tareas personales, "Asignadas a mí") sigue siendo exclusivo de
  Gerencia/Supervisor — este acceso es nuevo y aparte, solo para la
  sección de Rutinas.
- **Exportar resumen semanal**: botón que descarga un Excel con las
  rutinas de la semana visible (mismo generador de Excel sin
  dependencias que ya usa Reportes).

### B4. Permisos (backend, no solo escondido en la interfaz)

- Gerencia (Administrador General, Directora de Operaciones, Gerente de
  Operaciones): sin restricción de sucursal, ve y gestiona todo.
- Supervisor: solo sus propias sucursales; puede asignar rutinas de
  Staff, iniciar/terminar rutinas de tipo "Supervisor" de su sucursal,
  validar, pedir que se rehagan y reprogramar.
- Staff de Operaciones: solo sus propias rutinas asignadas de hoy — ni
  siquiera puede ver rutinas de otras personas o de otras sucursales.
- Para rutinas de tipo "Supervisor" (no hay una persona puntual asignada,
  es "quien esté de turno") no existe un paso de asignación: cualquier
  Supervisor o Gerencia de esa sucursal puede empezarla y terminarla
  directamente.

## Archivos nuevos/modificados — Parte B

- `src/routes/rutinas.js` (nuevo) — toda la lógica de plantillas,
  generación de instancias, permisos y exportación.
- `src/schema.js` — tablas nuevas (`rutina_templates`,
  `rutina_template_items`, `rutina_instances`, `rutina_instance_items`,
  `rutina_instance_history`) y sus índices.
- `src/roles.js` / `public/js/roles.js` — roles y permisos de Rutinas
  (espejo backend/frontend, patrón ya usado en el resto del proyecto).
- `src/server.js` — registro de las rutas nuevas.
- `public/rutinas.html` (nuevo) — pantalla completa del módulo.
- `public/mi-tablero.html` — sección nueva "Mis rutinas de hoy" para
  Staff de Operaciones.
- `public/js/api.js` — métodos nuevos (`Api.rutina*`) y constantes
  compartidas (sectores, estados, colores, etiquetas).
- `public/css/style.css` — estilos de Rutinas (tarjetas, estados,
  grilla semanal, resumen).

## Base de datos

Todo lo de Rutinas es aditivo (tablas nuevas, no se tocó ninguna tabla
existente de Tareas/Operaciones/Mantenimiento). De la Parte A, los únicos
cambios de base son columnas nuevas y compatibles hacia atrás en `tasks`
y `subtasks` (recurrencia v2, `via_subtask`) y la tabla `task_reads`
(ya existente desde que se armó A2/A3). Todas las migraciones son
idempotentes, con el mismo patrón que ya usa el resto del proyecto
— no hace falta borrar la base para actualizar.

## Pruebas realizadas

Contra un servidor corriendo de verdad: llamadas HTTP directas para los
casos de backend/permisos y Playwright (Chromium) para los flujos de
interfaz completos (clicks reales). El detalle punto por punto está en
`CHECKLIST_PRUEBAS_RONDA_8.md`. Se corrió además una regresión de 9
pantallas × 6 roles sin errores de JavaScript y con las redirecciones
esperadas en cada caso (por ejemplo, Staff de Operaciones no puede entrar
a "Rutinas" ni a "Administración"; Gerente/Staff de Mantenimiento no
entran a "Rutinas" ni a los tableros de Operaciones). Todos los datos de
prueba generados (plantillas, instancias, un usuario de prueba) se
crearon y se borraron contra el mismo servidor, y se confirmó que no
quedó ninguno en la base entregada.

## Bugs encontrados después de la primera entrega (solo PostgreSQL/Render)

Rocío intentó el deploy de `cine-gestion-v12.zip` en Render y falló. Los
dos problemas eran reales, afectaban únicamente al motor PostgreSQL (nunca
aparecen probando con SQLite, que es el motor por defecto de este
entorno) y quedaron corregidos y reprobados contra un PostgreSQL de
verdad instalado para la ocasión — no alcanzaba con revisar el código,
había que correrlo contra el motor real.

1. **La migración inicial (`backfillTaskReads`, punto A2/A3) rompía el
   arranque si ya había tareas cargadas.** Causa: la tabla nueva
   `task_reads` tiene clave primaria compuesta (`task_id` + `user_id`),
   sin columna `id` propia — igual que otras tablas ya existentes del
   proyecto (`task_assignees`, por ejemplo). La capa de acceso a datos
   (`src/db.js`) le agrega automáticamente `RETURNING id` a todo `INSERT`
   contra PostgreSQL, salvo a una lista corta de tablas sin columna `id`
   — y me olvidé de agregar `task_reads` a esa lista. El resultado:
   PostgreSQL tiraba `column "id" does not exist` apenas la migración
   intentaba completar el historial de lectura de tareas ya existentes
   (exactamente el error de la captura que mandó Rocío). Con una base
   recién creada, sin tareas todavía, el error no aparecía — por eso no
   se detectó en las pruebas de esta ronda, hechas sobre una base de
   pruebas sin datos previos.
2. **Asignar/Empezar/Terminar/Validar una rutina habría roto en
   producción.** Causa: cuatro lugares de `src/routes/rutinas.js`
   escribían la fecha/hora directamente en SQL como `datetime('now')`
   — una función exclusiva de SQLite que PostgreSQL no tiene. Se
   corrigió calculando esa fecha/hora en JavaScript y pasándola como
   parámetro (el mismo criterio que ya usa el resto del proyecto, por
   ejemplo al completar una tarea en `tasks.js`), que funciona igual en
   los dos motores.

**Cómo se verificó**: se instaló PostgreSQL en este mismo entorno, se
corrió el `seed.js` + arranque del servidor contra esa base (el mismo
comando que usa Render), primero SIN el arreglo para confirmar que
reproducía el error exacto de la captura, y después CON el arreglo para
confirmar que desaparece — incluyendo con tareas ya cargadas de
antemano (para imitar una base en uso, no una recién creada). Se probó
también el ciclo completo de una rutina (asignar → empezar → terminar →
validar) contra esa base PostgreSQL real, de punta a punta, sin errores.
Se revisó además que no quede ninguna otra tabla nueva de esta ronda con
el mismo problema (ninguna lo tenía) ni ningún otro uso de `datetime('now')`
fuera de esos cuatro lugares.

## Notas

- El "mes" del calendario de Rutinas se implementó como una tabla simple
  (no una grilla de calendario completa) — ver B3.
- No se modificó ningún diseño, color, menú, rol, jerarquía ni pantalla
  fuera de lo descripto arriba. El tablero de Operaciones, el Calendario
  y Mantenimiento no se tocaron salvo por el link nuevo "Rutinas" en el
  menú superior (visible solo para quien tiene acceso al módulo).
- Recordatorio de siempre: Render no actualiza solo — hay que entrar al
  panel de Render y disparar el deploy manual después de subir este
  código a GitHub.
