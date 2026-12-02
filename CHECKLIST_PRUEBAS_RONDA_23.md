# Checklist de pruebas — Ronda 23

Para hacer después de desplegar, en **computadora** y en **celular real** (idealmente un Android y un iPhone).
Marcá cada ítem. Si algo falla, anotá el usuario, el celular y una captura.

Usuarios sugeridos: Admin o Directora, una Gerente de Operaciones con **dos o más** sucursales, un Supervisor y un Staff de Operaciones.

Capturas de referencia de cómo debería verse: `docs/ronda23/capturas/despues/` (las de "antes" están en `docs/ronda23/capturas/antes/`).

---

## 1. Ranking

![Ranking, computadora](docs/ronda23/capturas/despues/ranking-desktop.png)

- [ ] Admin entra a Operaciones > Ranking: ve las pestañas **Ranking, Evaluar e Ítems** y ya **no** está "Reportes".
- [ ] El podio muestra a los 3 primeros como entradas: el 1.º más alto con detalle dorado, el 2.º plateado y el 3.º bronce, cada uno con iniciales, nombre y puntaje grande.
- [ ] Debajo, las filas tienen posición, iniciales, nombre, una barra fina y los puntos.
- [ ] Dos personas con el mismo puntaje tienen la misma posición, marcada con "=", y la siguiente salta (1, 1, 3).
- [ ] El encabezado muestra el mes y "Arranque del mes N pts".
- [ ] Las flechas ‹ › del mes y el desplegable de meses cambian el período. No deja ir a un mes futuro.
- [ ] "Cambiar puntos iniciales" funciona (solo para quien gestiona).
- [ ] "Sumar o restar" (Otro motivo) e "Historial" funcionan como antes. Anular pide el motivo en un cuadro de la app.

**Celular (360–390 px)**

![Ranking, celular](docs/ronda23/capturas/despues/ranking-mobile.png)

- [ ] El podio aparece en columna (1.º, 2.º y 3.º), sin cortes ni scroll horizontal.
- [ ] Todos los botones se pueden tocar cómodamente.
- [ ] La barra de total **no aparece** en la pestaña Ranking (antes quedaba pegada encima del podio).

## 2. Evaluar

![Evaluar, celular](docs/ronda23/capturas/despues/ranking-evaluar-mobile.png)

- [ ] Como Supervisor: Evaluar > elegir a una persona > aparecen las categorías en botones (en el celular bajan de línea, no se cortan).
- [ ] Los positivos se ven en un bloque verde y los negativos en un bloque rojo suave.
- [ ] Las casillas son grandes y fáciles de tocar. Al tildar, aparecen − y + para la cantidad.
- [ ] La barra de abajo muestra Positivos, Negativos, Total y "Nombre: X → Y pts", y queda fija al desplazarse.
- [ ] "Guardar evaluación" pide confirmación con el resumen, guarda y muestra "Evaluación guardada".
- [ ] Cambiar de persona con ítems tildados pide confirmación.

## 3. Selector de complejo

![Selector de complejo, celular](docs/ronda23/capturas/despues/ranking-complejo-abierto-mobile.png)

- [ ] **Admin o Directora**: en Ranking aparece el botón "Complejo" con "Todos los complejos". Al tocarlo se abre un menú (en el celular, un panel desde abajo) con "Todos los complejos" y cada sucursal.
- [ ] Si alguien tiene **más de 5 sucursales**, el menú trae un buscador. Con 5 o menos, no.
- [ ] **Gerente con varias sucursales**: ve el botón con sus sucursales, sin "Todos los complejos".
- [ ] **Supervisor con una sola sucursal**: ve el nombre del complejo como texto fijo, sin menú.
- [ ] Elegí un complejo, salí, cerrá sesión y volvé a entrar (mejor desde **otro dispositivo**): queda elegido el último complejo.
- [ ] Se puede manejar con teclado: Tab hasta el botón, Enter abre, flechas recorren, Enter elige y Escape cierra.
- [ ] El mismo selector aparece en **Operaciones > Tareas** (paso 1, "Sucursal") y en **Mantenimiento** (paso "Sucursal"), y ambos siguen funcionando: elegir la sucursal y después el área muestra las tareas como antes.

## 4. Fotos en Objetivos (punto 4.1) — **probar en celulares reales**

Con un **Supervisor** asignado a un objetivo con seguimiento diario (por ejemplo, reseñas):

![Vista previa de la foto](docs/ronda23/capturas/despues/foto-vista-previa-mobile.png)

- [ ] **Android**: "Sacar foto" abre la cámara. Después de sacarla aparece la vista previa con "Foto lista para guardar". Guardar funciona.
- [ ] **Android**: "Elegir de la galería" con una foto normal funciona igual.
- [ ] **iPhone**: "Sacar foto" funciona y la foto se guarda.
- [ ] **iPhone**: elegir de la galería una foto HEIC (la de la cámara del iPhone por defecto) se convierte y se guarda.
- [ ] **Samsung con "Imágenes de alta eficiencia" activado**, o una foto HEIC en Android: aparece el mensaje en rojo que explica qué hacer (no un error genérico). Con "Sacar foto" se puede guardar.
- [ ] Si se toca "Guardar" apenas elegida la foto, el botón dice "Procesando foto…" y después guarda (no dice que falta la foto).
- [ ] Escribí la observación, elegí la foto, y antes de guardar respondé un comentario: la foto y el texto siguen ahí.
- [ ] "Quitar" saca la foto elegida.
- [ ] Un Staff puede guardar sin foto (sigue siendo opcional para Staff).
- [ ] **Pedirles a los supervisores que tenían el problema que prueben con su propio celular.**

## 5. Percap (punto 4.2)

![Percap, computadora](docs/ronda23/capturas/despues/objetivo-percap-desktop.png)

- [ ] En "Asignar objetivo", el tipo se llama **Percap** y las metas están en orden: Meta base, Meta, Meta buena, Meta destacada (ya no dice "Meta de referencia").
- [ ] En la tarjeta y en el detalle, el valor grande es el **último percap cargado** (el de la fecha más reciente), no un promedio.
- [ ] Cargar un percap para una fecha que ya tiene valor lo **reemplaza** y avisa "Percap del dd/mm reemplazado". No se duplica.
- [ ] Corregir el valor de un día anterior **no** cambia el valor vigente.
- [ ] El historial por día muestra fecha, valor, estado, quién lo cargó y quién lo corrigió. El más reciente dice "vigente".
- [ ] La línea de evolución se ve con 2 o más días cargados, con las metas como líneas de referencia. Al pasar el mouse sobre un punto se ve el valor.
- [ ] El chip de estado (por ejemplo "Meta buena") coincide con el último valor.
- [ ] En el Excel de Reportes > Objetivos, la columna dice "Percap actual (último valor)".

## 6. Medidor de metas (punto 4.3)

- [ ] Un objetivo con metas muestra la barra con los tramos, un marcador con el valor actual y, debajo, el nombre y el valor de cada meta.
- [ ] El estado siempre va en un chip **con texto**, nunca solo un color.
- [ ] En el celular, los rótulos de metas cercanas no se pisan (bajan a una segunda línea).

## 7. Conversación (punto 4.4)

![Conversación, computadora](docs/ronda23/capturas/despues/objetivo-conversacion-desktop.png)

- [ ] Cada comentario muestra iniciales, nombre, rol y la fecha relativa ("hace 2 h"). Al pasar el mouse se ve la fecha exacta.
- [ ] La caja para escribir queda **fija abajo** del panel y crece al escribir. El botón de enviar funciona, y Ctrl+Enter también.
- [ ] "Responder" en un comentario: la caja muestra "Respondiendo a …". La respuesta aparece **con sangría** debajo.
- [ ] Responder a una respuesta queda en el mismo hilo.
- [ ] "Editar" edita en el lugar; "Borrar" pide confirmación. Solo aparecen en los comentarios propios.
- [ ] "Responder" en una observación del seguimiento, o en un valor del Percap, deja la respuesta debajo de esa carga.

## 8. Tablero de Objetivos (punto 4.5)

![Objetivos, computadora](docs/ronda23/capturas/despues/objetivos-desktop.png)

- [ ] Los objetivos se ven como tarjetas con tipo, título, estado, valor principal, barra o medidor, iniciales de las personas asignadas y período.
- [ ] El buscador filtra por título o por persona.
- [ ] "Filtros" (rol, persona, estado y fecha) funciona y muestra cuántos filtros hay activos. "Limpiar filtros" los borra.
- [ ] Abrir, editar, cambiar el estado, cambiar asignados, subtareas, ítems de lista, imágenes, tareas vinculadas y la evaluación del objetivo siguen funcionando.
- [ ] En el celular, una tarjeta por fila, sin scroll horizontal.

## 9. Métricas (punto 5)

![Métricas, computadora](docs/ronda23/capturas/despues/metricas-desktop.png)

- [ ] El menú tiene Operaciones > **Métricas** (Admin, Directora y Gerente). El Supervisor y el Staff no lo ven.
- [ ] Hay una tarjeta por supervisor, de mayor a menor, con el porcentaje grande, la barra y "Cargó X de Y días".
- [ ] **Con un objetivo compartido por varios supervisores, cada uno tiene su propio porcentaje** (no el mismo para todos).
- [ ] "Ver detalle" muestra cada objetivo, cómo se calculó ("Sumó…", "Tildó…", "Cargó…") y los días que le faltaron.
- [ ] Gráfico "Avance contra meta por objetivo" con el valor al final de cada barra y la marca de lo esperado a hoy.
- [ ] Gráfico "Comparación entre supervisores" y "Ver como tabla".
- [ ] El selector ‹ mes › cambia los datos.
- [ ] Revisá con datos reales que Magela, Leonel y Johana ahora den distinto, según lo que cargó cada una. **Ojo**: los ítems de lista marcados antes de esta ronda no tienen autor y no suman a nadie.

## 10. Reportes > Ranking (punto 2)

![Reportes del ranking, celular](docs/ronda23/capturas/despues/reportes-ranking-mobile.png)

- [ ] Reportes tiene la pestaña **Ranking** para Supervisor, Gerente, Admin y Directora. El Staff no.
- [ ] La vista principal muestra una tarjeta por persona con su total y **todos** sus puntos, separados en Positivos y Negativos con su subtotal.
- [ ] Cada punto muestra fecha, ítem o motivo, categoría, puntos y quién lo cargó. Las cargas "Otro motivo" también aparecen.
- [ ] Los filtros funcionan solos al cambiarlos: complejo, mes o fechas, persona, categoría, tipo y quién evaluó.
- [ ] En el celular, los filtros están plegados detrás de "Mostrar filtros".
- [ ] "Mostrar anulados" muestra los puntos anulados tachados, con el motivo, y no suman al total.
- [ ] Las pestañas Por ítem, Por categoría, Por evaluador y Evolución mensual muestran los resúmenes.
- [ ] "Exportar a Excel" baja un archivo con la hoja "Detalle por staff" (un punto por fila) y los filtros aplicados en la primera fila.
- [ ] Gerencia y Dirección pueden elegir **Supervisores**; el Supervisor no ve esa opción.

## 11. Ranking de supervisores (punto 3)

- [ ] Gerente: Ranking > **Supervisores** > Ítems. Hay 3 categorías de ejemplo **desactivadas**. Activar una, agregar un ítem positivo y uno negativo con puntos.
- [ ] Gerente: Evaluar a un supervisor de **su** sucursal. Los puntos se suman en el ranking de supervisores y no en el de staff.
- [ ] Gerente: el historial y "Ver ítems tildados" funcionan, y anular un ítem descuenta.
- [ ] Gerente: no puede ver supervisores de sucursales que no tiene.
- [ ] Admin o Directora: lo mismo, en todos los complejos.
- [ ] **Supervisor**: en Ranking > Supervisores ve **solo** "Tu puntaje" y "Puesto N de M". No ve a los demás, ni el detalle, ni Evaluar, ni Ítems.
- [ ] **Staff**: no ve el selector Staff | Supervisores. Pegando en el navegador `/api/ranking?ranking=supervisores` responde "No tenés acceso al ranking de supervisores".
- [ ] El ranking de staff sigue igual que antes.

## 12. Proyección (punto 6)

- [ ] Admin, Directora, Gerente de Operaciones y Supervisor ven **Proyección** en el menú, con "Próximamente".
- [ ] Staff de Operaciones, Gerente y Staff de Mantenimiento no la ven, y si entran por URL vuelven a su inicio.

## 13. Que no se haya roto nada

- [ ] Mi Tablero, Tareas, Rutinas, Controles, Notificaciones, Calendario, Administración y Procedimientos abren y funcionan como antes.
- [ ] Reportes: Operaciones, Mi Tablero, Objetivos, Rutinas, Mantenimiento y Controles generan y exportan igual que antes.
- [ ] Mantenimiento: el Staff de Mantenimiento ve sus tareas; el Gerente de Mantenimiento elige la sucursal con el selector nuevo.
- [ ] El logo y la marca de agua se ven igual.
- [ ] Después del deploy, el log de Render no muestra errores de migración (Postgres).
