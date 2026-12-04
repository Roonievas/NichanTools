# Informe — Ajustes de Mantenimiento, Procedimientos y Matafuegos (diciembre 2026)

Ajustes posteriores a la Ronda 22 y a la Ronda 23 del equipo (Ranking, Objetivos y Proyección, `INFORME_RONDA_23.md`). Este documento **no** es la Ronda 23. Reúne dos pedidos:

- **Pedido A** — Mantenimiento, Procedimientos y manuales, vencimiento de matafuegos por fabricación.
- **Pedido B** — Tipos de matafuego ofrecidos y vida útil según IRAM 3517-2.

> **Actualización:** los períodos de vigencia del pedido B fueron corregidos después. Los valores vigentes están en la **sección 8 (Corrección de vigencias)**. Las secciones 2 a 6 describen la entrega original y se conservan como registro.

En el código, los comentarios de estos cambios dicen "Ronda 23, punto 1.x / 2 / 3.x" (pedido A). La migración del pedido B se llama `ronda24_mf_tipo_opciones`. Ambos nombres se refieren a este documento.

**Estado:** pedidos A y B commiteados en `42d1cee`, `1cc6ca0` y `87efe64`, ya en `main`. La corrección de vigencias (sección 8) está en la rama `vigencias-matafuegos`, sin commitear.

---

## 1. Pedido A — requerimientos

### 1.1 Mantenimiento: carga sin foto
- El **Gerente de Mantenimiento** y el **Administrador General** pueden crear una observación sin foto.
- Para el resto de los roles la foto sigue siendo obligatoria.

### 1.2 Mantenimiento: corrección de datos
- Esos mismos dos roles pueden editar los datos de una observación ya cargada: sucursal, área, descripción, urgente, peligroso, a la vista del cliente, impide operar y prioridad.
- Validado en frontend y backend.
- Cada corrección queda en un historial: quién, cuándo y valor anterior → nuevo.

### 1.3 Mantenimiento: estado inicial
- Las observaciones que carga el Gerente de Mantenimiento nacen **LEÍDAS**.
- Las que carga cualquier otro rol siguen naciendo "No leída".

### 1.4 Mantenimiento: sucursal de trabajo
- Al crear una observación se usa la sucursal ya elegida en la pantalla, sin volver a pedirla.
- La elección se mantiene entre recargas.
- El selector de sucursal del formulario solo aparece si no hay ninguna elegida.

### 2. Procedimientos y manuales
- El módulo "PROCEDIMIENTOS" pasa a llamarse **"PROCEDIMIENTOS Y MANUALES"**: menú, título de la página y encabezados.

### 3. Matafuegos: vencimiento por fabricación
- Vencimiento calculado desde la **fecha de fabricación**, según el tipo de matafuego.
- **Aviso automático un mes antes**, sin duplicados.
- **Sin fecha de fabricación no se estima nada.**
- Valores iniciales del pedido A: ABC 20 años, ABCK 20 años, BC 30 años. Los reemplazó el pedido B.

## 2. Pedido B — requerimientos

- Tipos ofrecidos al cargar: **ABC, BC, A-B-C-K, AK, C3**, en ese orden.
- Vida útil desde fabricación, según la tabla IRAM 3517-2 que aportó el usuario:

| Tipo | Vida útil |
|---|---|
| ABC | 20 años |
| BC | 20 años (antes 30) |
| A-B-C-K | 20 años |
| AK | 20 años |
| C3 (CO2) | 30 años |

- Los intervalos de prueba hidráulica de esa misma tabla **no** se pidieron y no se modificaron.

---

## 3. Implementación

### Mantenimiento (pedido A, 1.1 a 1.4)

**Roles** (`src/roles.js`, espejo en `public/js/roles.js`):
- `MAINT_PHOTO_OPTIONAL_ROLES = ['admin_general', 'gerente_mantenimiento']`
- `MAINT_EDIT_DATA_ROLES = ['admin_general', 'gerente_mantenimiento']`

**Backend** (`src/routes/maintenance.js`):
- **`POST /api/maintenance`:**
  - La foto es opcional solo para `MAINT_PHOTO_OPTIONAL_ROLES`. Si se mandan fotos, se validan igual.
  - Sin foto se guarda `''`, porque la columna `photo_data_url` es NOT NULL.
  - Se agregó la verificación de que la sucursal exista.
  - Si quien carga está en `MAINT_READ_STATE_ROLES` (Gerente de Mantenimiento), la observación se marca `is_read = 1`, con `read_at` y `read_by`.
- **`PATCH /api/maintenance/:id/datos` (nuevo):**
  - Solo `MAINT_EDIT_DATA_ROLES`.
  - Valida sucursal existente, área dentro de `MAINT_AREAS`, descripción no vacía y prioridad válida.
  - Actualiza la misma fila; no recrea la observación. Fotos, estado, asignación, historial y evaluaciones quedan vinculados.
  - Registra los cambios en `maintenance_report_edits`, en la misma transacción.
  - Si no hubo cambios responde `unchanged: true`, sin registrar nada.
- **Detalle:** `loadReportDetail` devuelve `edit_history`.

**Frontend** (`public/mantenimiento.html`, `public/js/api.js`):
- **Formulario de nueva observación:**
  - Con sucursal elegida, la muestra fija y oculta el selector.
  - La etiqueta de fotos cambia a "Fotos (opcional)" para los roles habilitados.
- **Detalle:**
  - Botón "Editar datos", que abre un diálogo con validación.
  - Sección "Correcciones de datos" con el historial.
- **API:** `Api.updateMaintenanceData(id, data)`.
- **Sucursal recordada:** la sucursal elegida ya se guardaba por usuario en `localStorage` (`cg_maint_sucursal_<id>`). Este pedido la usa como contexto de la carga.

### Procedimientos y manuales (pedido A, 2)
- `public/js/api.js`: etiqueta del menú.
- `public/procedimientos.html`: `<title>`, `<h1>` y subtítulo por área.

### Vencimiento por fabricación (pedido A, 3, con los valores del pedido B)

**Regla** (`src/controles_rules.js`):
- `FABRICATION_LIFE_YEARS = { ABC: 20, BC: 20, ABCK: 20, AK: 20, C3: 30 }`.
- Funciones `fabricationLifeYears(tipo)` y `fabricationExpiry(fechaFabricacion, tipo)`.
- El tipo se compara ignorando guiones y espacios. Así, los registros históricos "B-C", "ABC-K" o "A-K" también se reconocen.
- Si falta la fecha o el tipo no está en la tabla (p. ej. "6A-40B-C"), devuelve `null`: no se estima.

**Listado** (`src/routes/controles.js`):
- Cada matafuego trae `venc_fabricacion` y `estado_fabricacion`.
- Nuevo filtro `estado_fabricacion`.
- Es un valor calculado, no se guarda en la base.

**Avisos** (`src/controles_alerts.js`):
- Tercer tipo de vencimiento, `fabricacion`, con el mismo criterio que carga y prueba hidráulica:
  - estado "POR VENCER", es decir, vence dentro de los próximos 30 días;
  - agrupado por sucursal y mes;
  - destinatarios según los permisos de Controles.
- **Sin duplicados:** índice UNIQUE `(extinguisher_id, kind, venc)` en `ctl_expiry_alerts`.
- Si cambia la fecha de vencimiento (p. ej. un BC que pasó de 30 a 20 años), es otro vencimiento y se avisa una vez.

**Pantalla** (`public/controles.html`):
- La columna Fabricación muestra estado y vencimiento.
- Filtro "Vida útil (fabricación)".
- El vencimiento se incluye en la ficha y en la exportación.

### Tipos ofrecidos (pedido B)
- `src/schema_ronda22.js`, migración de datos única `limitExtinguisherTypes` (marca `ronda24_mf_tipo_opciones`):
  - activa ABC, BC, A-B-C-K, AK y C3 en ese orden, y los crea si no existían;
  - **desactiva, sin borrar,** los demás valores del catálogo `mf_tipo`.
- Los matafuegos con tipos desactivados los conservan y se pueden seguir editando.
- Los cambios posteriores se hacen desde "Listas y configuración"; un reinicio no los pisa, porque la migración ya quedó marcada.

---

## 4. Cambios de base de datos

Todos aditivos. Viven en `src/schema_ronda22.js`.

| Migración | Tipo | Qué hace |
|---|---|---|
| `migrateMaintenanceReportEdits` | Estructura, idempotente | Crea la tabla `maintenance_report_edits` (`id`, `maintenance_report_id`, `changed_by`, `changes` JSON, `created_at`) y su índice. |
| `limitExtinguisherTypes` (`ronda24_mf_tipo_opciones`) | Datos, una sola vez | Activa y desactiva valores del catálogo `mf_tipo`. No borra filas. |

No se agregaron columnas: `fecha_fabricacion` y `ctl_expiry_alerts` ya existían desde la Ronda 22.

**Todas las migraciones del proyecto** (orden de `src/schema.js`):
- **Esquema base:** `src/schema.js`.
- **`src/schema_ronda21.js`:**
  - Datos (una sola vez): `ronda21_split_user_names`, `ronda21_notification_category`, `ronda21_ensure_ops_areas`.
  - Estructura: tablas de Controles y de Procedimientos, historial de estados de Mantenimiento, columnas de nombre de usuario, siembra de catálogos.
- **`src/schema_ronda22.js`:**
  - `auth_sessions`, `tasks.request_token`, `ctl_extinguishers.fecha_fabricacion`.
  - Índice único de controles manuales.
  - `ctl_expiry_alerts` y `notifications.link_url`.
  - Hilos de respuestas de notificaciones.
  - Y las dos de este informe.
- **`src/schema_ronda23.js` (equipo):**
  - Tipo de ranking, autor de ítems de objetivos, respuestas en comentarios, preferencias de usuario.
  - Datos: `ronda23_supervisor_catalog_examples_v1`.

---

## 5. Archivos modificados (sin commitear)

| Archivo | Cambio |
|---|---|
| `src/roles.js` | Roles de foto opcional y de edición de datos |
| `public/js/roles.js` | Espejo de los mismos roles |
| `src/routes/maintenance.js` | Foto opcional, sucursal válida, nace leída, `PATCH /datos`, historial |
| `public/mantenimiento.html` | Sucursal fija en el formulario, etiqueta de fotos, "Editar datos", "Correcciones de datos" |
| `public/js/api.js` | `updateMaintenanceData`, etiqueta "Procedimientos y manuales" |
| `public/procedimientos.html` | Título y encabezados |
| `src/controles_rules.js` | Tabla de vida útil y cálculo |
| `src/routes/controles.js` | Campos calculados y filtro |
| `src/controles_alerts.js` | Avisos de vencimiento por fabricación |
| `public/controles.html` | Columna, filtro, ficha y exportación |
| `src/schema_ronda22.js` | Las dos migraciones de la sección 4 |

---

## 6. Pruebas realizadas — validación del 04/12/2026

En una versión anterior de este informe, los resultados del pedido A estaban resumidos de memoria a partir del historial de trabajo. Todas esas pruebas, y las del pedido B, **se volvieron a ejecutar** el 04/12/2026 sobre el código actual sin commitear. No se modificó código de la aplicación para hacerlas pasar.

### Entorno

- **Base de prueba:** SQLite nueva, creada desde cero por las migraciones del proyecto. No es la base real.
- **Datos de prueba:**
  - 5 sucursales: Ruta 20, Alto Verde, Alta Gracia, Salsipuedes y 60 Cuadras.
  - Un usuario de prueba por rol.
  - Todos los datos se crearon mediante la API de la app.
- **Servidor:** el de la app (`src/server.js`), en local, con el límite de pedidos por minuto relajado **solo** para la prueba, mediante variables de entorno.
- **Cuatro grupos de pruebas:**
  - **API:** 58 pruebas.
  - **Avisos:** 9 pruebas. Ejecutan la detección real de `src/controles_alerts.js` contra la misma base.
  - **Navegador** (Chromium vía Playwright): 22 pruebas en computadora (1366 px) y 3 en celular emulado (375 px).
  - **Migración:** 2 pruebas.

### 6.1 Ejecutadas y aprobadas — 94 de 94

**Pedido A · 1.1 Carga sin foto**

| Prueba | Resultado |
|---|---|
| Gerente de Mantenimiento crea sin foto (API) | Aprobada (200) |
| Administrador General crea sin foto (API) | Aprobada (200) |
| Supervisor, Directora de Operaciones y Gerente de Operaciones sin foto | Aprobada: 400 "La foto es obligatoria" en los tres |
| Supervisor con foto sigue pudiendo crear | Aprobada |
| GM con foto inválida: la foto se valida igual | Aprobada (400 "El archivo no es una imagen válida…") |
| GM con foto válida | Aprobada |
| Sucursal de sistema (id 2) o inexistente (9999) | Aprobada (400 "Sucursal inválida") |
| Observación sin foto se abre en el detalle, con 0 imágenes | Aprobada |
| Pantalla: GM y Admin General ven "Fotos (opcional)"; Supervisor ve "obligatoria" | Aprobada |
| Pantalla: GM guarda sin foto (el formulario se cierra y aparece la fila) | Aprobada |
| Pantalla: Supervisor sin foto queda bloqueado ("La foto es obligatoria") | Aprobada |
| Celular: la tarjeta sin foto se muestra sin imagen rota | Aprobada |

**Pedido A · 1.2 Corrección de datos**

| Prueba | Resultado |
|---|---|
| GM corrige sucursal, área, descripción, urgente y prioridad | Aprobada (5 cambios) |
| Misma observación (mismo id) con los datos nuevos | Aprobada |
| Fotos, estado y creador se conservan | Aprobada (fotos 1→1, estado pendiente→pendiente) |
| Historial con autor y antes→después; la sucursal por nombre | Aprobada ("Ruta 20→Alto Verde") |
| Admin General corrige las marcas | Aprobada (3 cambios No→Sí) |
| Guardar sin cambios reales no agrega historial | Aprobada (`unchanged`, historial sigue en 2) |
| Supervisor, Directora de Operaciones, Gerente de Operaciones, Staff de Mantenimiento y Staff de Operaciones no pueden corregir | Aprobada (403 en los 5) |
| Validaciones del backend: área fuera de la lista, descripción vacía, prioridad inválida, sucursal de sistema, sucursal inexistente | Aprobada (400 en los 5) |
| Observación inexistente | Aprobada (404) |
| Los intentos rechazados no cambiaron nada | Aprobada |
| Pantalla: GM y Admin General ven "Editar datos"; Supervisor no | Aprobada |
| Pantalla: descripción vacía bloqueada en el formulario | Aprobada |
| Pantalla: tras guardar se ve la descripción nueva y "Correcciones de datos" (p. ej. "Área: Candy → Lobby") | Aprobada |
| Celular 375 px: el diálogo "Editar datos" entra en pantalla sin desplazamiento horizontal | Aprobada |

**Pedido A · 1.3 Estado inicial**

| Prueba | Resultado |
|---|---|
| Creada por GM nace LEÍDA, con quién la leyó registrado | Aprobada |
| Creada por Admin General o por Supervisor nace NO leída | Aprobada |
| Pantalla: la fila y el detalle de la creada por GM dicen "Leída" | Aprobada |

**Pedido A · 1.4 Sucursal de trabajo**

| Prueba | Resultado |
|---|---|
| La sucursal elegida (Salsipuedes) se conserva al ir a otra pantalla y volver, y al recargar | Aprobada |
| El formulario no muestra selector de sucursal y muestra la elegida | Aprobada |
| La observación nueva queda en esa sucursal | Aprobada |
| El listado filtrado por sucursal incluye la observación que se movió por corrección | Aprobada |

**Pedido A · 2 Procedimientos y manuales**

| Prueba | Resultado |
|---|---|
| Menú, título de la página y pestaña del navegador dicen "Procedimientos y manuales" | Aprobada |

**Pedido A · 3 Vencimiento por fabricación y avisos**

| Prueba | Resultado |
|---|---|
| Cálculo: ABC, BC, A-B-C-K y AK fabricados en 01/2007 → 01/2027; C3 de 01/1997 → 01/2027; C3 de 05/2010 → 05/2040; BC de 01/1997 → 01/2017 | Aprobada (8 casos) |
| Sin fecha de fabricación: sin vencimiento ni estado | Aprobada |
| Estados: POR VENCER (01/2027), VENCIDO (2017), VIGENTE (2040) | Aprobada |
| Filtro "Vida útil (fabricación) = POR VENCER" en API y pantalla | Aprobada (solo esos 6 equipos) |
| Tabla: la fila muestra "01/2007 POR VENCER Vence 01/2027"; sin fecha muestra "—" | Aprobada |
| Aviso automático: el trabajo del servidor lo generó solo, unos 15 s después de arrancar (`[vencimientos] 1 aviso(s)… generado(s)`) | Aprobada |
| Avisados exactamente los 6 que vencen en 01/2027, incluido un B-C histórico | Aprobada |
| No se avisó ni el vencido, ni el vigente, ni el que no tiene fecha, ni el de tipo sin vida útil | Aprobada |
| Sin duplicados en el registro; una segunda y una tercera ejecución no generan avisos nuevos | Aprobada |
| Agrupado: una sola notificación para los 6 (misma sucursal y mes) | Aprobada |
| Texto: "Vence la vida útil por fabricación de 6 matafuegos · Ruta 20 (01/2027)", detalle "N° V-ABC — tipo ABC, fabricado 01/2007 — vence 01/2027" | Aprobada |
| Destinatarios: Admin General, Directora de Operaciones, Gerente de Mantenimiento, Gerente de Operaciones y Supervisor de la sucursal; ningún staff | Aprobada |
| Un Gerente de Operaciones sin esa sucursal asignada no recibe el aviso | Aprobada |
| El aviso aparece en la bandeja del GM (API) y su enlace abre el listado ya filtrado | Aprobada |

**Pedido B · Tipos ofrecidos y vida útil**

| Prueba | Resultado |
|---|---|
| Supervisor (API) recibe exactamente ABC, BC, A-B-C-K, AK, C3, en ese orden | Aprobada |
| Gestión ve esas 5 activas y las otras 8 desactivadas, no borradas | Aprobada |
| Alta nueva con tipo desactivado (B-C, 6A-40B-C) rechazada por el backend | Aprobada (400 "…está desactivado en el catálogo") |
| Alta con cada uno de los 5 tipos | Aprobada |
| Histórico B-C fabricado en 2007 → vence 01/2027; histórico 6A-40B-C → sin vencimiento | Aprobada |
| Editar un equipo histórico conservando su tipo desactivado | Aprobada (200) |
| Pantalla "Nuevo control de sucursal": el selector muestra "—, ABC, BC, A-B-C-K, AK, C3" para GM y para Supervisor | Aprobada |
| Migración sobre una base con datos previos (marca borrada y catálogo alterado a propósito) | Aprobada: quedan activas exactamente las 5 en orden; 11 equipos, 11 controles y 96 valores de catálogo antes y después; los tipos de los equipos se conservan |
| Tras reactivar "B-C" desde la API de catálogo y reiniciar el servidor, la migración no lo vuelve a desactivar | Aprobada |

**General**

| Prueba | Resultado |
|---|---|
| Sin errores de JavaScript en la consola del navegador, en computadora y celular, con los 3 roles | Aprobada |
| Verificación de sintaxis de todos los `.js` de `src/` y `src/routes/` | Aprobada |

### 6.2 Ejecutadas y rechazadas — ninguna de la aplicación

Hubo dos fallos **del script de prueba**, no de la app. Se corrigieron en el script y se volvió a ejecutar todo el grupo de navegador:

1. **Consola de Windows:** no podía imprimir el carácter "→" (codificación cp1252). Se corrió con salida UTF-8.
2. **Selector equivocado en celular:** a 375 px el script buscaba la fila de la tabla, pero en celular la app muestra la lista como tarjetas (`.maint-card`), por diseño. Se cambió el selector.

### 6.3 No ejecutadas

| Prueba | Motivo |
|---|---|
| Todo contra **Postgres** (producción) | No hay una base Postgres disponible en este entorno |
| Celulares reales (Android, iPhone) | Solo se emuló 375 px en Chromium |
| Trabajo de avisos en Render con el servidor dormido | Depende del hosting; no es reproducible en local |
| Reaviso de un BC que ya había sido avisado con la regla vieja de 30 años | Reproducirlo exigiría volver a poner la regla vieja en el código, y no se modifica código para probar. Por diseño, el registro anti-duplicados usa (equipo, tipo de aviso, fecha de vencimiento); una fecha distinta es otro aviso. |
| Carga con varias fotos y fotos de más de 5 MB para GM y Admin General | La validación de fotos es la existente, sin cambios; no se repitió |

### Dónde están las pruebas

Los scripts de las 94 pruebas se copiaron al repositorio en `tests/validacion-mantenimiento-matafuegos/`, con un `README.md` que explica cómo correrlas (`run-all.sh`). La copia solo adaptó rutas y configuración. Esas pruebas dependen de la fecha: el resultado esperado vale entre el 02/12/2026 y el 31/12/2026 (ver ese README).

---

## 7. Limitaciones y pendientes

- **Sin probar en Postgres** (producción). El SQL usado es compatible con ambos motores, pero no se ejecutó contra Postgres.
- **Avisos en Render:** el plan gratuito duerme el servidor, y el trabajo de avisos solo corre mientras está despierto (al arrancar y cada 6 h). Un aviso puede llegar con demora, pero no se pierde: se genera en la siguiente ejecución mientras siga "POR VENCER".
- **Tipos sin vida útil:** los tipos numéricos históricos ("6A-40B-C", "4A-20B-C", etc.) no tienen vencimiento por fabricación. Falta definir si deben equipararse a ABC.
- **Prueba hidráulica:** sus intervalos no se cambiaron (no se pidió).
- **Pendiente de commit:** la corrección de vigencias (sección 8) espera la autorización del usuario.

---

## 8. Corrección de vigencias (diciembre 2026)

### Pedido

Corregir los períodos de vigencia desde la fecha de fabricación en Controles → Matafuegos. El pedido incluye estas condiciones:
- mantener el aviso con un mes de anticipación;
- no modificar fechas de fabricación ni datos históricos;
- no duplicar notificaciones;
- no estimar nada si falta la fecha de fabricación;
- no tocar otras funciones del módulo.

| Tipo | Vigencia desde fabricación | Antes |
|---|---|---|
| ABC | 20 años | 20 (sin cambio) |
| ABCK (A-B-C-K) | 20 años | 20 (sin cambio) |
| BC | **30 años** | 20 |
| C3 | 30 años | 30 (sin cambio) |
| K | **20 años** | no estaba |
| AK | 20 años | 20, se conserva (ver más abajo) |

### Qué se cambió

- **`src/controles_rules.js`:** la tabla `FABRICATION_LIFE_YEARS` pasa a ser `{ ABC: 20, ABCK: 20, BC: 30, C3: 30, K: 20, AK: 20 }`. Es la única configuración de vigencias de la app: el listado, el filtro, la ficha, la exportación y los avisos usan esa tabla. Se actualizó su comentario.
- **`src/controles_alerts.js`:** solo el comentario, que repetía valores viejos y ahora remite a la tabla. La lógica no cambió.

**Lo que no hizo falta cambiar:**
- **Registros existentes:** el vencimiento por fabricación **no se guarda** en la base; se calcula cada vez a partir de la fecha de fabricación y el tipo. Todos los equipos muestran el valor corregido sin migraciones ni cambios de datos. Las fechas de fabricación no se tocan.
- **Aviso con un mes de anticipación:** se mantiene igual ("POR VENCER" = vence dentro de los próximos 30 días).
- **Lista de tipos ofrecidos:** no se modificó (ABC, BC, A-B-C-K, AK, C3).

### Decisiones a confirmar

- **AK:** la tabla nueva no menciona AK, que es uno de los tipos que se ofrecen al cargar. Se le mantuvieron los 20 años aprobados en el pedido B. Quitarlo dejaría sin vencimiento a todos los equipos AK. Si "K" en la tabla nueva era otra forma de nombrar AK, el resultado es el mismo (20 años).
- **K:** se agregó a la tabla de vigencias, pero **no** a la lista de tipos que se ofrecen al cargar, porque el pedido limita el cambio a las vigencias. Hoy solo aplica a equipos que ya tengan cargado el tipo "K". Para poder elegir "K" al cargar, Gerencia de Mantenimiento puede agregarlo desde "Listas y configuración", o se puede hacer como un cambio aparte.

### Notificaciones con la corrección

Se probó la transición con la regla anterior (BC 20 años), que es la que estaba desplegada:
1. Se levantó el código del commit `87efe64` y se generaron los avisos con esa regla.
2. Sobre la misma base se ejecutó la regla corregida, dos veces.

| Equipo (fabricación) | Con la regla anterior | Con la corregida |
|---|---|---|
| ABC 01/2007 | Avisado (vence 01/2027) | No se vuelve a avisar (sin duplicado) |
| C3 01/1997 | Avisado (vence 01/2027) | No se vuelve a avisar (sin duplicado) |
| BC 01/1997 | Vencido en 2017, sin aviso | Vence 01/2027 → **un aviso nuevo**, una sola vez |
| BC 01/2007 | Avisado por error (01/2027) | Vigente hasta 01/2037: sin aviso nuevo. Se avisará cuando falte un mes. |
| BC sin fecha de fabricación | Sin aviso | Sin aviso (no se estima) |

- No hubo registros duplicados.
- La segunda ejecución no generó nada.
- Las fechas de fabricación quedaron iguales.

**Pendiente: avisos ya enviados con el valor viejo.** Si en producción la regla anterior llegó a avisar algún BC (solo pudo pasar con BC fabricados en 01/2007), esa notificación **sigue en la bandeja** con la fecha equivocada. No se borró ni se modificó, porque son datos históricos. La pantalla de Controles ya muestra el vencimiento correcto. Si hace falta, se puede enviar una aclaración o retirar esos avisos, como un cambio aparte. No pude revisar la base de producción para saber si ocurrió.

### Pruebas — 111 de 111 aprobadas (04/12/2026, SQLite)

`tests/validacion-mantenimiento-matafuegos/run-all.sh` sobre una base nueva:

| Conjunto | Pruebas | Resultado |
|---|---|---|
| `v_rules.js` (nuevo): vigencia de cada tipo y variante de escritura (ABC, ABCK, A-B-C-K, ABC-K, BC, B-C, C3, K, AK, A-K), sin vigencia definida, sin fecha, umbral de 30 días | 15 | 15 aprobadas |
| `v_api.js` | 60 | 60 aprobadas |
| `v_alerts.js` | 7 | 7 aprobadas |
| `v_alerts_scope.js` | 2 | 2 aprobadas |
| `v_browser.py` | 22 | 22 aprobadas |
| `v_mobile.py` | 3 | 3 aprobadas |
| Reinicio y migración | 2 | 2 aprobadas |

**Ajustes de las pruebas existentes a los valores nuevos:**
- Los BC de 2007 ahora esperan vencer en 2037.
- El BC de 1997 ahora espera vencer en 01/2027 y recibir aviso.
- Para seguir probando el estado "VENCIDO" se agregó un ABC de 1997, que vence en 2017. Por eso `v_api.js` pasó de 58 a 60 pruebas.
- El filtro "POR VENCER" ahora espera 5 equipos, no 6.

**Corrección de `run-all.sh`:** al correrlo por primera vez apareció un error propio del script. No pasaba el puerto al servidor, que arrancaba en el 3000 en lugar del 3999. Se corrigió.

**No probado:**
- Postgres.
- La base real de producción.
- "K" al cargar desde pantalla (no está en la lista de tipos ofrecidos); se probó solo sobre la regla.
