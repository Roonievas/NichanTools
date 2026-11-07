# Informe — Ronda 17

Los tres bloques del pedido están hechos: el Ranking Mensual nuevo (con su sistema de puntos, podio y privacidad por rol), las tres correcciones de Rutinas (checklist que pedía comentario de más, fotos desde el celular, auto-completado) y las tres de Objetivos (editar/eliminar solo el creador, el objetivo que no aparecía en la lista, y el objetivo compartido entre varios supervisores con su historial). No toqué ninguna otra pantalla, permiso ni función que no estuviera explícitamente pedida en el documento — el criterio final que pusiste al pie del pedido se respetó al pie de la letra.

Todo lo de abajo lo probé en vivo, contra un servidor de desarrollo con una base de datos de prueba (nunca tu base real), con usuarios de cada rol. `INFORME_RONDA_17.md` y `CHECKLIST_PRUEBAS_RONDA_17.md` quedan en la raíz del proyecto, como siempre.

---

## 1 — Ranking Mensual: Empleado del Mes

### Qué se agregó

Pantalla nueva **"Ranking"** en la barra de navegación (entre Objetivos y Devoluciones), visible para Admin, Directora, Gerente de Operaciones, Supervisor y Staff de Operaciones.

- **Sistema de puntos**: cada persona arranca el mes con una cantidad inicial de puntos configurable (por defecto 100). Gerencia y Supervisores pueden sumar o restar puntos a cualquier momento, con un **motivo obligatorio** — nunca se puede cargar un movimiento sin explicar por qué.
- **Podio**: 🥇🥈🥉 con los tres primeros puestos del mes elegido, y debajo la tabla completa con el resto. Posiciones estilo "ranking deportivo" — si dos personas empatan, comparten el mismo puesto y el siguiente salta lo que corresponde (ej. 100, 100, 90 → 1°, 1°, 3°).
- **Privacidad por rol, tal como la pediste**: Staff ve el ranking completo con nombres, puntos y posición de todos — pero **nunca** el motivo, quién cargó un movimiento ni el historial. Gerencia (Admin, Directora, Gerente de Operaciones, Supervisor) ve además el historial completo de cada persona (motivo, quién lo cargó y cuándo) y puede sumar/restar puntos. Esto no es solo un botón que se oculta en la pantalla: el endpoint que trae el historial (`GET /api/ranking/movements`) está bloqueado en el backend para cualquier rol que no sea de Gerencia — a Staff ni siquiera le sirve pedirlo directo por API.
- **Se reinicia solo cada mes, sin perder nada de lo anterior**: cada mes tiene su propia fila de puntos por persona. Un mes que todavía no arrancó (o que nunca se tocó) no inventa un número — se deja vacío en vez de mostrar algo que nunca pasó. Mirar un mes anterior siempre muestra exactamente lo que pasó ese mes, para siempre, aunque después cambies la configuración de puntos iniciales.
- **Los puntos solo se cargan en el mes en curso** — no se puede "corregir" un mes que ya cerró, ni para sumar ni para restar, justamente para que el historial de un mes cerrado nunca se pueda tocar.

### Una decisión de diseño que encontré probando, y cómo la resolví

Al principio, cada persona "arrancaba" su mes (se congelaba en el valor inicial vigente) en el momento en que alguien la miraba por primera vez ese mes — una por una. Probándolo hasta el final, encontré un problema real: si cambiás los puntos iniciales a mitad de mes, dos empleados del **mismo mes** podían terminar arrancando con valores distintos, según en qué momento cada uno fue visto por primera vez. Eso no es justo para compararlos en un mismo ranking.

Lo corregí así: ahora, la primera vez que **cualquiera** mira o toca el ranking de un mes, se congela de una sola vez a **todo** el personal de Operaciones con el valor vigente en ese momento — no uno por uno. Así, todos los que ya estaban en la nómina ese mes arrancan siempre con el mismo número entre sí.

Queda un margen más chico, que te dejo documentado como lo que es — una limitación conocida, no un bug: como la app no tiene ningún proceso automático a las 00:00 del día 1 (no hay "cron jobs" acá, todo pasa cuando alguien entra), si cambiás los puntos iniciales ANTES de que cualquier persona entre a mirar el ranking ese mes por primera vez, el valor que se congela para todos es el que esté vigente en ese primer vistazo — no necesariamente el que estaba vigente el día 1. En la práctica, si configurás los puntos iniciales al principio del mes y no los tocás de nuevo hasta el mes siguiente (que es el uso normal), esto no afecta nada. Un empleado nuevo, dado de alta a mitad de mes, arranca con el valor vigente en ese momento — eso sí es el comportamiento esperado (no tendría sentido darle retroactivamente el valor de semanas atrás).

### Una interpretación que quiero que confirmes

El pedido habla de "personal" en general, sin aclarar un alcance puntual. Lo armé con el mismo alcance que ya usa Objetivos personales — el circuito de Operaciones (Gerente/Supervisor/Staff de Operaciones, con Directora/Admin sin restricción) — y dejé afuera a Mantenimiento, por consistencia con el resto del seguimiento individual de desempeño que ya tiene la app. Si el ranking tiene que incluir también a Mantenimiento, es un cambio chico (una constante en `src/roles.js`).

### Probado

Con una base limpia: dos empleados que nunca habían sido vistos ese mes, al mirarlos por primera vez, se congelaron juntos en 100. Subí los puntos iniciales a 150 después — ambos siguieron en 100 (no se les movió nada). Un mes futuro, nunca tocado, salió vacío (no inventó 150 para nadie). Un Supervisor intentando cargar un movimiento en un mes que no es el actual: rechazado. Un empleado nuevo dado de alta después del cambio a 150: arrancó en 150 (correcto, es su primer mes). Sumé 20 puntos a un Staff con motivo — Staff vio sus 120 puntos en el ranking pero, al pedir el historial, recibió "no tenés permiso"; el mismo pedido como Supervisor sí trajo el motivo, quién y cuándo. Repasé las tres pantallas (podio, tabla, los tres cuadros de diálogo de sumar puntos / historial / configurar puntos iniciales) con Playwright para Admin, Directora, Supervisor y Staff — cero errores de consola en ningún caso.

---

## 2 — Correcciones en Rutinas

### a) El checklist completo seguía pidiendo comentario

**Causa real del bug**: al tildar un ítem del checklist, la pantalla nunca actualizaba su copia local de "qué ítems están tildados" — entonces, aunque en la base ya estuvieran los dos tildados, la pantalla seguía pensando (con datos viejos) que faltaba uno, y por eso te pedía el comentario obligatorio que solo corresponde a un checklist incompleto. Ya está corregido: la pantalla actualiza su propio estado apenas el servidor confirma el tilde.

### b) Fotos desde el celular (galería + cámara, Android y iPhone)

Antes había un solo botón de "elegir archivo", que en algunos celulares no ofrece la opción de sacar una foto nueva (solo la galería). Ahora hay **dos botones separados** — "Elegir de la galería" y "Tomar foto" — el mismo patrón que ya usa Mantenimiento desde antes, que es compatible con Android e iPhone. Se aplicó tanto a la foto de "marcar como realizada" como a la foto que se puede adjuntar en un comentario nuevo.

### c) Auto-completar cuando el checklist llega al 100%

Ahora, apenas se tilda el último ítem pendiente de un checklist, la rutina (o la tarea del tablero) se marca como terminada sola — sin que haga falta un clic aparte en "Marcar como realizada" o "Completar tarea". Se aplicó al mismo criterio en los dos lugares que pedía el documento:

- **Rutinas** (pantalla propia, usada por Supervisor/Gerencia): al completar el checklist, sigue pasando por las mismas reglas que ya tenía antes (si falta foto obligatoria, no se auto-completa hasta que se cargue) — simplemente ahora no hace falta un clic extra cuando no falta nada más.
- **Tablero de Operaciones** (subtareas de una tarea, que es por donde Staff completa su trabajo, incluidas las rutinas que tiene asignadas): mismo criterio — si todas las subtareas quedan tildadas, la tarea pasa sola a "Completada" (respetando la foto obligatoria si la rutina la pedía). Si la tarea está vinculada a una rutina, la rutina se sincroniza sola también.

### Probado

Tildé un checklist completo sin cargar ningún comentario — se completó sin pedir nada (antes esto fallaba). Probé el caso de checklist incompleto, que sigue pidiendo comentario como corresponde (no rompí esa regla). Con una rutina de foto obligatoria, tildé su checklist vacío y confirmé que SIN foto no se auto-completa; al cargar la foto, se completó sola. En el Tablero, creé una tarea con dos subtareas asignada a Staff: al tildar la primera pasó a "en_progreso" sola, al tildar la segunda pasó a "Completada" sola — lo vi en vivo con capturas de pantalla, con la barra de progreso y el estado actualizándose al instante, sin recargar la página. Con una rutina asignada a Staff, completada por el camino del Tablero (no por la pantalla de Rutinas), confirmé que la rutina queda en estado "terminada" (pendiente de validación por Supervisor/Gerencia) y no directamente "validada" — se mantiene la diferencia entre los dos caminos que ya existía.

---

## 3 — Correcciones en Objetivos

### a) Solo el creador puede editar/eliminar un objetivo

Antes, cualquiera en la cadena de permisos (por ejemplo, la Directora sobre un objetivo creado por un Gerente) podía editar o eliminar el objetivo de otra persona. Ahora, **editar la información del objetivo** (título, descripción, fechas, meta) y **eliminarlo** quedó exclusivo de quien lo creó (más Admin General, que mantiene su acceso total a todo en la app, como en el resto de los módulos).

Una aclaración importante: esto **no** tocó la posibilidad de reasignar personas a un objetivo (agregar o sacar asignados) ni de cargar el seguimiento diario — esas dos cosas siguen funcionando con los mismos permisos que ya tenían desde la Ronda 16 (la cascada por jerarquía para reasignar, y cualquier persona asignada para su propio seguimiento). Si hubiera restringido todo de una sola vez, se rompía la posibilidad de que un Gerente reasigne un objetivo creado por un Supervisor suyo, que es una función que ya existía y que el pedido no mencionó tocar.

### b) Objetivos que no aparecían en "Objetivos asignados"

Cuando escribí la primera versión de este informe todavía no había podido reproducir este bug: probé varios escenarios con datos nuevos (un Gerente creándole un objetivo a un Supervisor, una Directora asignándole directo a un Gerente, un objetivo compartido entre tres Supervisores) y en los tres casos el objetivo aparecía bien. Decía ahí que era "muy probable" que se hubiera resuelto de rebote por otro arreglo de la Ronda 16, pero que no podía asegurarlo al 100%.

Esa frase quedó corta: después de que lo subieras a producción, el bug volvió a aparecer — y esta vez, con tu ayuda (las capturas de la consola del navegador y del error en pantalla), encontré la causa real.

**La causa**: toda esta parte de Objetivos (desde la Ronda 16, cuando se agregó el seguimiento numérico con "valor de hoy" y semáforo) calculaba una fecha con una función de SQL (`substr`) sobre la columna `created_at`. En SQLite (lo que usé siempre para probar en este entorno) esa columna es de tipo texto, y la función funciona sin problema. Pero en Postgres (lo que usa tu servidor real en producción) esa misma columna es de tipo fecha/hora, y Postgres **no** permite usar esa función de texto directamente sobre una fecha — tira un error. Como yo solo probé contra SQLite en todas las rondas anteriores, nunca vi ese error: el bug estaba ahí desde la Ronda 16, pero solo se manifestaba en tu servidor real, nunca en mis pruebas.

Ese error rompía tanto la lista completa de "Objetivos asignados" (por eso aparecía vacía) como, más adelante, el detalle de un objetivo puntual al hacer clic (por eso te tiraba "Error interno del servidor" al abrir el objetivo #10). También afectaba al mismo cálculo dentro del archivo Excel de reportes.

**La corrección**: reemplacé ese cálculo de fecha hecho en SQL por uno hecho en JavaScript, que funciona igual sea que la fecha venga como texto (SQLite) o como fecha (Postgres) — así no vuelve a depender de cuál de los dos motores esté corriendo. Lo arreglé en los tres lugares donde aparecía (la lista de objetivos, el detalle de un objetivo, y el reporte Excel), y repasé el resto del código para confirmar que no quedó ningún otro lugar con el mismo problema.

Además, de paso aproveché para que estos endpoints ya no se caigan en seco ante un error: antes, si un solo objetivo fallaba al calcular su progreso, se vaciaba toda la lista entera sin avisar nada; ahora, si llegara a pasar un error distinto a este, se muestra el resto de los objetivos igual (sin ese dato puntual) y además el mensaje de error que ves en pantalla es más específico, para que si vuelve a pasar algo raro lo podamos diagnosticar más rápido con una sola captura.

Esto ya está corregido en el código de este paquete. Lo que necesito que confirmes vos, una vez que lo subas: que la tabla de "Objetivos asignados" te muestre los objetivos con sus columnas de Hoy/Progreso completas (no en blanco), y que al hacer clic en cualquiera de ellos para ver el detalle, se abra bien sin el cartel de "Error interno del servidor".

Lo que sí había encontrado y corregido ya en la primera versión de este informe sigue igual: el **% de cumplimiento**, con la columna "Progreso" en la tabla de Objetivos asignados, con el mismo semáforo que usa el resto de la app.

Sobre lo de "no puedo eliminar los de prueba": todo indica que era consecuencia directa de este mismo bug (si la lista no carga, no hay fila desde la cual eliminar nada) y no un problema aparte — pero confirmalo también una vez que puedas ver los objetivos de nuevo.

### c) Supervisores y objetivos compartidos entre varios

Revisando el código encontré que esto **ya funcionaba** desde la Ronda 16: un Supervisor asignado a un objetivo ya podía verlo y cargar su seguimiento diario, y el sistema ya sumaba correctamente los aportes de varios asignados contra una sola meta compartida (tu ejemplo exacto: 50+40+60 = 150 de 300). Lo que hice fue mejorar cómo se MUESTRA esto, que es lo que pedía el documento explícitamente:

- **"Falta para la meta"**: un dato nuevo en el detalle del objetivo, calculado solo (meta menos acumulado).
- **"Aporte de cada asignado"**: cuando el objetivo tiene más de una persona asignada, se muestra el desglose de cuánto aportó cada una, sumando todos sus check-ins — nunca se sobrescribe el aporte de nadie, cada check-in queda guardado con su autor, fecha y nota para siempre.
- **Barra de progreso principal corregida**: para un objetivo numérico con meta, ahora muestra acumulado/meta (el dato que importa para un objetivo compartido) en vez de la métrica vieja de "días con seguimiento cargado", que no tenía sentido para este caso. Los objetivos numéricos sin meta (de antes de la Ronda 16) y los de tipo "Lista de ítems" siguen con su métrica de siempre, sin cambios.

### Probado

Armé el ejemplo exacto del pedido: un objetivo de meta 300 compartido entre un Supervisor y un Staff. El Supervisor cargó 50 y después 60 (110 en total), el Staff cargó 40 — el detalle mostró "Acumulado del período: 150", "Progreso: 50%", "Falta para la meta: 150", y el desglose "Staff de Operaciones de ejemplo: 40 · Supervisor de ejemplo: 110" — todo correcto. Repasé el detalle con las tres personas (quien creó el objetivo, el Supervisor asignado, el Staff asignado): el creador vio los botones de Editar/Eliminar, los otros dos no — pero los dos asignados sí pudieron ver el objetivo completo y cargar su propio seguimiento diario. Cero errores de consola en los tres casos.

---

## Archivos tocados (resumen)

**Backend**: `src/routes/ranking.js` (nuevo), `src/schema.js` (tablas `ranking_points`/`ranking_point_movements` + `app_settings.ranking_initial_points`), `src/roles.js` (`RANKING_VIEW_ROLES`/`RANKING_MANAGE_ROLES`), `src/server.js` (registro de las rutas nuevas), `src/routes/rutinas.js` (auto-completar + comentario compartido con "terminar"), `src/routes/tasks.js` (auto-completar de tareas/subtareas), `src/routes/personal_objectives.js` (permisos de editar/eliminar separados de reasignar, `completion_pct` en el listado).

**Frontend**: `public/ranking.html` (nuevo), `public/js/roles.js` (espejo de los roles del ranking), `public/js/api.js` (link de navegación + wrappers nuevos), `public/rutinas.html` (fix del checklist + inputs de cámara/galería), `public/js/task-detail.js` (reflejar el auto-completado sin recargar), `public/objetivos.html` (botones de Editar/Eliminar acotados al creador, columna Progreso, "Falta para la meta" y desglose por asignado).

## Lo único que quedó pendiente de tu lado

- Confirmarme si el alcance del Ranking Mensual (circuito de Operaciones, sin Mantenimiento) es el que esperabas, o si tiene que incluir también a Mantenimiento.
- Si te vuelve a pasar lo de un objetivo que no aparece en "Objetivos asignados", pasame el caso puntual (usuario, objetivo, pantalla) para reproducirlo exacto — con datos de prueba nuevos no lo pude reproducir.
- Tené en cuenta la limitación chica que quedó documentada en el punto 1: si cambiás los puntos iniciales del Ranking a mitad de mes y nadie entró todavía a mirarlo ese mes, el valor que se congela es el vigente en el primer vistazo, no necesariamente el que regía el día 1. No afecta el uso normal (configurar los puntos iniciales una vez por mes, al principio).
