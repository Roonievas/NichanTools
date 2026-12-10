# Informe: Novedades (muro de la intranet) y ajustes de Servidores, Carga de DCP, Vencimientos, Anomalías y Pósters

Fase 3 de diciembre 2026. Este informe sigue los siete puntos del pedido.

**Estado:** todo está en `main` y **sin commitear**. No se borró ninguna tabla, columna ni fila existente. Las migraciones nuevas solo agregan cosas y pueden correr varias veces (`src/schema_novedades.js`).

**Cómo leer este informe:** "Probado" quiere decir que una prueba automática pasó, y se dice cuál. Lo que no se probó está en la sección 9.

---

## 1. Servidores: dónde más está cada contenido

- Cada contenido muestra chips **"También en: Sala 4 · TMS"**. Si no está en otro lugar, muestra un chip gris **"Solo en esta sala"** (o "Solo en el TMS").
- Cómo se buscan las coincidencias:
  - primero por el DCP exacto (normalizado);
  - si no hay, por el título: la misma película en otra versión, idioma o sufijo. Ese chip lleva "≈" y el detalle aparece al pasar el mouse.
  - Solo cuentan los contenidos activos o autorizados. Lo borrado no cuenta.
- Filtro **"Está en 2 o más lugares"**, con un contador.
- Al autorizar el borrado aparece un resumen, por ejemplo: "Se borra de Sala 2. Sigue en Sala 4 y TMS". Si es la única copia del complejo, se avisa en rojo: "Es la única copia del complejo".
- Pestaña **"Por película"**: una fila por película y una columna por sala y TMS. Cada celda tiene un tilde para autorizar.
- En el celular, el panel de autorizar queda fijo abajo.

Probado:
- API: `tests/novedades/v_api.js`, sección 1: TMS al final, coincidencia por título y lo borrado no cuenta.
- Navegador: `v_browser.js`: chips, filtro y grilla.

## 2. Carga de DCP ↔ Servidores

- Cargar una sala, desde el formulario o tocando el chip, **siempre** suma el DCP al Contenido de servidores de esa sala, sin preguntar y sin duplicarlo. Queda con la nota "Desde Carga de DCP".
- **"+ Otra sala"**: suma salas después, cada una con su fecha.
- Al destildar:
  - el contenido se saca del servidor solo si entró desde Carga de DCP y nadie lo tocó después (no se editó ni se autorizó);
  - si se tocó, no se saca y aparece un aviso.
- Chips con tres estados: **cargado**, **pendiente** y **borrado**. Si en Servidores se confirmó el borrado, el chip dice "Borrado el 12/12" en gris. Si se toca, pregunta "¿Se volvió a cargar?".
- **Corregido durante las pruebas:** al guardar el formulario aparecía un error y la lista no se actualizaba. La causa era una variable local con el mismo nombre que una función.

Probado:
- API: `tests/novedades/v_api.js`, sección 2.
- `tests/transferencias-dcp`: actualizado al comportamiento nuevo.
- Navegador: los tres estados y "+ Otra sala".

## 3. Vencimientos: nivel "Próximo" y días configurables

- Nuevo nivel **Próximo**, en azul, entre 31 y 60 días. Tiene su propio indicador, filtro y chip.
- **Un aviso por lote** cuando entra en los 60 días. El aviso agrupa por complejo y lleva a la lista filtrada en Próximo. Un mismo lote nunca avisa dos veces.
- Los días son configurables con el botón **"Días de aviso"** (60/30/15 de fábrica):
  - el diálogo tiene vista previa y "Volver a 60/30/15";
  - los cambian Gerente de Operaciones, Directora y Admin (el servidor valida);
  - se exige Crítico < Atención < Próximo, entre 1 y 365 días;
  - valen para todos los complejos.
- Reporte: hoja nueva **"Por estado"**, con Próximo incluido. Va al final, para no cambiar el orden de las hojas que ya existían.

Probado:
- API: `v_api.js`, sección 3: niveles, permisos, validaciones, aviso único y cambio de días.
- `tests/inventario`: actualizado a 4 indicadores.

## 4. Anomalías

- Cada sala muestra cuántas anomalías hubo **este mes**. Si tiene algo pendiente para el técnico, lleva un punto rojo. El tooltip dice, por ejemplo: "5 este mes · 1 pendiente para el técnico".
- Se quitó "Lista para el técnico". El tilde ahora dice **"Queda pendiente para el técnico"**.
- Arriba hay un panel **"Pendientes para el técnico (n)"**, con un botón **"Resuelta por el técnico"** en cada fila. El comentario pasó a ser opcional. Si no queda nada pendiente, el panel lo dice en verde.

Probado:
- API: sección 4.
- Navegador: resolver desde el panel, en `tests/novedades` y en `tests/inventario` (actualizado).

## 5. Pósters

- Selector **Todos · Pósters · Banners** con contadores. Por defecto está en Todos.
- Los contadores no cambian al filtrar.
- Lo mismo en Reportes: filtro por tipo y hoja "Por tipo".

Probado: API (contadores, filtro y reporte) y navegador (selector).

## 6. Novedades (muro de la intranet)

Archivos:
- servidor: `src/novedades.js` y `src/schema_novedades.js`;
- pantalla: `public/novedades.html`, `public/js/novedades.js`, `public/js/novedades-formato.js`, `public/js/novedades-card.js` y `public/css/novedades.css`.

**Permisos.** El servidor valida todo. La pantalla solo oculta lo que cada rol no puede usar.

| Rol | Publica | Comenta | Ve |
|---|---|---|---|
| Admin, Directora | para todos los complejos o los elegidos | sí; además moderan (editan y borran) | todo |
| Gerente de Operaciones y de Mantenimiento | solo para sus complejos | sí | todo lo de sus complejos |
| Supervisor | no | sí, y contesta | lo dirigido a Supervisores en sus complejos |
| Staff (Operaciones, Mantenimiento, Inventario) y Proyeccionista | no | no (tampoco ve los comentarios) | solo lo habilitado para Staff o para su rol en sus complejos |

**Publicación:**
- título y texto con formato simple: negrita, listas y links;
- hasta 8 fotos, que se comprimen antes de subir; galería con miniaturas, flechas y Esc;
- categoría: Vouchers y promos, Operaciones, RRHH, Capacitación o General;
- complejos;
- público: Gerentes, Supervisores y Staff, o un rol de Staff puntual;
- "Fijar arriba";
- vencimiento opcional: al pasar la fecha, va al **Archivo**.

**Staff "a decisión del gerente":**
- solo lo puede elegir Dirección o Administración;
- el gerente de cada complejo decide Sí o No en la tarjeta;
- hay un contador "Para decidir" en el menú, en el filtro y en el Inicio;
- si la respuesta es Sí, al Staff de ese complejo le llega la notificación.

**Interacción:**
- Comentarios en hilo, con un nivel de respuestas. El autor edita y borra los suyos; Admin y Directora moderan.
- **"Leído por X de Y"** con un anillo de progreso y la lista de quién leyó y quién falta. La ven el autor, Dirección y los gerentes, y cada gerente solo ve a la gente de sus complejos.
- **"👍 Entendido"**.
- Se marca como leída sola cuando estuvo a la vista un momento.
- Globito de no leídas en el menú.
- Notificaciones dentro de la app: al publicar, al comentar, para decidir y cuando el gerente habilita al Staff.

**Otras vistas:**
- Tarjeta **"Últimas novedades"** en el Inicio: Tareas, Mantenimiento y Mi Tablero.
- Buscador sin acentos, filtros por categoría, complejo, "No leídas" y "Para decidir", y pestañas Muro y Archivo.
- Reporte en **Reportes → Novedades**: hojas "Novedades" y "Por categoría". Se exporta a Excel o a PDF con el botón de impresión de Reportes. Lo ven quienes publican.

**Diseño:**
- tarjetas grandes con portada o mosaico de fotos, avatar con iniciales, chip de color por categoría y chips de público;
- las fijadas llevan un borde degradé azul → violeta y una etiqueta "Fijada";
- editor en un panel lateral con **vista previa en vivo** al lado; en el celular ocupa toda la pantalla, con pestañas Escribir / Vista previa;
- botón flotante **"+ Publicar"** en el celular;
- columna derecha en escritorio: saludo, últimas y categorías;
- esqueletos al cargar, estados vacíos con ilustración y animaciones suaves;
- se respeta "movimiento reducido".

Probado: `tests/novedades` completo (ver sección 8).

## 7. Diseño

- Se usa la marca: menú lateral navy, #0066ff, #9933ff, #003399 y Bahnschrift.
- Sombras suaves y animaciones cortas: entrada de tarjetas, "Entendido" que salta, chip de carga recién tildado, fila resuelta que sale deslizando.
- Esqueletos y estados vacíos amables.
- Se revisó en 360, 390, 768 y 1440 px: sin desborde horizontal y con botones de al menos 40 px (la meta son 44).

**Soluciones distintas de las descritas, y por qué:**
- **Leída automática.** No hay un botón "Marcar leída": una publicación queda leída cuando estuvo a la vista un rato. Así el número de "Leído por" es real sin pedirle nada a nadie. Las publicaciones muy altas también cuentan; esto se corrigió durante las pruebas.
- **"Para decidir".** Los gerentes ven en el menú, en el filtro y en el Inicio lo que tienen pendiente de decidir para el Staff, además de las no leídas.
- **Resolver anomalías.** Un toque, con comentario opcional, en vez de un panel aparte.
- **Carga de DCP.** No pregunta si sumar al servidor, porque siempre suma. En su lugar, el diálogo explica que se suma solo.
- **Días de aviso.** Vista previa en vivo de cómo quedan los niveles antes de guardar.

## 8. Pruebas realizadas

Todas corren sobre bases SQLite de prueba nuevas, nunca sobre `data/cine.db`. Resultados de la última corrida:

| Suite | Resultado |
|---|---|
| `bash tests/novedades/run.sh` (puerto 3996, nueva) | **150 pasan, 0 fallan**: API 87, navegador 62 y segundo arranque sin errores (migraciones idempotentes) |
| `bash tests/transferencias-dcp/run.sh` | **269 / 0** |
| `bash tests/inventario/run-all.sh` | **274 / 0** |
| `bash tests/proyeccion/run-all.sh` | **272 / 2**. Las 2 fallas son las que ya existían en la carga rápida de lámparas desde el celular; no vienen de este cambio |
| `bash tests/ajustes-dic2026/run.sh` | **107 / 0** |

- **Pruebas existentes que cambiaron porque cambió lo pedido:**
  - inventario: 4 indicadores, nivel Próximo, comentario opcional y nuevo panel de Anomalías;
  - transferencias-dcp: siempre suma al servidor y ya no aparece el diálogo de "sumar".
- **Imágenes:** las pruebas usan una imagen PNG de 1×1 generada en memoria. Las capturas quedan en `tests/novedades/salida/capturas`, que git ignora.

## 9. Sin probar y limitaciones

**Implementado sin probar:**
- **Postgres** (producción en Render): las migraciones y las consultas se escribieron para los dos motores, pero solo se probaron en SQLite.
- La exportación a **PDF** de Novedades: usa el botón genérico de impresión de Reportes, que no se probó con este reporte.
- En el navegador no se probaron:
  - editar una publicación, editar o borrar comentarios y la vista Archivo (sí se probaron por API);
  - arrastrar fotos y la compresión real de fotos grandes;
  - la tarjeta del Inicio en Mi Tablero (sí en Tareas y Mantenimiento).
- **Contraste AA:** los colores se eligieron para cumplirlo, pero no se midieron con una herramienta.
- **Tamaño de los botones:** la prueba exige 40 px; la meta de 44 px no se verificó botón por botón.
- **Movimiento reducido:** no se probó.

**Limitaciones:**
- **Fotos de Novedades:**
  - se guardan en la base (hasta 8 por publicación, máximo 3 MB cada una, comprimidas en el navegador);
  - en el plan gratuito de Postgres conviene vigilar el espacio;
  - al editar una publicación y quitar una foto, esa foto se elimina (también se reescriben los complejos y el público). Es una acción explícita del autor sobre su propia publicación.
- **Borrados:** borrar una publicación o un comentario no borra la fila; queda marcada.
- **Staff:** no ve los comentarios ni quién leyó.
- **Decisión del Staff:** Admin y Directora también pueden decidir el Sí/No (en el servidor), además del gerente del complejo.
- **Avisos de Próximo:** solo corren mientras el servidor está despierto (Render se duerme). También se generan al abrir el Inicio de Inventario.
- **Días de aviso:** son los mismos para todos los complejos.
