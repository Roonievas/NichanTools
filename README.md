# Cine Gestión

App de gestión de tareas por área (estilo Asana/ClickUp) hecha a medida para
Cines Dino - Ruta 20. Tableros tipo Kanban con una columna por persona,
calendario, panel de objetivos (percap, sub-objetivos) y evaluación de
supervisores.

**Cero dependencias externas obligatorias**: está escrita solo con módulos
nativos de Node.js (no usa Express, ni bcrypt, ni ninguna librería de npm),
así que corre en cualquier lado con solo tener Node.js 22 o más nuevo
instalado. Guarda los datos en SQLite (un archivo) por defecto, y también
puede usar una base PostgreSQL gratuita (Supabase) si querés que los datos
persistan sí o sí en un hosting gratuito.

## Novedades y ajustes de Servidores, DCP, Vencimientos, Anomalías y Pósters (diciembre 2026, Fase 3)

Detalle, pruebas y limitaciones en `INFORME_NOVEDADES.md`.

- **Novedades:** muro de la intranet con fotos, categorías, complejos y público (Gerentes · Supervisores · Staff); fijadas, vencimiento y Archivo; Staff "a decisión del gerente"; comentarios en hilo, "Leído por X de Y", "👍 Entendido", globito en el menú, tarjeta "Últimas novedades" en el Inicio y reporte.
- **Servidores:** "También en: Sala 4 · TMS", filtro "Está en 2 o más lugares", resumen al autorizar y pestaña "Por película".
- **Carga de DCP:** siempre suma al servidor; "+ Otra sala"; destildar saca lo que entró desde acá; chips cargado / pendiente / borrado.
- **Vencimientos:** nivel Próximo (31–60 días), aviso único por lote y "Días de aviso" configurables.
- **Anomalías:** contador del mes por sala, panel "Pendientes para el técnico". **Pósters:** Todos · Pósters · Banners.
- Pruebas: `bash tests/novedades/run.sh` (puerto 3996).

## Transferencias, productos desde Excel y Carga de DCP (diciembre 2026)

Detalle, pruebas y limitaciones en `INFORME_TRANSFERENCIAS_DCP.md` y, para la corrección de productos (sin sección Catálogo), en `INFORME_PRODUCTOS_EXCEL.md`.

- **Transferir entre planillas:** botón en cada planilla y en Stock. Varios productos, buscador por nombre o código, "Hay / Quedan / pasan a", cajas + sueltas. En Candy no toca el conteo: se acumula en "Ingresó" y se calcula la "Salida". Anular genera el movimiento inverso. Vista **Movimientos** y reporte de Transferencias.
- **Importar Excel (Planillas):** único lugar de alta de productos. El Excel trae Código / Descripción / Conteo (con títulos arriba); el código es la clave: crea los nuevos (sin asignar) y actualiza la descripción de los que ya están. No toca stock ni asignaciones; el Conteo solo se usa si se elige una planilla.
- **Asignar productos:** desde Planillas o desde cada planilla. Se tildan productos y se agregan a una planilla; cada planilla muestra solo lo asignado, en el orden elegido (arrastrable).
- **Mover productos:** el producto deja una planilla y pasa a otra con toda su cantidad, con historial en las dos (distinto de Transferir, que pasa una parte).
- **Importador de Excel:** encuentra la fila de encabezado, ignora filas y columnas vacías y los totales, muestra ejemplos en cada columna y la vista previa completa.
- **Vencimientos:** importar desde Excel con solo producto (o código) y fecha; lo no reconocido se elige a mano y queda recordado.
- **Proyección → Carga de DCP:** cada DCP que ingresa, quién lo recibió y en qué salas y TMS está cargado; al tildar una sala se suma al Contenido de servidores (desde la Fase 3, siempre). Reporte por fechas y complejo.
- Pruebas: `bash tests/transferencias-dcp/run.sh`.

## Ajustes de diciembre 2026, segunda tanda

Detalle, pruebas y limitaciones en `INFORME_AJUSTES_DIC_2026_B.md`.

- **Rutinas por número de día:** en Mensual y Quincenal se puede elegir "Por número de día" (grilla del 1 al 31 más "Último día del mes"). Si el mes no tiene ese día, cae el último.
- **Contenido de servidores:** las tarjetas muestran el servidor ("Sala 3 · Doremi IMS3000"), con nombre propio opcional. La pestaña "Todas" es compacta, con "Ver contenido" y "Desplegar todo".
- **Reportes → Objetivos:** incluye los objetivos cuyo período se cruza con el rango; hojas nuevas (Cargas diarias, Subtareas, Tendencia) y una pestaña por hoja en pantalla.
- **Selector de asignados:** buscador, filtro por rol y por complejo, lista agrupada, "Seleccionar todo el grupo", teclado; hoja inferior en el celular.
- **Rendimiento:** listas sin fotos en base64, consultas agrupadas, compresión y caché. Para medir: `LOG_SLOW=1` y `tests/rendimiento/`.
- Pruebas: `bash tests/ajustes-dic2026/run.sh`.

## Módulo Inventario, y Anomalías y Pósters en Proyección (diciembre 2026)

La sección **Inventario** reemplaza las planillas de insumos. Tiene Planillas
(Candy por día, y gavetas y sectores que conservan sus cantidades), Stock
general, Desperdicios, Vencimientos y Notas del equipo, con importación desde
Excel. Suma el rol **Staff de operaciones e inventario**. En Proyección se
agregan **Anomalías** por sala y **Pósters y banners**. Todo sale en Reportes,
con Excel y PDF.

- Qué se hizo, permisos, pruebas y pendientes: `INFORME_INVENTARIO.md`.
- Pruebas para hacer después de desplegar: `CHECKLIST_PRUEBAS_INVENTARIO.md`.
- Pruebas automáticas: `tests/inventario/`.

## Módulo Proyección (diciembre 2026)

La sección **Proyección** reemplaza las planillas de la cabina. Tiene Inicio
con avisos y siete pantallas: Equipos, Trailers, Publicidades, Trailers por
disco, Servidores, Lámparas y Limpieza. Suma el rol **Proyeccionista** (un
Staff de Operaciones que además entra a Proyección) y cambia la vista de
tareas del Staff a tarjetas de tres columnas, con festejo al completar.

- Qué se hizo, permisos, pruebas y pendientes: `INFORME_PROYECCION.md`.
- Pruebas para hacer después de desplegar: `CHECKLIST_PRUEBAS_PROYECCION.md`.
- Ronda de ajustes R2 (Proyección en Reportes, máximo de 15" en publicidades,
  buscar trailers en todos los complejos): `INFORME_PROYECCION_R2.md` y
  `CHECKLIST_PRUEBAS_PROYECCION_R2.md`.
- Pedido, bocetos y capturas: `docs/proyeccion/`. Pruebas: `tests/proyeccion/`.

## Concesiones: justificaciones (Ronda C8, diciembre 2026)

Motivos de justificación (administrados por el Administrador General; se
desactivan, nunca se borran) con dos efectos: **descuenta** (la cantidad
aprobada deja de contar como diferencia) o **clasifica** (sigue contando,
explicada por el motivo). Cada justificación guarda el efecto de su motivo
al aprobarse. El **Supervisor** importa el conteo diario de sus sucursales y
justifica cada diferencia con motivo, cantidad y foto obligatoria; aprueban
el **Gerente de Operaciones** de esa sucursal o el **Administrador General**
(nunca quien la cargó), con avisos en Notificaciones. Solo cuentan las
aprobadas: el Resumen suma el bloque "Diferencias justificadas por motivo"
y Diferencias diarias marca las celdas. Tablas nuevas `conc_motivos` y
`conc_justificaciones`, todas aditivas. Plan en `docs/concesiones/PLAN-2.md`;
detalle y pruebas en las secciones 2.5 y 5.5 de `INFORME_CONCESIONES.md`.

## Concesiones: Reportes (Ronda C7, diciembre 2026)

Nueva pestaña **Reportes** dentro de Concesiones, con cuatro reportes y su
descarga a Excel desde el servidor: **Stock del día** por sucursal (conteo,
stock del sistema o diferencia vigente, con "s/c" para lo no contado),
**Insumos vendidos** (consumo teórico por recetas, con combos expandidos y
los faltantes listados aparte), **Composición de ventas** por grupo con la
venta perdida del Resumen, y **Rendimiento por períodos** (período A
contra B, vendibles a precio de venta e insumos a costo). Se arman
alrededor de los cálculos existentes, sin cambiarlos. Mismos permisos que
el resto del módulo. Plan en `docs/concesiones/PLAN-2.md`; detalle y
pruebas en la sección 2.4 y 5.4 de `INFORME_CONCESIONES.md`.

## Módulo Concesiones (Rondas C1 a C6, diciembre 2026)

Nueva sección **Concesiones** que reemplaza al sistema aparte "Diferencias
Candy" (Render + Supabase): controla las diferencias de stock de candy por
sucursal a partir de los Excel de boletería (conteo diario `.xls`,
catálogo `.xls`, ventas `.xlsx` y planilla de costos) y calcula pérdida a
costo, venta perdida y porcentaje de pérdida. Seis vistas (Resumen,
Diferencias diarias, Importar reportes, Costos, Recetas y Cómo se calcula),
lector propio de `.xls` sin dependencias, ajustes con justificación e
historial, papelera para todo lo eliminado, descargas a Excel generadas en
el servidor y paso de datos desde la copia `.json` del sistema anterior.
Por ahora solo para Administrador General y Directora de Operaciones
(`CONC_ROLES`); el paso de datos, solo Administrador General. Tablas
nuevas `conc_*`, todas aditivas. Detalle, pruebas y pendientes en
`INFORME_CONCESIONES.md`; checklist en `CHECKLIST_PRUEBAS_CONCESIONES.md`;
plan en `docs/concesiones/PLAN.md`.

## Ajustes de Mantenimiento y Matafuegos (diciembre 2026)

Carga de observaciones sin foto y corrección de datos con historial (Gerente
de Mantenimiento y Admin General), sucursal de trabajo fija al cargar,
módulo renombrado a "Procedimientos y manuales", vencimiento de matafuegos
por fecha de fabricación (ABC, ABCK, AK y K 20 años; BC y C3 30 años) con
avisos automáticos, y tipos de
matafuego ofrecidos: ABC, BC, A-B-C-K, AK y C3. Detalle en
`INFORME_AJUSTES_MANTENIMIENTO_MATAFUEGOS.md`. Reglas de trabajo para Claude
Code en `CLAUDE.md`.

## Ronda 22

Sesiones persistidas en la base (los reinicios de Render ya no desconectan
a nadie antes de los 120 minutos), menú lateral que arranca cerrado en cada
sesión, Mantenimiento con selección de sucursal y filtros visibles, lectura
de tareas solo por Gerente de Mantenimiento, Controles de matafuegos con un
único flujo de carga, sin duplicados, fecha de fabricación y avisos
automáticos de vencimiento, respuestas a notificaciones por destinatario,
Rutinas con día operativo hasta las 02:00 (hora Argentina) y
reprogramación corregida, reporte de Rutinas en Reportes, y rediseño visual
y responsive. Detalle, causas, migraciones y pendientes en
`INFORME_RONDA_22.md`.

## Ronda 21

Navegación nueva con menú lateral (Mi Tablero, Operaciones, Mantenimiento,
Calendario, Notificaciones, Reportes, Procedimientos, Administración), módulo
**Controles** (matafuegos, handys, maquinarias, luces de emergencia),
módulo **Procedimientos** (PDF por área), archivo y reversión de tareas de
Mantenimiento, nombre/apellido separados en Usuarios, notificaciones solo de
Newsletter/Calendario y rediseño general. Se eliminó Devoluciones (sus datos
quedan en la base). Detalle completo, migraciones y pendientes en
`INFORME_RONDA_21.md`. Importación de los Excel de Controles: ver
`docs/controles/LEEME.md`.

## Novedades de esta versión (v9 / Ronda 5)

Ronda de cambios sobre el documento "PROMPT — NUEVAS MODIFICACIONES CINE
GESTIÓN" (28 secciones). El detalle completo — causa de cada bug, archivo
por archivo, qué se verificó y el análisis de arquitectura pedido — está en
`INFORME_RONDA_5.md`. Resumen:

- **Mantenimiento — eliminar tareas**: nuevo `DELETE /api/maintenance/:id`,
  solo para Admin General / Gerente de Mantenimiento; borra en cascada sus
  fotos y evaluaciones (sin registros huérfanos).
- **Mantenimiento — fotos**: ahora se pueden elegir varias fotos a la vez
  (galería) y/o sacarlas con la cámara del celular, de a una o varias veces
  (se van sumando, nunca se pisan), tanto al cargar una tarea como después
  (botón "+ Agregar fotos" en el detalle). Antes solo se podía cargar una
  foto en total — era un bug real.
- **Mantenimiento — tareas duplicadas**: un doble click en "Guardar" ya no
  crea tareas repetidas. El frontend deshabilita el botón, pero la
  protección real está en el backend (`request_token` + índice UNIQUE): aun
  dos requests casi simultáneas solo crean una fila.
- **Mantenimiento — permisos del Gerente**: se investigó a fondo el reporte
  de que Gerente de Mantenimiento no podía modificar una tarea; no se pudo
  reproducir (ver informe) — el síntoma coincide con un bug de otra ronda ya
  corregido antes de este pedido.
- **Mantenimiento — área "Lobby"**: agregada a la lista de áreas físicas.
- **Mantenimiento — tabla de Gerencia**: filtros por Estado, Prioridad,
  Sucursal, Área, Descripción, Creador, Asignado, Leída y rango de fechas,
  con pill "Filtros" para mostrar/ocultar la barra; columna Descripción
  redimensionable arrastrando su borde (y más ancha por defecto).
- **Mantenimiento — Staff**: las tareas se ven ordenadas por fecha, con
  filtro por Prioridad, selector Lista/Cuadro (igual que Operaciones), foto
  obligatoria para finalizar (validado también en el backend) y una opción
  nueva, "+ Agregar tarea realizada", para registrar un trabajo propio ya
  hecho que no estaba cargado (sin poder asignárselo a otra persona).
- **Mi Tablero**: la pestaña "Completadas" ahora existe siempre (nunca se
  oculta) y lista todo el historial; lo que cambia según el día es la tarea
  del listado "Pendientes" (se sigue viendo el mismo día que se completa, y
  al otro día deja de listarse ahí — nunca se borra de la base).
- **Sesión**: cierre automático real tras 10 minutos sin actividad —
  invalidado en el servidor (no solo un redirect del frontend con el token
  todavía válido); ningún endpoint protegido sigue aceptando esa sesión.
- **Rendimiento**: se encontraron y corrigieron dos problemas reales de
  N+1 (`/api/users` y `/api/tasks` hacían varias queries por fila en un
  loop), se agregaron índices que no existían en ninguna tabla, y se subió
  el límite de tamaño de request para que varias fotos juntas no fallen.
  Detalle completo (causa, cambio, impacto medido) en el informe.
- **Arquitectura**: análisis de Hostinger, Wix, Vercel, Neon vs. Supabase,
  Postman y JWT, con una recomendación concreta — nada de esto se migró ni
  se implementó, es solo el análisis pedido.

## Novedades de la versión anterior (v8 / Ronda 4)

Ronda de cambios sobre el documento "PROMPT — IMPLEMENTACIÓN DE CAMBIOS CINE
GESTIÓN / Ronda 3 — 29/09/2026" (41 secciones). El detalle completo,
archivo por archivo y con qué se verificó de cada punto, está en el informe
de esta entrega. Resumen:

- **Operaciones**: se corrigió que las áreas eliminadas volvían a aparecer
  después de un reseed/redeploy; nueva pill "Filtros"; solo quien creó una
  tarea (o Gerencia/Admin) puede editarla cuando la creó un Gerente de
  Operaciones o Admin; el tablero oculta a quienes no tienen tareas
  asignadas; se corrigió un parpadeo tablero→lista al entrar como Staff.
- **Calendario**: la grilla compacta (puntos de color) ahora es solo para
  pantallas chicas — en escritorio vuelve a mostrar una lista de títulos por
  día, como el diseño original.
- **Objetivos**: pantalla rediseñada en dos pills, "Objetivos" (tabla, con
  filtros Rol/Usuario/Fecha, estados explícitos Pendiente/En
  proceso/Finalizado y detección automática de "vencido sin cumplir") y
  "Evaluación" (un único flujo Rol→Usuario que reemplaza los dos formularios
  separados de antes); se eliminó por completo "Nuevo período"; un Gerente
  de Operaciones ya puede asignar objetivos directamente a Staff de
  Operaciones.
- **Mantenimiento**: pantalla dividida en pills "Mantenimiento" y
  "Evaluaciones" (esta última solo para Admin/Gerente de Mantenimiento);
  nuevo sistema de evaluación de Staff de Mantenimiento (9 criterios de 1 a
  10 + área + observación) una vez finalizada una tarea, con tabla de
  resultados y resumen por áreas.
- **Visual**: corregido un bug de fondo blanco detrás del logo cuando es un
  PNG transparente; el checkbox "Recordar usuario" del login ahora queda
  agrupado correctamente dentro de su caja; los checkboxes de Estado en
  Reportes se reordenaron con una clase dedicada en vez de estilos inline.
- **Bugs encontrados y corregidos al verificar lo anterior**: el detalle de
  una observación de Mantenimiento (`GET /api/maintenance/:id`) no traía el
  nombre de la sucursal ni el del Staff asignado (le faltaba el JOIN que sí
  tiene el listado); una ruta fija (`/api/maintenance/eval-areas`) estaba
  registrada después de una ruta con parámetro (`/api/maintenance/:id`), que
  la interceptaba antes de llegar a ella.

## Novedades de la versión anterior (v6)

Ronda de cambios pedida sobre el documento de especificación anotado en rojo.
Resumen (el detalle completo, con antes/ahora y qué se verificó de cada rol,
quedó en el informe de esta entrega):

- **Operaciones**: se muestra quién cargó cada tarea; Staff de Operaciones
  ahora solo ve sus propias tareas asignadas (antes veía todas las de su
  área/sucursal); un Supervisor ya no puede asignarle tareas ni borrar
  tareas creadas por Gerencia/Administrador; el tablero de gestión separa
  las columnas de Staff en una sección minimizable aparte; el tablero de
  Staff quedó fijo en modo Lista.
- **Calendario**: panel nuevo, con grilla mensual navegable, eventos
  (reservas de cumpleaños, avant premières, colegio/empresa, alquiler de
  sala, reservas de aliados, shows, feriados, días no laborables), aviso
  automático a Mantenimiento cuando un evento lo requiere, y cumpleaños de
  usuarios que aparecen solos, todos los años, sin cargarlos a mano.
- **Administración**: nuevo botón para editar un usuario existente; al crear
  un usuario se le puede cargar la fecha de nacimiento, que genera solo el
  evento de cumpleaños en el Calendario.
- **Mi Tablero**: las tareas personales ahora pueden tener sucursal; las
  completadas quedan ocultas por defecto, con un botón para mostrarlas.
- **Notificaciones**: quién le puede escribir a quién ahora sigue una
  jerarquía (los mandos se escriben libremente entre sí, y cada uno solo
  hacia su línea de Staff); cada respuesta en una conversación vuelve a
  avisar como "no leída" a los demás involucrados.
- **Limpieza**: se eliminó `src/routes/personal_tasks.js` (código muerto,
  sin ninguna pantalla que lo usara).

## Corrección (v5.1): sesión vieja con rol que ya no existe

Después de migrar de 3 a 6 roles, alguien que había iniciado sesión **antes**
de actualizar (por ejemplo con el rol viejo "gerente") podía quedar con una
pantalla rota (sin barra de navegación ni pestañas) al recargar la página,
aunque los datos en la base ya estuvieran migrados correctamente. La causa:
la cookie de sesión guarda el rol tal como estaba en el momento del login, y
no se comparaba contra la lista de roles válidos actuales.

Se corrigió en `src/middleware/auth.js`: ahora, si una sesión trae un rol que
ya no existe en el sistema, se la invalida automáticamente (se borra la
cookie y se responde 401), lo que hace que la app redirija sola a la
pantalla de login. La persona solo necesita volver a iniciar sesión una vez
con su usuario y contraseña de siempre; a partir de ahí el problema no
vuelve a aparecer (ni con esta migración ni con una futura).

## Novedades de esta versión (v5)

- **Modelo de roles ampliado: de 3 a 6 roles.** Antes había Gerente/Supervisor/Staff;
  ahora hay:
  - **Administrador General**: reemplaza al viejo "Gerente". Acceso total:
    usuarios (crear/editar/activar-desactivar/eliminar, cambiar
    contraseñas, roles), áreas, sucursales, configuración general,
    respaldo, objetivos/evaluaciones, y accede a todo lo demás sin
    restricciones.
  - **Gerente de Mantenimiento** *(rol nuevo)*: gestiona el módulo de
    Mantenimiento — ve todas las observaciones cargadas por Gerente de
    Operaciones y Supervisores, las abre (pasan a "Leída"), completa
    materiales/fechas/observaciones y **es, junto con el Administrador
    General, el único rol que puede asignarlas a Staff de Mantenimiento**.
    También tiene Mi Tablero.
  - **Gerente de Operaciones** *(rol nuevo)*: tiene toda la funcionalidad de
    Operaciones que antes tenía el Gerente (tableros, crear tareas,
    calendario, objetivos, Mi Tablero) y además puede **cargar** anomalías
    de Mantenimiento (con foto obligatoria) — pero no puede gestionarlas ni
    asignarlas a Staff de Mantenimiento; una vez cargada, queda pendiente
    para que Gerente de Mantenimiento la revise.
  - **Supervisor**: sin cambios en lo que ya tenía (tableros y tareas de sus
    áreas/sucursales, Mi Tablero); ahora también puede cargar anomalías de
    Mantenimiento (igual que Gerente de Operaciones, tampoco puede
    asignarlas).
  - **Staff de Operaciones**: reemplaza al viejo "Staff". Misma
    funcionalidad de Operaciones que ya tenía (sus tareas asignadas,
    reacciones 👍/👎). **Ya no tiene acceso al módulo de Mantenimiento.**
  - **Staff de Mantenimiento** *(rol nuevo)*: navegación mínima — únicamente
    "Mantenimiento" (solo ve sus propias tareas asignadas, nunca las
    pendientes de asignar ni las de otro Staff) y "Notificaciones". Abre su
    tarea, consulta la información cargada por Gerencia, la marca
    finalizada y puede agregar una observación.
- **Navegación reorganizada**: la sección "Tableros" pasó a llamarse
  "Operaciones" y **contiene únicamente** los tableros de Operaciones — ya
  no comparte espacio con Mantenimiento ni con Administración, que tienen
  su propia entrada en el menú (visible solo para quien corresponda según
  su rol). Quien no tiene acceso a una pantalla ya ni la ve en el menú.
- **Crear tarea, abrir tarea y ver una tarea asignada usan ahora la misma
  pantalla** (el panel lateral / "drawer"): el formulario de "Nueva tarea"
  dejó de ser una ventana emergente centrada distinta y pasó a ser el mismo
  panel deslizante que ya se usaba para ver/editar una tarea, con la misma
  tipografía y los mismos componentes.
- **Se eliminó el campo "Fuente"** (se había agregado en la v4) de todos
  lados: crear tarea, Mi Tablero, Operaciones, abrir tarea y detalle de
  tarea. Ya no aparece en ninguna pantalla.
- **Migración de datos automática y segura**: si ya tenías usuarios con los
  roles viejos (`gerente`, `supervisor`, `staff`), al iniciar el servidor se
  traducen solos y sin perder nada: `gerente` → `Administrador General`,
  `staff` → `Staff de Operaciones` (`supervisor` sigue llamándose igual).
  Se conservan los mismos usuarios, contraseñas, tareas, comentarios, fotos,
  notificaciones y observaciones de mantenimiento — no hay que recargar ni
  reconfigurar nada a mano. Como siempre, de todas formas conviene
  descargar un respaldo antes de actualizar (ver sección 3).
- **Nota sobre decisiones tomadas al implementar** (por si alguna no es la
  que Rocío tenía en mente — son fáciles de ajustar, avisando):
  - Gerente de Mantenimiento **no** ve por defecto los tableros de
    Operaciones ni Calendario/Objetivos (la consigna original dejaba esto
    ambiguo — "según necesidad" — y se optó por el criterio más
    conservador: no dar acceso de más a un rol nuevo que no lo tenía
    explícitamente pedido). Si hace falta que sí los vea, es un cambio
    chico.
  - Objetivos y evaluaciones (crear/editar período, cargar evaluación de
    supervisor) se dejaron restringidos a **Administrador General
    únicamente** — igual que antes lo tenía el Gerente — porque esta
    sección no se menciona en el pedido de roles nuevo, y no se quiso
    inventar quién más debería poder tocarla.

## Novedades de la versión anterior (v4)

- **Mi Tablero con las mismas opciones que los tableros normales**: ahora las
  tareas personales son tareas de verdad (misma tabla, mismo formulario) con
  descripción, **fuente**, foto, subtareas y todo lo demás — dejaron de ser un
  formulario aparte. Siguen siendo 100% privadas: ni siquiera Gerencia puede
  verlas.
- ~~**Campo "Fuente"** en todas las tareas (de dónde surge el pedido), visible
  y editable igual que la descripción.~~ *(eliminado en v5, ver arriba)*
- **Listas desplegables de personas rediseñadas**: ahora lo elegido se
  muestra como etiquetas de colores que se sacan con una X, y el panel de
  abajo es más compacto (con un puntito de color por persona), en vez de la
  lista de casilleros de antes.
- Las tarjetas de tarea **ya no tienen el cursor de "mano" al pasar por
  encima** (daba la sensación de que se podían arrastrar). Ahora el cursor es
  el de un botón normal, y quien puede reasignar arrastrando tiene un
  ícono chiquito (⠿) en la esquina de la tarjeta para eso, bien
  diferenciado de abrir la tarea.
- **Jerarquía visual del detalle de tarea**: el título es más grande y en
  negrita, y los títulos de cada sección (Descripción, Fuente, Subtareas,
  etc.) también son más grandes y en negrita que el contenido, para que se
  entienda mejor dónde empieza y termina cada parte.
- **Administración de usuarios ampliada**: Gerencia puede cambiarle la
  contraseña a cualquier usuario (no puede *verla*: se guarda de forma
  irreversible por seguridad, así que "ver la contraseña actual" no es
  técnicamente posible en ningún sistema serio — en su lugar se puede
  definir una nueva en cualquier momento) y **eliminar usuarios**, con
  confirmación antes de borrar. La opción de activar/desactivar ya existía.
- **Notificaciones entre Gerencia y Supervisores ahora son una
  conversación**: se pueden responder, como un chat corto debajo de cada
  aviso. Esas conversaciones se autoeliminan (con sus respuestas) al mes de
  creadas.
- **Notificaciones al Staff con 👍/👎**: en vez de responder por texto, el
  Staff confirma que vio el aviso con un pulgar arriba o abajo.
- **Nuevo: Módulo de Mantenimiento**, con su propio flujo de trabajo:
  1. Supervisor o Gerente carga una observación (descripción, área del lugar
     físico —Cocina/Cabina/Oficina/Pasillos/Salas/Baños/Cuarto de
     aseo/Depósito—, si es urgente/peligrosa/a la vista del cliente/si
     impide operar, prioridad y **una foto obligatoria**).
  2. Aparece para Gerencia como "🔴 No leída" hasta que Gerencia abre el
     detalle (recién ahí pasa a "🟢 Leída" — no antes).
  3. Gerencia completa materiales necesarios, fecha para realizarla, fecha
     máxima de resolución y observaciones, y asigna un integrante del Staff.
  4. Recién en ese momento la tarea aparece para esa persona del Staff (antes
     de asignarla, el Staff no la ve, ni a esa ni a ninguna otra observación
     sin asignar).
  5. El Staff la marca como finalizada y puede agregar su propia observación
     final.
  - El Supervisor ve las observaciones de las sucursales que tiene asignadas
    (mismo criterio que ya se usaba para tareas); solo Gerencia puede
    gestionarlas (materiales, fechas, asignación).

## Novedades de la versión anterior (v3)

- **Sucursales**: además de las Áreas, ahora existen Sucursales (Ruta 20, Alto
  Verde, 60 Cuadras, Alta Gracia, Salsipuedes, o las que cargue el gerente).
  Cada usuario tiene sus sucursales asignadas y el tablero se organiza primero
  por sucursal y adentro por área, así no se mezclan las tareas de una
  sucursal con las de otra.
- **Tareas recurrentes**: se puede repetir una tarea (diaria/semanal —
  eligiendo los días—/mensual/anual) hasta una fecha límite. Al completar una
  ocurrencia, la siguiente se crea sola, con los mismos asignados.
- **Notificaciones** dentro de la app, con campanita y contador de no
  leídas. Gerente y Supervisor pueden mandarlas (el supervisor solo a gente
  de sus áreas) y ver quién las leyó y quién no.
- **Alertas de prioridad** al entrar: si tenés tareas vencidas o urgentes por
  vencer, aparece un aviso arriba de todo apenas entrás.
- **Mi Tablero**: un espacio privado (Gerente/Supervisor) para organizar
  tareas propias del día a día, separado de las tareas que te asignaron;
  ahí también ves, juntas, todas tus tareas asignadas de todas las
  sucursales.
- Los **asignados de una tarea** ahora se eligen desde una lista desplegable
  (antes eran checkboxes sueltos), y se pueden agregar o sacar personas
  editando la tarea después de creada — no solo al crearla.
- El panel de detalle de tarea ahora se puede **editar por completo**
  (título, descripción, sucursal, área, fecha, prioridad, turno, asignados y
  repetición) con un botón "Editar", y ocupa la mitad de la pantalla para
  leer mejor.
- Se puede asignar una misma tarea a **varias personas**.
- **Subtareas** con checklist y **barra de progreso** con color (rojo/naranja/amarillo/verde), en todas las tareas tengan o no subtareas.
- **Fotos** por tarea (se comprimen automáticamente antes de guardarse), con
  un botón de subida más prolijo.
- **Comentarios** en cada tarea, ahora con fecha y hora.
- **Prioridad** (Baja/Media/Alta/Urgente) y **turno** (Mañana/Tarde/Noche).
- Vista de **Tablero** (columnas por persona) y vista de **Lista** (tabla), con filtros por prioridad, turno, persona, progreso y rango de fechas.
- **Diseño responsive**: usable desde el celular, no solo desde la compu.
- **Paleta de colores clara**, más liviana para leer.
- **Logo de la empresa configurable** desde Administración (reemplaza el
  "🎬 Cine Gestión" de arriba de todo — útil si en algún momento se ofrece
  esta app a otro negocio).
- Solo el **Gerente** puede tocar configuraciones generales, áreas,
  sucursales y usuarios (Supervisor y Staff no ven ni pueden usar esas
  rutas, esto ya estaba así y se revisó que siga cumpliéndose).
- **Seguridad**: bloqueo temporal de una cuenta después de 5 intentos de
  login fallidos (protege contra que alguien intente adivinar contraseñas),
  y un aviso en los logs del servidor si falta configurar `SESSION_SECRET`
  en producción. Ver la sección "Seguridad" más abajo para más
  recomendaciones.
- Permisos: Staff solo puede tocar el progreso, las subtareas y comentar en sus propias tareas; crear/editar/borrar tareas, asignar personas, subir fotos y mover tareas de sucursal/área queda para Supervisor/Gerente.
- Login: botón para mostrar/ocultar la contraseña, y opción de recordar el usuario.

## 1. Probarla en tu computadora

Necesitás tener [Node.js](https://nodejs.org) versión 22 o superior instalado.

```bash
npm install        # no instala nada extra, es solo para dejar todo listo
npm run seed        # crea la base de datos con áreas y usuarios de ejemplo
npm start            # levanta el servidor
```

Abrí `http://localhost:3000` en el navegador. Usuarios de arranque (cambiá
las contraseñas apenas entres, desde Administración > Usuarios):

| Usuario | Contraseña | Rol | Sucursal |
|---|---|---|---|
| `gerente` | `cambiar123` | Administrador General (ve todo) | Todas |
| `supervisor1` | `cambiar123` | Supervisor (área Operaciones) | Ruta 20 |
| `staff1` | `cambiar123` | Staff de Operaciones (área Operaciones) | Ruta 20 |
| `gte-mantenimiento1` | `cambiar123` | Gerente de Mantenimiento | Ruta 20 |
| `staff-mantenimiento1` | `cambiar123` | Staff de Mantenimiento | Ruta 20 |

Se crean 5 sucursales de arranque (Ruta 20, Alto Verde, 60 Cuadras, Alta
Gracia, Salsipuedes). Asigná el resto de los usuarios a la sucursal que
corresponda desde Administración.

## 2. Cómo está pensada la app

- **Sucursales**: Ruta 20, Alto Verde, 60 Cuadras, Alta Gracia, Salsipuedes
  (podés agregar, editar o borrar desde Administración). Cada usuario tiene
  una o más sucursales asignadas, y el tablero muestra primero las
  sucursales del usuario como pestañas — así las tareas de una sucursal
  nunca se mezclan con las de otra.
- **Áreas**: Mantenimiento, Operaciones, Administración (podés agregar,
  editar o borrar áreas desde Administración, con cualquier nombre). Dentro
  de cada sucursal, las tareas se organizan además por área, como pestañas
  anidadas.
- **Roles** (6 desde la v5):
  - *Administrador General*: ve y administra todo (usuarios, roles,
    contraseñas, áreas, sucursales, configuración general, respaldo,
    objetivos/evaluaciones) y además tiene todo el acceso de Operaciones y
    Mantenimiento sin restricciones.
  - *Gerente de Mantenimiento*: gestiona el módulo de Mantenimiento
    completo (revisa, completa y **asigna** observaciones a Staff de
    Mantenimiento) y tiene Mi Tablero. No ve los tableros de Operaciones.
  - *Gerente de Operaciones*: tableros de Operaciones sin restricción de
    área/sucursal, crea tareas, Calendario, Objetivos, Mi Tablero, y puede
    **cargar** (no gestionar ni asignar) anomalías de Mantenimiento.
  - *Supervisor*: ve y gestiona las tareas de las áreas y sucursales que
    tiene asignadas, puede crear tareas y asignarlas al staff de esas
    áreas, Mi Tablero, y puede cargar (no gestionar ni asignar) anomalías
    de Mantenimiento de sus sucursales.
  - *Staff de Operaciones*: ve solo sus propias tareas y puede marcarlas
    como en progreso o completadas (y tocar sus subtareas y comentar). Sin
    acceso al módulo de Mantenimiento.
  - *Staff de Mantenimiento*: navegación mínima (solo "Mantenimiento" y
    "Notificaciones"). Ve únicamente las observaciones que Gerente de
    Mantenimiento le asignó a él, las abre, las marca finalizadas y puede
    agregar una observación final.

  La tabla completa de permisos por funcionalidad está en el código
  (`src/roles.js`, con los mismos grupos espejados en `public/js/roles.js`
  para el menú), y las decisiones tomadas sobre las celdas ambiguas del
  pedido original están anotadas ahí mismo y resumidas en "Novedades de
  esta versión (v5)" arriba.
- **Tablero**: una columna por persona (igual que en Asana/ClickUp). Se
  arrastran las tarjetas entre columnas para reasignar, y el detalle de la
  tarea se puede editar por completo (título, fecha, prioridad, asignados,
  repetición, etc) con el botón "Editar".
- **Mi Tablero** (Gerente/Supervisor): un espacio privado para organizar
  tareas propias del día a día, y ver juntas todas las tareas que te
  asignaron en cualquier sucursal.
- **Tareas recurrentes**: al crear o editar una tarea, se puede marcar
  "Es una tarea recurrente" (diaria, semanal con días elegidos, mensual o
  anual) con una fecha de fin. La siguiente ocurrencia se crea sola cuando
  se completa la anterior.
- **Notificaciones**: Gerente y Supervisor pueden mandar avisos a otros
  usuarios y ver quién los leyó; todos los reciben con una campanita y
  contador de no leídos en la barra de arriba.
- **Alertas de prioridad**: al entrar a Tableros, si tenés tareas vencidas o
  urgentes por vencer, aparece un aviso arriba de todo.
- **Calendario**: lista todas las tareas con fecha, ordenadas.
- **Objetivos**: el gerente carga el período (ej. "Octubre 2026"), el % de
  percap objetivo y el actual, y sub-objetivos (tiempo por cajero, limpieza,
  estrellas de Google, etc). Supervisores y staff lo ven en modo lectura.
  También se cargan evaluaciones con puntaje por supervisor.
- **Respaldo**: desde Administración, un botón descarga un JSON con **todos**
  los datos. Conviene usarlo cada tanto (ver advertencia de la Opción A abajo).
- **Mantenimiento**: ver el flujo completo en "Novedades de esta versión"
  arriba. Administrador General y Gerente de Mantenimiento ven y gestionan
  todas las observaciones (incluida la asignación a Staff de
  Mantenimiento); Gerente de Operaciones y Supervisor pueden cargar
  observaciones nuevas de sus sucursales pero no gestionarlas ni
  asignarlas; Staff de Mantenimiento solo ve lo que le asignaron a él;
  Staff de Operaciones no tiene acceso a este módulo.

## 3. Seguridad

Algunas cosas que ya están resueltas, y otras que quedan en tus manos:

- **Ya incluido en el código**: las contraseñas nunca se guardan en texto
  plano (se guardan con hash + salt); las cookies de sesión son `HttpOnly`
  y firmadas (no se pueden leer ni falsificar desde el navegador); después
  de 5 intentos de login fallidos con el mismo usuario, esa cuenta queda
  bloqueada 15 minutos; el servidor avisa en sus logs si en producción falta
  configurar `SESSION_SECRET`.
- **Recomendaciones para vos**:
  - Configurá la variable de entorno `SESSION_SECRET` en Render (Environment
    → cualquier texto largo al azar) — si no la configurás, se usa una clave
    por defecto que cualquiera podría ver en este mismo código.
  - Cada persona con su propio usuario (ya es así), y contraseñas
    individuales, no compartidas.
  - Cambiá las contraseñas de arranque (`cambiar123`) apenas entres.
  - Descargá el respaldo (JSON) cada tanto, sobre todo si usás la Opción A
    (SQLite) más abajo.
  - No compartas el link de "Connection string" de Supabase con nadie: es
    la llave a toda la base de datos.

## 4. Desplegarla gratis en la nube (para usarla desde cualquier lado, con una URL)

Hay dos maneras, las dos 100% gratis. La diferencia es solo qué tan segura
es la persistencia de los datos con el paso del tiempo.

### Opción A — Más simple (Render + SQLite)

1. Subí esta carpeta a un repositorio de GitHub (gratis).
2. Entrá a [render.com](https://render.com), creá una cuenta gratis y elegí
   **New > Web Service**, conectá el repositorio.
3. Configuración: *Build Command* → `npm install`, *Start Command* →
   `npm start`. Plan: **Free**.
4. Render te da una URL pública (algo como
   `https://cine-gestion.onrender.com`) — esa es la que compartís.
5. Entrá una vez a esa URL y corré el seed manualmente (Render tiene una
   consola de "Shell" en el dashboard del servicio): `npm run seed`.

⚠️ **Importante**: en el plan gratuito de Render, el disco no es
permanente: si volvés a desplegar la app (subís un cambio) o el servicio
se reinicia después de mucha inactividad, **los datos pueden perderse**.
Para esta opción, usá seguido el botón de "Descargar respaldo" en
Administración, así nunca perdés el trabajo de más de un día.

### Opción B — Recomendada para uso real (Render + Supabase)

Acá los datos quedan guardados en una base de datos aparte que **sí es
permanente**, aunque el servidor se reinicie o vuelvas a desplegar.

1. Creá una cuenta gratis en [supabase.com](https://supabase.com) y un
   proyecto nuevo (elegí una contraseña para la base y guardala).
2. En el proyecto, andá a **Project Settings > Database > Connection
   string** y copiá la que dice "Connection pooling" (modo `URI`).
3. En Render (mismo paso 1-4 de la Opción A), agregá una variable de
   entorno: `DATABASE_URL` = esa cadena de conexión que copiaste.
4. Además, agregá `pg` como dependencia real antes de subir el proyecto,
   corriendo esto una vez en tu computadora:
   ```bash
   npm install pg --save
   ```
   (esto sí necesita internet en tu computadora, pero es gratis, es solo
   una librería).
5. Desplegá. Como ahora hay un `DATABASE_URL`, la app va a usar Postgres
   automáticamente en vez de SQLite — no hay que tocar nada más del código.
6. Entrá a la URL una vez y corré `npm run seed` desde la consola de Render
   (con `DATABASE_URL` configurada, el seed carga los datos ahí).

Con esta opción los datos quedan seguros para siempre, gratis, incluso si
Render reinicia el servicio.

## 5. Estructura del proyecto

```
src/
  server.js           - arranca todo
  db.js               - motor de base de datos (SQLite o Postgres, intercambiable)
  schema.js           - creación de tablas y migraciones automáticas
                         (incluye la migración de roles viejos a los 6 nuevos)
  roles.js            - grupos de permisos por rol (única fuente de verdad
                         para el backend; ver "Roles" en la sección 2)
  auth.js             - hash de contraseñas y tokens de sesión
  http-lite.js        - mini framework HTTP (reemplaza a Express)
  seed.js             - datos iniciales (áreas, sucursales, usuarios de
                         ejemplo con los 6 roles)
  routes/             - endpoints de la API:
    auth.js             login/logout/me (con bloqueo por intentos fallidos)
    areas.js            áreas
    sucursales.js       sucursales
    users.js            usuarios (roles, áreas y sucursales asignadas)
    tasks.js            tareas (subtareas, fotos, comentarios, recurrencia,
                         tareas personales de Mi Tablero)
    personal_tasks.js   tabla vieja de Mi Tablero (ya no se usa, se
                         migró sola a "tasks"; se deja el archivo por las dudas)
    notifications.js    notificaciones, respuestas en hilo, reacciones
                         👍/👎 del Staff y autoborrado al mes
    maintenance.js      módulo de Mantenimiento (observación → revisión →
                         asignación → finalización)
    settings.js         configuración general (logo)
    objectives.js       objetivos y evaluaciones
    backup.js           respaldo en JSON
public/
  *.html              - páginas (login, operaciones, mi tablero, calendario,
                         notificaciones, mantenimiento, objetivos, admin)
  js/api.js           - funciones para hablar con la API + helpers (fechas,
                         selector múltiple con etiquetas de colores, barra
                         superior/navegación)
  js/roles.js         - espejo de src/roles.js para el frontend (qué ve
                         cada rol en el menú y en cada pantalla)
  js/task-detail.js   - panel de detalle/edición de tarea (compartido)
  js/task-form.js     - panel de "nueva tarea" (mismo componente que
                         task-detail.js: panel lateral, no una ventana
                         aparte; compartido entre Operaciones y Mi Tablero)
  css/style.css       - estilos (paleta clara + responsive)
```

## 6. Ideas para seguir mejorando

- Notificaciones también por email o push (hoy son solo dentro de la app).
- Historial de cambios por tarea (auditoría).
- Gráfico de evolución del percap a lo largo de los períodos.
- Exportar el calendario a PDF o Excel.
- Autenticación de dos pasos (2FA) para Gerente/Supervisor.
