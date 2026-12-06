# Informe — Módulo Proyección

Diciembre 2026. Pedido: `docs/proyeccion/pedido.pdf`. Bocetos: `docs/proyeccion/bocetos.pdf`.

## 1. Resumen

- La sección **Proyección** dejó de decir "Próximamente": tiene Inicio y siete pantallas (Equipos, Trailers, Publicidades, Trailers por disco, Servidores, Lámparas y Limpieza).
- Hay un rol nuevo, **Proyeccionista**. Funciona como el Staff de Operaciones y además entra a Proyección.
- El Staff (y el Proyeccionista) ven sus tareas de Operaciones en **tarjetas de tres columnas**, con barra de subtareas y festejo al completar.
- Probado con pruebas reales: **194 de 194** sobre una base SQLite de prueba (API y navegador), y la API también contra **Postgres 16** (130 de 130). Detalle en la sección 6.
- **Sin commit.** Todo quedó en la rama `main`, sin confirmar.

Lo que **no** se pudo probar o quedó pendiente está en la sección 7. Lo más importante: los dos importadores de Excel se probaron con planillas armadas para la prueba, porque las planillas reales no llegaron con el pedido.

## 2. Permisos

Validados en el servidor en cada llamada (403 si no corresponde) y reflejados en la pantalla.

| Rol | Ve | Carga y edita datos | Autoriza qué se borra de los servidores | Cambia frecuencias, aviso de lámpara y salas |
|---|---|---|---|---|
| Directora de Operaciones | Todos los complejos | Sí | Sí | Sí |
| Administrador General | Todos los complejos | Sí | Sí | Sí |
| Gerente de Operaciones | Sus sucursales | Sí | Sí | Sí (en sus sucursales) |
| Supervisor | Sus sucursales | Sí | No (solo ve) | No |
| Proyeccionista | Sus sucursales | Sí | No (ve y confirma "Ya lo borré") | No |
| Staff de Operaciones | No ve Proyección | — | — | — |
| Gerente y Staff de Mantenimiento | No ven Proyección | — | — | — |

- "Gerente" se tomó como **Gerente de Operaciones** (el de Mantenimiento no entra).
- Directora y Admin eligen el complejo con el selector de la ronda 23, y en Inicio, Trailers y Publicidades pueden elegir "Todos los complejos".
- Cada carga, edición, borrado y autorización queda en la auditoría con quién y cuándo (acciones `proy_…`).

### Rol Proyeccionista

- Se suma a `src/roles.js`, a su espejo `public/js/roles.js` y a la base (la migración agrega el rol a la lista permitida de `users.role`, en SQLite y en Postgres, sin tocar los usuarios).
- Se puede elegir al crear o editar usuarios. El Gerente lo puede crear solo en sus sucursales.
- Igual que el Staff de Operaciones en: tareas asignadas, ranking de staff, rutinas, objetivos, notificaciones (reacciona con 👍/👎) y procedimientos del área Operaciones.
- **Devoluciones:** el pedido lo nombra, pero ese módulo se eliminó en la ronda 21 (no hay pantalla). No se hizo nada ahí.

## 3. Qué se hizo, por módulo

Las capturas están en `docs/proyeccion/capturas/` (`pc-…` computadora, `cel-…` celular a 360 px). El boceto de cada pantalla es la página indicada de `docs/proyeccion/bocetos.pdf`.

| Pantalla | Boceto | Computadora | Celular |
|---|---|---|---|
| Inicio | pág. 1 | `pc-inicio.png`, `pc-inicio-todos.png` | `cel-inicio.png` |
| Equipos | pág. 9 | `pc-equipos.png` | `cel-equipos.png` |
| Trailers | pág. 2 | `pc-trailers.png`, `pc-trailers-vacio.png` | `cel-trailers.png`, `cel-trailers-cargar.png` |
| Publicidades | pág. 3 | `pc-publicidades.png` | `cel-publicidades.png` |
| Trailers por disco | pág. 4 | `pc-discos.png` | `cel-discos.png` |
| Servidores | pág. 5 | `pc-servidores.png` | `cel-servidores.png` |
| Lámparas | pág. 6 y 8 | `pc-lamparas.png` | `cel-lamparas.png`, `cel-lamparas-control.png` |
| Limpieza | pág. 7 | `pc-limpieza.png` | `cel-limpieza.png` |
| Tareas del Staff | — | `pc-staff-tareas.png`, `pc-staff-festejo.png`, `pc-staff-festejo-final.png` | `cel-staff-tareas.png` |

### Complejos y salas

- Las salas son datos (tabla `proy_salas`), no están fijas en el código. Carga inicial: Ruta 20 y Alto Verde, 7 salas (grandes); 60 Cuadras, Alta Gracia y Salsipuedes, 2 salas (chicos).
- Gerencia y Dirección pueden agregar o desactivar salas desde Equipos → **Salas**.

### Equipos (punto 2)

- Una ficha por equipo, asignada a una sala. Al **mover** el equipo, sus horas de lámpara, limpiezas y cambios lo acompañan. Si la sala de destino está ocupada, se ofrece intercambiarlos.
- Lista de salas con punto de estado (verde, naranja, rojo; también con texto para lector de pantalla) y ficha con encabezado de marca, dos indicadores, cuatro tarjetas e historial.
- Lo que falta se ve como "— falta cargar" y al tocarlo abre la edición en ese dato.
- **Importar desde Excel** con vista previa: lee las 14 columnas de la planilla, separa el conversor del lente y, si la sala ya tiene equipo, actualiza sus datos sin duplicar.
- La vida útil de la lámpara se carga en la ficha y es la que usa Lámparas.

### Trailers y duraciones (punto 3)

- Un trailer es único por su nombre de DCP. Si otro complejo ya lo cargó, se sugiere y solo se suma al complejo.
- Al pegar el DCP se detecta tipo, formato de imagen, 2D o 3D, idioma o subtítulos, audio y resolución, y se muestra para confirmar.
- Buscador que busca mientras se escribe, desde el servidor, sin importar mayúsculas, tildes ni guiones. Filtros rápidos y "Cargar más" (de a 50).
- Aviso "no está en Alto Verde. Lo tiene Ruta 20", con botón para verlo en ese complejo si la persona tiene acceso a él.
- Carga masiva pegando una lista o desde Excel, con vista previa.
- Panel fijo "Cargar trailer" en computadora; botón flotante y formulario a pantalla completa en el celular.

### Publicidades (punto 4)

- Estados calculados: Vigente, Por vencer (7 días o menos), Vencida y Programada. Orden por urgencia.
- Cuatro contadores que también filtran, buscador, filtro por anunciante, barra de vigencia y panel con detalle e historial.
- Cada complejo carga las suyas; Dirección puede cargar para uno, varios o todos, eligiendo las salas.
- "Retirada de la playlist", por complejo, con fecha y quién: deja de avisar.

### Trailers por disco (punto 5)

- Se registra el disco con sus trailers (pegando los DCP). Por cada uno: se descargó (sí / no / pendiente), dónde, o el motivo.
- "Guardar y sumar al catálogo" suma los descargados al catálogo del complejo, sin cargarlos dos veces. Desde la ficha del trailer se ve en qué disco llegó.

### Contenido de servidores (punto 6)

- TMS y un servidor por sala, con capacidad, espacio libre y lista de contenidos.
- Flujo de borrado completo: cargar → autorizar (solo Directora, Admin o Gerente) → "Ya lo borré" → historial, con el espacio libre actualizado.
- Pestañas TMS / grupos de salas / Todas. En cines chicos las tarjetas se ven más anchas.

### Horas de lámparas (punto 7)

- Carga del control en una sola pantalla, una fila por sala, con el último valor de referencia y el estado calculado al escribir.
- Horas restantes = vida útil − horas usadas. Si se pasó: "Pasada 307 h".
- Un control por fecha y equipo (cargar de nuevo el mismo día reemplaza). No acepta horas menores al control anterior, salvo después de un cambio de lámpara.
- "Registrar cambio de lámpara": el contador arranca de nuevo y queda en el historial.
- El aviso de "cambiar pronto" (100 h) lo cambia Gerencia o Dirección, por complejo.
- Gráfico de línea con la evolución, la vida útil marcada, el valor al pasar el mouse y vista de tabla.
- Importar el historial desde Excel, con vista previa.

### Limpieza de proyectores y filtros (punto 8)

- Por equipo, con frecuencias propias: filtros 1 vez al mes; proyector cada 3 meses (grandes) o cada 6 (chicos). Configurables por complejo.
- Registro con qué se limpió, fecha, quién, foto opcional (comprimida; no viaja en los listados) y observaciones. La próxima fecha se calcula sola.
- Estados Al día, Esta semana y Vencida (con los días de atraso). Historial por equipo.

### Inicio y avisos (punto 9)

- Franja de avisos de color que llevan a su pantalla, y una tarjeta por módulo con su resumen.
- Para Dirección y Admin, vista "Todos los complejos": una fila por complejo.
- Notificaciones, una sola vez por evento y solo a la gente de ese complejo:

| Evento | A quién |
|---|---|
| Publicidad vencida | Proyeccionistas, supervisores y gerente del complejo |
| Lámpara por cambiar o excedida | Proyeccionistas y gerente |
| Limpieza vencida | Proyeccionistas y gerente |
| Contenido autorizado para borrar | Proyeccionistas del complejo |

Los avisos se revisan al abrir el Inicio de Proyección, al cargar un control de lámparas, al arrancar el servidor y cada 6 horas mientras esté despierto.

### Operaciones: tareas del Staff (punto 10)

- Son las mismas tareas de siempre; solo cambia cómo se ven. Para Staff de Operaciones y Proyeccionista, la lista se reemplazó por tres columnas: Pendiente, En progreso y Completada. En el celular, una columna por pantalla con pestañas.
- La tarjeta muestra título, fecha límite (en rojo si venció), prioridad, quién la asignó, comentarios sin leer y la barra de subtareas ("3/5").
- Se mueve arrastrando o con los botones "Empezar" y "Marcar como completada". Sigue sin poder crear ni borrar.
- Festejo al completar (sticker y confeti, con SVG y CSS propios), que se cierra tocándolo o solo. Festejo especial al completar la última pendiente. Con "reducir movimiento", solo el sticker.
- Los permisos del servidor no cambiaron.

## 4. Decisiones y diferencias con el pedido

1. **Tablas con prefijo `proy_`** (el pedido sugería nombres sin prefijo), para que no choquen con nada, igual que `conc_`.
2. **Frecuencias de limpieza:** el boceto dice "proyector cada 30 días · filtros cada 15"; el texto y el checklist dicen 1 mes y 3 o 6 meses. Se siguió el texto.
3. **Espacio de servidores en rojo con menos del 20% libre** (el pedido dice "por ejemplo 15%", pero en el boceto 84% usado ya está en rojo).
4. **Al completar todas las subtareas, la tarea se completa sola** (así ya lo hacía el servidor, y el pedido dice que sus permisos no cambian). No se pregunta "¿marcar como completada?" en ese caso; sí se pregunta cuando se quiere completar una tarea con subtareas sin tildar.
5. **Columna Completada:** muestra las de los últimos 7 días. Las anteriores siguen en el archivo de tareas finalizadas, debajo.
6. **Título sugerido en cargas masivas:** del DCP no se puede saber el nombre real de la película, así que queda la sigla más el tipo ("NOCHEESTR – Trailer 2") para corregir después.
7. **Subtitulado o doblado:** se deduce del idioma del DCP (audio en español = doblado; otro idioma con subtítulos = subtitulado) y se puede cambiar a mano.
8. **Un complejo no puede editar ni borrar una publicidad que también se exhibe en complejos ajenos** (solo Dirección). Sí puede marcarla retirada en el suyo.
9. **Borrar limpiezas** solo Gerencia y Dirección. Los controles de lámparas no se borran: se corrigen cargando de nuevo el mismo día.
10. **Rutina o tarea automática de limpieza** (opcional en el pedido): no se hizo.

## 5. Archivos

**Nuevos**

- `src/schema_proyeccion.js` — rol Proyeccionista en la base, tablas `proy_*` y salas iniciales.
- `src/routes/proyeccion.js`, `src/proyeccion/core.js`, `equipos.js`, `contenido.js`, `avisos.js` — la API.
- `public/js/proyeccion-util.js` — lectura del DCP, estados y fechas (compartido entre servidor y navegador).
- `public/js/proyeccion.js`, `proyeccion-equipos.js`, `proyeccion-contenido.js`, `public/css/proyeccion.css` — las pantallas.
- `public/js/board-staff.js`, `public/css/board-staff.css` — tareas del Staff y festejo.
- `tests/proyeccion/` — pruebas. `docs/proyeccion/` — pedido, bocetos y capturas.
- `INFORME_PROYECCION.md`, `CHECKLIST_PRUEBAS_PROYECCION.md`.

**Modificados**

- `src/roles.js`, `public/js/roles.js` — rol y listas de permisos de Proyección.
- `src/schema.js`, `src/server.js` — se suman la migración, las rutas y el trabajo de avisos.
- `src/routes/tasks.js`, `rutinas.js`, `ranking.js`, `personal_objectives.js`, `reports.js`, `maintenance.js`, `notifications.js` — donde decía "Staff de Operaciones" ahora vale también para el Proyeccionista; categoría de aviso "Proyección".
- `src/user-history.js` — las tablas nuevas cuentan como historial de un usuario (no se lo puede borrar si cargó datos de Proyección).
- `public/proyeccion.html`, `public/js/api.js` (menú con subsecciones), `public/board.html`, `public/admin.html`, `public/objetivos.html`, `public/rutinas.html`, `public/js/task-detail.js`, `public/notificaciones.html`.

## 6. Pruebas realizadas

Todas sobre bases de prueba nuevas. La base real `data/cine.db` no se tocó (mismo md5 antes y después).

| Conjunto | Resultado |
|---|---|
| API de Proyección (SQLite) | 131 de 131 |
| Segundo arranque del servidor sobre la base con datos | pasa, sin errores |
| Navegador (Chrome, 1366 px y celular a 360 px) | 62 de 62, sin errores de consola |
| API de Proyección contra **Postgres 16** (contenedor de prueba) | 130 de 130 |
| Migración en Postgres sobre una base "anterior" con usuarios | 4 de 4 |
| Migración en SQLite sobre una base anterior con datos | usuarios idénticos, sin claves rotas |

Qué cubren (resumen): permisos por rol y por complejo en cada ruta; alta de Proyeccionista (tareas, ranking); importación de la planilla y mudanza de equipo; detección del DCP, catálogo sin duplicados, aviso "no está en…"; estados, orden y notificación única de publicidades; disco con 6 trailers y 4 sumados al catálogo; autorizar y "Ya lo borré" con el espacio actualizado; horas restantes, "Pasada X h" y cambio de lámpara; próximas fechas de limpieza (1 mes; 3 meses en Ruta 20 y 6 en Alta Gracia); 360 px sin scroll horizontal; tareas del Staff, subtareas y festejos.

Para repetirlas: `tests/proyeccion/README.md`.

**Regresión** (suites que ya existían, parte de API): Correcciones 53 pasan, Concesiones 231 pasan, Mantenimiento y Matafuegos 86 pasan; ninguna falla. Sus partes de navegador usan Python con Playwright, que no está instalado en esta computadora: **no se corrieron**.

## 7. Limitaciones y pendientes

- **Planillas reales:** el pedido dice "te paso la planilla completa", pero no llegó. Los importadores de **proyectores** y de **horas de lámparas** se probaron con planillas armadas con las columnas del pedido. Conviene probarlos con las reales en una base de prueba antes de usarlos; si los encabezados difieren, hay que ajustar la lectura.
- **Postgres:** se probó la API y la migración en Postgres 16 local, no en la base de producción. Las pantallas no se probaron contra Postgres (usan la misma API).
- **Celular real:** el celular se probó emulado en Chrome (360 y 390 px), no en un teléfono.
- **Bocetos al lado de las capturas:** quedan referenciados por número de página del PDF; no se pudieron convertir las páginas a imágenes en esta computadora.
- **Respaldo de Administración:** las tablas `proy_*` **no** están en la copia (`src/routes/backup.js`). No se pidió; conviene sumarlas, como se hizo con Concesiones.
- **Excel de salida:** el módulo no exporta nada a Excel (no se pidió ninguna exportación puntual).
- **Rutina automática de limpieza:** no implementada (era opcional).
- **Devoluciones:** el módulo ya no existe, así que no hay nada que mostrar ahí para el Proyeccionista.
- **Asignación de tareas:** sigue la regla de siempre: una persona aparece para asignarle una tarea solo si tiene tildada esa área y esa sucursal en su usuario. Vale también para los Proyeccionistas.
