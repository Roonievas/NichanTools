# Informe — Proyección, ronda de ajustes R2

Diciembre 2026. Ajustes sobre el módulo Proyección (ver `INFORME_PROYECCION.md`).

## 1. Resumen

- **Reportes > Proyección:** pestaña nueva con un reporte por área (7), con complejo, fechas, búsqueda y exportación a Excel.
- **Publicidades:** las que duran más que el máximo permitido (15") se marcan en rojo, con contador, filtro, aviso en el inicio y advertencia al cargar. El máximo lo cambian Dirección y Administración.
- **Trailers:** proyeccionistas y supervisores pueden buscar en todos los complejos, solo para consultar.
- Probado con pruebas reales: **274 de 274** sobre una base SQLite de prueba (las 194 de antes más 80 de esta ronda). **Sin commit.**

No se probó en Postgres en esta ronda (ver sección 6).

## 2. Qué se hizo

### 2.1 Proyección en Reportes

- En Reportes hay una pestaña **Proyección** y, adentro, un botón por área: Equipos, Trailers, Publicidades, Trailers por disco, Contenido de servidores, Horas de lámparas y Limpieza.
- Filtros: **complejo** (con el selector nuevo), **desde / hasta** y **buscar**. Debajo de las fechas se aclara a qué se aplican en cada reporte.
- **Exportar a Excel** usa el mismo mecanismo que el resto: lo que empieza con `=`, `+`, `-` o `@` sale como texto.

| Reporte | Hojas | Las fechas filtran |
|---|---|---|
| Equipos | Equipos (ficha por complejo y sala, con horas y estado de la lámpara) | No filtran (es la ficha actual) |
| Trailers | Trailers (duración, formato y complejos que lo tienen) | Cuándo se cargó en el complejo |
| Publicidades | Aviso (cuántas exceden) · Publicidades (vigencia, estado, duración, si excede, retirada) | Vigencia que toca el período |
| Trailers por disco | Discos · Trailers de cada disco (se descargó, dónde, motivo) | Ingreso del disco |
| Contenido de servidores | Espacio por servidor · Contenido actual · Autorizados y borrados (quién y cuándo) | Cuándo se autorizó o se borró |
| Horas de lámparas | Estado actual (usadas y restantes) · Controles · Cambios de lámpara | Controles y cambios |
| Limpieza | Estado por sala (con días de atraso) · Limpiezas (quién la hizo) | Limpiezas registradas |

**Permisos** (validados en el servidor): los mismos de Proyección.

| Rol | Reportes de Proyección |
|---|---|
| Directora y Administrador General | Todos los complejos |
| Gerente de Operaciones, Supervisor, Proyeccionista | Sus sucursales |
| Staff de Operaciones, Gerente y Staff de Mantenimiento | No los ven (403) |

- El **Proyeccionista** no tenía la pantalla Reportes: ahora entra y ve **solo** la pestaña Proyección. El resto de los reportes no cambió de permisos.
- Si alguien pide un complejo que no es suyo, el reporte sale vacío con el aviso "No tenés acceso a ese complejo".

### 2.2 Publicidades: duración máxima

- El máximo (15 segundos) es un valor **configurable**, único para todos los complejos. Lo cambian Directora y Admin desde Publicidades → botón **"Máximo: 15""**.
- En la lista, la que excede lleva un chip rojo (`30" · excede 15"`) y una marca roja a la izquierda, **además** de su chip de vigencia: se ven las dos cosas.
- Contador nuevo **"Exceden 15""**, que al tocarlo muestra solo esas.
- En el **inicio de Proyección**: aviso rojo "X publicidades exceden los 15 segundos" y chip en la tarjeta de Publicidades. No cuenta las ya retiradas de la playlist.
- En el **reporte**: hoja "Aviso" con la cantidad y columna "Excede los 15"".
- Al **cargarla**: si dura más, aparece "Esta publicidad excede los 15 segundos permitidos", y **se guarda igual**.
- La duración se guarda en segundos y se puede escribir `15`, `0:15` o `15"`.

### 2.3 Trailers: todos ven en qué complejos están

- La columna "Disponible en" (chips de todos los complejos) y el aviso "no está en…, lo tiene…" ya los veía cualquier rol de Proyección; se comprobó para Proyeccionista y Supervisor.
- Nueva opción **"Buscar en todos los complejos"** debajo del buscador: muestra el catálogo de todos.
- Es **solo lectura** sobre lo ajeno: se puede abrir la ficha, pero cargar, editar o quitar sigue limitado a la propia sucursal (403 en el servidor). Sí se puede sumar ese trailer al complejo propio.

## 3. Decisiones

1. **Una pestaña con áreas adentro** (y no siete pestañas sueltas): Reportes ya tenía diez.
2. **El máximo es general, no por complejo:** el pedido dice "configurable por Dirección/Admin". El Gerente no lo cambia.
3. **El aviso del inicio no cuenta las retiradas de la playlist**; el contador de la pantalla y el reporte sí las muestran (con su columna "Retirada").
4. **Cuántas "exceden" en el reporte:** se cuentan publicidades distintas, no filas (una publicidad de varios complejos sale una fila por complejo).
5. **Búsqueda en reportes:** filtra las filas donde aparecen todas las palabras, sin importar mayúsculas, tildes ni guiones.

## 4. Archivos

**Nuevos**

- `src/proyeccion/reportes.js` — los siete reportes.
- `tests/proyeccion/v_r2.js`, `tests/proyeccion/v_r2_browser.js` — pruebas de esta ronda.
- `INFORME_PROYECCION_R2.md`, `CHECKLIST_PRUEBAS_PROYECCION_R2.md`.
- 8 capturas en `docs/proyeccion/capturas/`: `pc-reportes-proyeccion.png`, `pc-reportes-publicidades.png`, `pc-publicidades-exceden.png`, `pc-publicidades-advertencia.png`, `pc-inicio-exceden.png`, `cel-publicidades-exceden.png`, `pc-trailers-aviso-r20.png`, `pc-trailers-todos.png`.

**Modificados**

- `src/routes/reports.js` — los 7 reportes en `MODULES`, filtro de búsqueda.
- `public/reportes.html` — pestaña Proyección, áreas, selector de complejo y búsqueda.
- `src/roles.js`, `public/js/roles.js`, `public/js/api.js` — `REPORTS_PAGE_ROLES` (quién entra a Reportes: los de siempre más Proyeccionista).
- `src/schema_proyeccion.js` — tabla `proy_config` (aditiva). `src/user-history.js` — la cuenta como historial.
- `src/proyeccion/core.js`, `src/routes/proyeccion.js` — configuración general y `PUT /api/proyeccion/config`.
- `src/proyeccion/contenido.js`, `src/proyeccion/avisos.js` — marca "excede", contador, filtro, aviso; búsqueda de trailers en todos los complejos.
- `public/js/proyeccion.js`, `public/js/proyeccion-contenido.js`, `public/css/proyeccion.css` — pantallas.
- `tests/proyeccion/run-all.sh`, `v_browser.js`, `README.md`.

## 5. Pruebas realizadas

Sobre una base SQLite de prueba nueva. La base real `data/cine.db` no se tocó (mismo md5).

| Conjunto | Resultado |
|---|---|
| API de Proyección (de la ronda anterior) | 131 de 131 |
| **API R2** | **49 de 49** |
| Segundo arranque sobre la base con datos | pasa |
| Navegador (de la ronda anterior) | 62 de 62 |
| **Navegador R2** (1366 px y celular a 360 px) | **31 de 31**, sin errores de consola |
| **Total** | **274 de 274** |

Lo que cubre R2:

- **Reportes:** qué reportes ve cada rol; 403 para Staff y Mantenimiento en los 7 (ver y exportar); contenido de cada hoja contra los datos cargados; filtro por complejo, por fechas y búsqueda; complejo ajeno vacío con aviso; los 7 se exportan a `.xlsx`; un nombre que empieza con `=HYPERLINK(` y un anunciante con `+54` salen como texto; el botón "Exportar a Excel" descarga el archivo.
- **Publicidades:** 15" normal y 30" en rojo guardada igual; 15, 0:15 y 15" guardan 15; contador y filtro; aviso en el inicio; cambio a 20" (15" normal, 30" rojo, 20" deja de exceder) y vuelta a 15"; solo Dirección y Admin cambian el máximo (403 al resto); la retirada no cuenta en el aviso.
- **Trailers:** Proyeccionista de Ruta 20 busca uno que solo tiene Alto Verde y ve el aviso; ve el catálogo completo con "Buscar en todos"; no puede editarlo, quitarlo ni cargarlo en Alto Verde (403); sí sumarlo a Ruta 20.

**Regresión** (parte de API de las suites anteriores): Correcciones 53, Concesiones 231, Mantenimiento y Matafuegos 86; ninguna falla. Sus partes de navegador (Python con Playwright) no se corrieron: no está instalado en esta computadora.

## 6. Limitaciones y pendientes

- **Postgres:** esta ronda no se probó en Postgres. La tabla nueva y las consultas siguen el mismo patrón que lo verificado en la ronda anterior, pero no se corrió.
- **Celular real:** probado emulado en Chrome.
- **Excel abierto en Excel:** los archivos exportados se leyeron con el lector propio de la app, no se abrieron en Microsoft Excel.
- Siguen en pie los pendientes de `INFORME_PROYECCION.md`: probar los importadores con las planillas reales y sumar las tablas `proy_*` (ahora también `proy_config`) al respaldo de Administración.
