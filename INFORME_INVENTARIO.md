# Informe — Módulo Inventario, y Anomalías y Pósters en Proyección

Diciembre 2026. Pedido: "Prompt – Módulo Inventario (+ Anomalías y Pósters)" y sus bocetos.

## 1. Resumen

- **Inventario** es una sección nueva del menú con cinco pantallas: Planillas (inicio), Stock general, Desperdicios, Vencimientos y Notas del equipo.
- **Proyección** suma dos áreas: Anomalías (por sala) y Pósters y banners.
- **Rol nuevo:** "Staff de operaciones e inventario" (`staff_inventario`). Hace todo lo que hace un Staff de Operaciones y además entra a Inventario.
- **Reportes:** pestaña Inventario con cinco reportes y dos reportes más en Proyección. Todos con Excel y PDF.
- No se rehízo nada de lo que ya había. Las migraciones solo agregan.
- Probado: **175 de 175** en SQLite (118 de API y 57 en el navegador) y **117 de 117** de la API contra un Postgres 16 descartable. Proyección sigue en **274 de 274**. **Sin commit.**

## 2. Quién entra

| Rol | Inventario | Anomalías y Pósters (Proyección) |
|---|---|---|
| Admin General, Directora de Operaciones | Todos los complejos | Todos los complejos |
| Gerente de Operaciones, Supervisor | Sus complejos | Sus complejos |
| Staff de operaciones e inventario | Sus complejos | No entra |
| Proyeccionista | No entra | Sus complejos |
| Staff de Operaciones, Staff y Gerente de Mantenimiento | No entra | No entra |

- Quien no entra no ve el menú, es redirigido si escribe la dirección y recibe **403** en todas las rutas `/api/inventario/*`.
- El servidor decide en cada ruta (`INV_ROLES` en `src/roles.js`). `public/js/roles.js` es el espejo.
- Agregar o desactivar planillas, y borrar notas o desperdicios ajenos: Supervisor para arriba (`INV_MANAGE_ROLES`).
- Borrar una anomalía: Directora, Admin y Gerentes (`PROY_BORRA_ROLES`).
- El rol nuevo aparece en Administración, en los selectores de usuarios, en Objetivos, Ranking y Notificaciones, igual que Staff de Operaciones.

## 3. Qué se hizo

### 3.1 Planillas

- Cada complejo arranca con las planillas pedidas: Alto Verde (Proyección, Gaveta 1 a 4, Cocina, Candy), Ruta 20 (Candy arriba, Candy abajo, Gaveta 1 a 4, Depósito) y Salsipuedes, 60 Cuadras y Alta Gracia (Depósito, Gaveta 1 a 4, Candy).
- Máximo 4 gavetas. Se pueden desactivar y volver a agregar ("+ Agregar gaveta"), y sumar sectores con nombre propio.
- **Candy (diaria):** se carga y se toca "Guardar conteo de hoy". Queda como foto del día con quién y a qué hora. Al día siguiente arranca en 0 y cada fila muestra "Ayer: X". Con el selector de fecha se consultan días anteriores, solo lectura. El conteo de hoy se puede corregir y queda quién corrigió.
- **Gavetas y sectores (persistentes):** se ven en modo lectura y se cambian con "Editar". Cada cambio guarda antes, después, diferencia, motivo opcional, quién y cuándo. Hay historial y "Deshacer mi último cambio".
- **+ Agregar producto** en todas las pantallas: nombre, categoría, unidad y "agregar también a" con "Seleccionar todas". Si el nombre ya existe (sin mirar mayúsculas ni tildes) ofrece usar el existente.

### 3.2 Importar desde Excel

- Asistente de 4 pasos: subir, elegir columnas (las detecta solas), vista previa (verde = nuevo, azul = actualiza, rojo = error) y confirmar.
- "Reemplazar cantidades" o "Sumar a las actuales". Todo en una sola transacción. Queda en el historial como "Importación".
- El archivo no se guarda en ningún lado.
- El mismo asistente importa Pósters.

### 3.3 Stock general

- Suma todas las planillas del complejo, con una columna por planilla, total y barra de reparto. De Candy toma el último conteo guardado.
- Búsqueda, filtro por categoría, orden por total y filtro "Stock bajo".
- Admin y Directora tienen "Todos los complejos": una columna por complejo.
- La franja "Desperdicio de hoy" es informativa: **no se resta** del stock.

### 3.4 Desperdicios

- Carga rápida por día: producto, cantidad, unidad, motivo con un toque (Se quemó, Se cayó, Vencido, Mal estado, Otro) y la marca "ya está en la planilla física".
- Filtros por fecha, categoría, quién cargó y si falta pasar a la planilla. Totales por motivo.

### 3.5 Vencimientos

- Lotes por producto con fecha y cantidad. Estados: Atención (16 a 30 días), Crítico (15 o menos) y Vencido, con "Pasar a desperdicio".
- La fecha de hoy es la de Argentina.
- El menú muestra un globito con los críticos y vencidos.
- Notificación diaria (una por día y por complejo) a los roles con acceso de ese complejo.

### 3.6 Notas del equipo

- Carpetas (crear y renombrar) y notas con título, texto, autor, fecha, color y fijada. Búsqueda.
- Edita y borra el autor, o Supervisor para arriba.
- Foto adjunta opcional: se achica en el navegador y se guarda en la base. No viaja en el listado; se pide aparte.

### 3.7 Proyección: Anomalías

- Registro por sala: fecha, hora, qué pasó, cómo se solucionó y quién anotó.
- Las **persistentes** van a un panel aparte "para el técnico". Se cierran con "Resuelta por el técnico", comentario y fecha. Una repetición se puede enlazar a la original y el panel muestra "ocurrió N veces".
- "Lista para el técnico" junta las abiertas del complejo.

### 3.8 Proyección: Pósters y banners

- Pestañas Próximos, En cartel y Pasados; filtro Póster o Banner; búsqueda.
- Tarjetas con degradé (sin imágenes reales). Importación desde Excel.
- Directora y Admin ven todos los complejos.

### 3.9 Reportes

- Pestaña **Inventario** (solo roles con acceso): Planillas, Stock general, Desperdicios, Vencimientos y Notas.
- **Proyección** pasa de 7 a 9 reportes: se suman Anomalías y Pósters y banners.
- Filtros: complejo, desde, hasta, buscar y categoría. Vista en pantalla, "Exportar a Excel" y "Exportar a PDF".

## 4. Diferencias con el pedido y con los bocetos

| Tema | Qué se hizo | Por qué |
|---|---|---|
| SheetJS por CDN | No se usó. El `.xlsx` se lee en el servidor, en memoria, con el lector que ya tenía la app; el `.csv` se lee en el navegador | La política de seguridad de la app bloquea scripts de otros sitios. Abrirla para un CDN bajaba la seguridad de toda la app |
| Exportar a PDF | Es la impresión del navegador ("Guardar como PDF") con una hoja de impresión propia | La app no tenía generador de PDF y no se agregan dependencias |
| Modo oscuro | No se hizo | La app no tiene modo oscuro |
| Respuestas en las notas | No se hicieron | Están en el boceto pero el texto del pedido no las pide |
| "Stock bajo" | Usa un mínimo opcional por producto | Sin un mínimo cargado no hay con qué comparar, y no se inventan valores |
| Sección de un póster | Se calcula con la fecha de estreno (hasta 28 días = En cartel) o se fija a mano | El pedido no dice cuándo pasa de una pestaña a otra |
| Motivo del desperdicio | Además de los motivos, guarda la clasificación "Insumo" o "Insumo y contenido" | Es como está en la planilla física del boceto |

Mejoras sobre el boceto, como pedía el punto de diseño:

- Carga de Candy pensada para el celular: botones − y + de 44 px, teclado numérico, barra "X de Y cargados" y botón de guardar fijo abajo.
- Borrador que se guarda solo en el dispositivo: si se cierra la pantalla, el conteo a medio cargar sigue ahí.
- Teclado: Enter y flecha abajo pasan al producto siguiente; flecha arriba vuelve.
- Tilde animada al guardar, pista "Ayer: X" en cada fila y minigráfico de los últimos conteos en el stock.
- En el celular las tablas pasan a tarjetas y el encabezado lleva el degradé de la app.

## 5. Archivos

**Nuevos**

- Servidor: `src/schema_inventario.js`, `src/routes/inventario.js`, `src/inventario/base.js`, `planillas.js`, `otros.js`, `reportes.js`, `src/proyeccion/anomalias.js`.
- Pantallas: `public/inventario.html`, `public/css/inventario.css`, `public/js/inventario.js`, `inventario-otros.js`, `importador.js`, `proyeccion-extra.js`.
- Pruebas: `tests/inventario/` (`run-all.sh`, `setup-db.js`, `v_api.js`, `v_browser.js`, `cdp.js`, `client.js`, `guard.js`, `README.md`).
- Documentos: este informe y `CHECKLIST_PRUEBAS_INVENTARIO.md`.

**Modificados**

- Roles y permisos: `src/roles.js`, `public/js/roles.js`, `src/routes/notifications.js`, `personal_objectives.js`, `ranking.js`, `public/admin.html`, `objetivos.html`, `notificaciones.html`.
- Base: `src/schema.js`, `src/schema_proyeccion.js` (rol nuevo, `proy_anomalias`, `proy_posters`), `src/user-history.js`.
- Proyección: `src/routes/proyeccion.js`, `src/proyeccion/reportes.js`, `public/proyeccion.html`, `public/js/proyeccion.js`.
- Reportes y menú: `src/routes/reports.js`, `public/reportes.html`, `public/js/api.js`, `public/css/style.css` (hoja de impresión), `src/server.js`.
- Pruebas de Proyección: `tests/proyeccion/v_r2.js` y `v_r2_browser.js` (contaban 7 reportes; ahora son 9).
- `.gitignore`: `docs/referencias/`, `docs/proyeccion/` y `*.png.ref`. `README.md`.

**Tablas nuevas** (todas con `CREATE TABLE IF NOT EXISTS`): `inv_planillas`, `inv_productos`, `inv_planilla_items`, `inv_conteos`, `inv_conteo_items`, `inv_cambios`, `inv_lotes`, `inv_desperdicios`, `inv_carpetas`, `inv_notas`, `inv_avisos`, `proy_anomalias`, `proy_posters`. Las planillas y carpetas iniciales se siembran una sola vez por complejo, marcadas en `schema_migrations`.

## 6. Pruebas realizadas

Todas sobre bases de prueba nuevas. La base real (`data/cine.db`) no se tocó: tiene la misma huella antes y después.

| Prueba | Resultado |
|---|---|
| Inventario, API en SQLite (`v_api.js`) | 117 de 117 |
| Segundo arranque del servidor sobre la base con datos | Sin errores |
| Inventario, navegador (`v_browser.js`, Chrome sin ventana) | 57 de 57 |
| Inventario, API contra Postgres 16 descartable | 117 de 117 |
| Postgres: segundo arranque | Sin errores; mismas planillas (33), carpetas y marcas de migración; el control de roles incluye `staff_inventario` |
| Proyección completa (`tests/proyeccion`) | 274 de 274 |
| Regresión Correcciones, parte de API | 53 pasan, 0 fallan |
| Regresión Concesiones, parte de API | 231 pasan, 0 fallan |
| Regresión Mantenimiento y Matafuegos, parte de API | 86 pasan, 0 fallan |

Qué cubren las de Inventario:

- **API:** rol nuevo y 403 para los que no entran; planillas por complejo y tope de 4 gavetas; agregar producto y duplicados; Candy (vuelve a 0, "Ayer", consulta por fecha, corrección); gavetas (editar, historial, deshacer); importación (vista previa, sumar, reemplazar, errores, otro complejo); stock (suma, desperdicio no restado, todos los complejos); desperdicios; vencimientos a 30 y 15 días, globito y notificación diaria; notas y adjuntos; anomalías y persistentes; pósters e importación; los 7 reportes nuevos con sus permisos y exportación; auditoría.
- **Navegador:** acceso por rol y menú; inicio; carga de Candy con teclado, borrador y guardado; edición de gaveta y deshacer; agregar producto; importar un Excel real armado por la prueba, con vista previa; stock, desperdicios, vencimientos y notas; anomalías y pósters; reportes con Excel y **PDF generado de verdad**; sin errores de JavaScript en la consola.
- **Tamaños:** computadora a 1440 px, y las 9 pantallas a 360, 390 y 768 px sin scroll horizontal.

## 7. Limitaciones y pendientes

- **No probado:** las partes de navegador de Correcciones, Concesiones y Mantenimiento usan Python con Playwright, que no está instalado en esta máquina. Sus partes de API sí corrieron.
- **No probado en Postgres:** las pantallas. Contra Postgres corrió la API completa y el doble arranque, no el navegador.
- **No probado en un teléfono real ni en producción (Render).** El celular se probó en Chrome con tamaño y modo táctil emulados.
- **Importadores:** se probaron con planillas armadas por la prueba. No recibí las planillas reales del otro sistema, así que la detección de columnas puede necesitar ajuste con un archivo real.
- **Copia de seguridad:** las tablas `inv_` y `proy_` no están en la copia de Administración (`src/routes/backup.js`). No se tocó porque no estaba pedido; conviene sumarlas.
- **Notificación diaria de vencimientos:** como el resto de los avisos, solo sale mientras el servidor está despierto (plan gratuito de Render). También se genera cuando alguien entra a Inventario.
- **Fotos de referencia:** no se copió ningún boceto ni captura al repositorio. Las capturas de las pruebas quedan en `tests/inventario/salida/`, que está ignorada.
