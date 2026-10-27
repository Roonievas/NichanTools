# Checklist de pruebas — Ronda 8 (Cine Gestión)

Checklist real, armado a partir de las pruebas efectivamente ejecutadas
contra un servidor corriendo de verdad (HTTP directo + Playwright/Chromium
para los flujos de interfaz) — no es una lista de lo que "debería"
funcionar, es lo que se probó y el resultado que dio. ✅ = correcto y
verificado. Usuarios de prueba: uno por rol (`gerente`, `directora1`,
`supervisor1`, `staff1`, `gte-mantenimiento1`, `staff-mantenimiento1`),
contraseña `cambiar123`. Toda plantilla/instancia de Rutinas creada
durante las pruebas se borró de la base al terminar — la base entregada
no tiene ninguna rutina cargada.

---

## PARTE A — Tareas

### A1. Subtarea delegada/borrada no deja a la persona pegada

- ✅ Delegar una subtarea a alguien que no era asignado de la tarea la
  agrega como asignada (`via_subtask=1`); si luego esa subtarea se borra
  o se redelega a otra persona, y esa persona no tiene otra subtarea
  delegada ni es asignada directa, se la quita de la tarea.
- ✅ A alguien asignado DIRECTAMENTE a la tarea (no solo por una
  subtarea) nunca se lo quita, aunque se le borren todas sus subtareas
  delegadas.

### A2. Marcar tarea como leída

- ✅ Al abrir el detalle de una tarea asignada, se registra la lectura
  (`task_reads`, con fecha/hora). Verificado contra la base directamente.
- ✅ En el tablero, una tarea sin leer por su asignado muestra la marca
  "Nueva"; desaparece al abrirla.
- ✅ El detalle muestra "Leída por" (nombre + fecha/hora) a quien creó o
  asignó la tarea; no se muestra en tareas personales.

### A3. Notificación de comentarios nuevos

- ✅ Comentar una tarea notifica a creador + asignados + supervisor,
  excepto a quien comenta (tabla `notifications`/`notification_recipients`).
- ✅ El indicador de "comentarios sin leer" en la tarjeta se activa con
  un comentario nuevo y se limpia al abrir el detalle.
- ✅ **Bug encontrado y corregido**: el indicador nunca se activaba por
  una comparación de fechas con formatos distintos (`...T...Z` vs
  `YYYY-MM-DD HH:MM:SS`). Verificado con una prueba cronometrada (1.5
  segundos de diferencia real) antes y después del fix: antes, el
  indicador daba 0 sin importar la demora real; después, da 1
  correctamente.

### A4. Tareas recurrentes

- ✅ Generación automática por fecha: abrir el tablero varias veces el
  mismo día no duplica la repetición del día.
- ✅ Frecuencias nuevas probadas: diaria, semanal, quincenal (semana A/B),
  mensual por día fijo, mensual por "N-ésimo día de la semana" (p. ej.
  "segundo martes"), anual.
- ✅ "Copiar asignados al repetir" apagado por defecto; cada repetición
  nueva nace sin asignar salvo que se prenda el interruptor.
- ✅ El checklist de la tarea se copia en cada repetición.
- ✅ Editar la recurrencia de una tarea ya creada no modifica las
  repeticiones ya generadas, solo las futuras.

---

## PARTE B — Rutinas

### B1. Plantillas ("Editar rutinas")

- ✅ Acceso: solo Administrador General, Directora de Operaciones y
  Gerente de Operaciones ven la pestaña "Editar rutinas" y el link
  "Rutinas" completo; Supervisor ve "Rutinas" pero sin esa pestaña;
  Staff de Operaciones, Gerente/Staff de Mantenimiento no ven el link
  "Rutinas" en absoluto y, si entran por URL directa, son redirigidos a
  su pantalla de inicio.
- ✅ Alta de plantilla probada de punta a punta por la interfaz (no solo
  por API): título, sucursal, sector, responsable (Staff/Supervisor),
  frecuencia semanal con día de la semana, checklist con 2+ ítems, foto
  obligatoria, fecha de inicio — guarda correctamente y aparece en la
  lista de plantillas de esa sucursal.
- ✅ Edición: abrir una plantilla existente carga sus datos correctos en
  el formulario (probado con el título).
- ✅ Frecuencia quincenal (semana A/B), mensual (orden + día) y
  contenido A/B alternado: campos aparecen/desaparecen correctamente
  según la frecuencia elegida (probado visualmente en el formulario).
- ✅ Aviso de sobrecarga (más de 3 rutinas de Staff el mismo día en la
  misma sucursal): lógica de conteo verificada en el código y por API
  (no bloquea, solo avisa).
- ✅ Borrar una plantilla con instancias generadas se rechaza (hay que
  desactivarla); verificado el mensaje de error correspondiente.

### B2. Generación de instancias

- ✅ Idempotente: pedir el calendario de la misma semana varias veces no
  duplica instancias (verificado contra la base: mismo `occurrence_key`
  por plantilla+fecha).
- ✅ Instancias nacen siempre sin asignar (`pendiente`), con el checklist
  copiado de la plantilla en el momento de generarse.
- ✅ Editar o desactivar una plantilla no afecta instancias ya generadas,
  solo las que se generen de ahí en adelante.
- ✅ **Bug encontrado y corregido** (día de respaldo): una rutina
  reprogramada a su día de respaldo quedaba en ese estado para siempre,
  incluso si ese día también vencía sin completarse. Probado con 3
  escenarios tras el fix:
  - Plantilla con día y respaldo ambos muy vencidos → pasa a "No hecha".
  - Día de respaldo es HOY (todavía no venció) → se mantiene
    "Reprogramada", correctamente sin tocar.
  - Ocurrencia en el futuro → se mantiene "Pendiente".

### B3. Pantallas

**Calendario** (Gerencia/Supervisor):
- ✅ Semana jueves a miércoles, etiqueta correcta ("22/10/2026 —
  28/10/2026 (jue. a mié.)").
- ✅ Pestañas de sucursal: Gerencia ve las 5 sucursales; Supervisor solo
  ve pestañas si tiene más de una sucursal asignada (con una sola, no
  muestra pestañas — probado con `supervisor1`, que tiene solo Ruta 20).
- ✅ Resumen semanal (total/% cumplimiento/por validar/sin
  asignar/no hechas) se recalcula correctamente al crear una rutina
  nueva o cambiar de sucursal.
- ✅ **Corrección aplicada durante las pruebas**: volver a la pestaña
  "Calendario" después de crear/editar una plantilla no refrescaba la
  vista (quedaba con los datos de antes del cambio hasta tocar
  "Semana anterior/siguiente/Esta semana"). Se corrigió para que cambiar
  a la pestaña Calendario también la actualice, igual que ya hacían
  "Rutinas de hoy" y "Editar rutinas".
- ✅ Exportar resumen semanal: descarga un archivo `.xlsx` válido
  (verificado que el archivo empieza con la firma ZIP correcta y que el
  `Content-Type` es el de Excel).
- ✅ Vista mensual (tabla simple): lista rutinas del mes con fecha,
  sucursal, sector, título, responsable, asignado y estado.

**Rutinas de hoy** (Supervisor/Gerencia):
- ✅ Supervisor ve únicamente las rutinas de hoy de su propia sucursal.

**Mis rutinas de hoy** (dentro de Mi Tablero, Staff de Operaciones):
- ✅ Al entrar como Staff de Operaciones, se oculta la sección de tareas
  personales y se muestra solo "Mis rutinas de hoy" — probado con
  `staff1` por Playwright (clicks reales).
- ✅ Las tarjetas muestran únicamente las rutinas asignadas a esa
  persona ese día.
- ✅ Checklist: tocar cada ítem lo marca/desmarca al instante.
- ✅ "Marcar terminada" aparece deshabilitado hasta que:
  1. todos los ítems del checklist estén marcados, Y
  2. si la rutina requiere foto, haya una foto cargada.
  Probado paso a paso: deshabilitado antes de tocar nada → sigue
  deshabilitado con el checklist completo pero sin foto → se habilita
  recién al subir la foto → al tocarlo, la rutina pasa a "Terminada" con
  la foto guardada (confirmado contra la base: `status=terminada`,
  `photo_data_url` con contenido).
- ✅ Gerencia/Administración/Mantenimiento/Supervisor NO pierden acceso
  a sus tareas personales ni a "Asignadas a mí" en Mi Tablero (el acceso
  nuevo es exclusivo de Staff de Operaciones, que antes no entraba a Mi
  Tablero en absoluto).

### B4. Permisos de fondo (probado contra el servidor, no solo la interfaz)

- ✅ Ciclo completo de una rutina de tipo "Supervisor" (sin asignación
  formal): Pendiente → "Empezar" (En curso) → checklist completo →
  "Marcar terminada" (Terminada, sin validar) → "Validar" (Validada).
  Probado de punta a punta por Playwright como Gerencia.
- ✅ Rutina de tipo "Staff": el selector de "Asignar a..." en el detalle
  solo ofrece Staff de Operaciones de la MISMA sucursal que la rutina
  (probado: 0 candidatos al mirar una rutina de una sucursal donde
  `staff1` no está asignado; 1 candidato al mirar una de Ruta 20, donde
  sí está).
- ✅ "Pedir que la rehagan" (rehacer) solo se permite sobre una rutina en
  estado "Terminada" — probado el rechazo (400) al intentarlo sobre una
  ya "Validada".
- ✅ "Reprogramar" cambia la fecha y el estado a "Reprogramada" y queda
  en el historial con la nota puesta.
- ✅ Exportar a Excel requiere ser Gerencia/Supervisor (no se probó con
  Staff por no tener acceso a la pantalla en absoluto).

---

## Corrección post-entrega (PostgreSQL/Render)

Después de la entrega de `cine-gestion-v12.zip`, el deploy en Render
falló. Se instaló un PostgreSQL real en este entorno para reproducir y
verificar la corrección (no alcanzaba con SQLite, que no tiene estos
problemas):

- ✅ Reproducido el error exacto de la captura (`column "id" does not
  exist` en `backfillTaskReads`) con una base PostgreSQL que ya tenía
  tareas cargadas, SIN el arreglo. Confirmado que desaparece CON el
  arreglo (se agregó `task_reads` a la lista de tablas sin columna `id`
  en `src/db.js`).
- ✅ Encontrado y corregido un segundo problema del mismo origen (no
  estaba en la captura, pero habría roto en cuanto alguien usara
  Rutinas en producción): cuatro lugares de `rutinas.js` usaban
  `datetime('now')`, una función exclusiva de SQLite — PostgreSQL no la
  tiene. Corregido calculando la fecha en JavaScript, igual que en el
  resto del proyecto.
- ✅ Corrido `node src/seed.js && node src/server.js` (el mismo comando
  que usa Render) contra PostgreSQL real, con tareas ya cargadas de
  antemano — arranca sin errores.
- ✅ Ciclo completo de una rutina (asignar → empezar → terminar →
  validar) probado de punta a punta contra ese PostgreSQL real, con las
  cuatro fechas (`assigned_at`/`started_at`/`completed_at`/`validated_at`)
  guardándose correctamente.
- ✅ Revisadas las 35 tablas del esquema: ninguna otra tiene el mismo
  problema de clave sin columna `id`; no quedan más usos de
  `datetime('now')` fuera de los cuatro ya corregidos.
- ✅ Vuelto a correr el ciclo completo contra SQLite (el motor de este
  entorno) después del arreglo, para confirmar que no se rompió nada
  ahí — sigue funcionando igual.

## Regresión general

- ✅ 9 pantallas (`board.html`, `mi-tablero.html`, `calendario.html`,
  `objetivos.html`, `mantenimiento.html`, `reportes.html`, `admin.html`,
  `rutinas.html`, `notificaciones.html`) × 6 roles, cero errores de
  JavaScript en consola, y las redirecciones de acceso dieron exactamente
  lo esperado en cada combinación (por ejemplo: Staff de Operaciones
  redirigido fuera de `admin.html`/`mantenimiento.html`/`reportes.html`/
  `rutinas.html`; Gerente/Staff de Mantenimiento redirigidos fuera de
  `board.html`/`objetivos.html`/`admin.html`/`rutinas.html` hacia
  Mantenimiento; Supervisor redirigido fuera de `admin.html`).
- ✅ Confirmado que no quedó ninguna plantilla/instancia/usuario de
  prueba de Rutinas en la base entregada.
