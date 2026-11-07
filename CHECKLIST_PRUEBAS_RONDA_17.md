# Checklist de pruebas — Ronda 17

Las pruebas marcadas **(mínima obligatoria)** son las que, si fallaran, significarían que algo central del pedido no quedó funcionando (la privacidad del Ranking entre Staff y Gerencia, que el checklist no pida un comentario de más, y que solo el creador pueda editar/eliminar un objetivo). El resto son adicionales, para cubrir cada punto con más detalle. Todas las que yo pude correr ya las corrí contra el servidor de desarrollo (con usuarios de prueba creados en una base aparte, nunca tu base real) y están descriptas con su resultado real en `INFORME_RONDA_17.md`. Te recomiendo repasar esta lista en tu copia local antes de darla por cerrada.

---

## Punto 1 — Ranking Mensual

- [ ] **(mínima obligatoria)** Como Staff de Operaciones, entrar a "Ranking" y confirmar que se ve la tabla completa (nombres, puntos, posición de todos), pero que NO aparece ningún botón de "+/- Puntos" ni "Historial", y que no hay forma de ver el motivo de ningún movimiento.
- [ ] **(mínima obligatoria)** Pedir el historial de movimientos directo por API como Staff (`GET /api/ranking/movements`) — tiene que rechazarse (403), aunque se conozca la URL.
- [ ] **(mínima obligatoria)** Como Supervisor o Gerencia, sumar o restar puntos a alguien SIN escribir un motivo — tiene que rechazarse, el motivo es obligatorio.
- [ ] Como Supervisor o Gerencia, sumar puntos con motivo a un empleado — confirmar que el total se actualiza y que el movimiento queda en su historial con quién lo cargó y cuándo.
- [ ] Repetir restando puntos (número negativo) — el total tiene que bajar correctamente, y el movimiento quedar marcado como resta en el historial.
- [ ] Mirar el ranking de un mes que todavía no llegó (el mes que viene) — tiene que aparecer vacío, nunca con números inventados.
- [ ] Mirar un mes anterior y confirmar que no se puede sumar ni restar puntos ahí (el botón no aparece, y el pedido directo por API se rechaza con un mensaje claro).
- [ ] Cambiar la configuración de "Puntos iniciales del mes" (⚙, solo visible para Gerencia) — confirmar que afecta a los meses nuevos, pero NO cambia el puntaje de nadie en un mes que ya estaba en curso y que ya había sido visto por alguien.
- [ ] Confirmar las posiciones del podio/tabla con un empate: dos personas con el mismo puntaje tienen que compartir el mismo puesto (ej. los dos en 1°), y la siguiente persona saltar al puesto que corresponde (ej. 3°, no 2°).
- [ ] Como Admin General y como Directora de Operaciones, confirmar que ven todo el personal sin restricción de sucursal; como Gerente de Operaciones y Supervisor, confirmar que ven solo el personal de su(s) propia(s) sucursal(es).
- [ ] Dar de alta un empleado nuevo a mitad de mes y confirmar que, al mirarlo por primera vez, arranca con los puntos iniciales vigentes en ese momento (no con un número de semanas atrás).

## Punto 2 — Correcciones en Rutinas

### a) Checklist completo pidiendo comentario de más

- [ ] **(mínima obligatoria)** Tildar los dos (o todos) los ítems del checklist de una rutina, SIN escribir ningún comentario — tiene que completarse sola, sin pedir nada.
- [ ] Dejar un ítem sin tildar y tratar de marcar la rutina como terminada — tiene que seguir pidiendo el comentario obligatorio, como siempre (esta regla no se tocó, solo se arregló el caso del checklist completo).

### b) Fotos desde el celular

- [ ] **(mínima obligatoria)** Desde un celular (o el modo "vista móvil" del navegador), abrir una rutina y confirmar que aparecen DOS botones separados para la foto: uno para elegir de la galería y otro para tomar una foto nueva con la cámara.
- [ ] Probar ambos botones en Android y en iPhone si es posible — en los dos tiene que poder completarse la carga de la foto sin trabarse.
- [ ] Repetir la prueba con la foto que se puede adjuntar a un comentario de una rutina (no solo la de "marcar como realizada").

### c) Auto-completar con el checklist al 100%

- [ ] **(mínima obligatoria)** En la pantalla de Rutinas, tildar el último ítem pendiente de un checklist — la rutina tiene que pasar sola a completada, sin un clic aparte en "Marcar como realizada".
- [ ] Repetir con una rutina que pide foto obligatoria: tildar el checklist completo SIN foto — tiene que quedarse sin completar (falta la foto); recién al cargar la foto, se completa.
- [ ] En el Tablero de Operaciones, crear una tarea con dos o más subtareas y asignarla a Staff — tildar todas las subtareas tiene que completar la tarea sola, sin un clic aparte, y actualizar el estado en la pantalla al instante (sin recargar).
- [ ] Repetir con una tarea vinculada a una rutina (la que recibe Staff cuando Gerencia le asigna una rutina) — al completar el checklist, confirmar que la rutina de origen también queda sincronizada como corresponde.
- [ ] Si la tarea tiene una rutina vinculada con foto obligatoria, confirmar que NO se auto-completa hasta que la foto esté cargada.

## Punto 3 — Correcciones en Objetivos

### a) Editar/eliminar solo el creador

- [ ] **(mínima obligatoria)** Como la persona que CREÓ un objetivo, confirmar que puede editar su información (título, descripción, fechas, meta) y eliminarlo.
- [ ] **(mínima obligatoria)** Como otra persona de Gerencia que NO lo creó (ej. la Directora sobre un objetivo creado por un Gerente), confirmar que NO aparecen los botones de "Editar"/"Eliminar objetivo", y que pedirlo directo por API también se rechaza (403).
- [ ] Como Admin General, confirmar que puede editar/eliminar cualquier objetivo, lo haya creado quien lo haya creado (mantiene su acceso total, como en el resto de la app).
- [ ] Confirmar que la sección "Editar personas asignadas" (agregar/sacar gente del objetivo) SIGUE funcionando para quien tenía ese permiso antes (la cascada por jerarquía), aunque no sea quien lo creó — esto no se restringió.
- [ ] Confirmar que la persona asignada a un objetivo (sin ser ni el creador ni tener permiso de reasignar) sigue pudiendo cargar su seguimiento diario normalmente.

### b) Objetivos que no aparecían en "Objetivos asignados"

- [ ] Crear un objetivo con distintas combinaciones de quién asigna y quién es el asignado (Gerente→Supervisor, Directora→Gerente, varios asignados a la vez) y confirmar en cada caso que el objetivo aparece en "Objetivos asignados" para todas las personas involucradas.
- [ ] Confirmar que la columna nueva "Progreso" (%) aparece en la tabla, con el semáforo correspondiente.
- [ ] Si te vuelve a pasar que un objetivo puntual no aparece, anotá el usuario, el objetivo y la pantalla para pasármelo — no lo pude reproducir con datos de prueba nuevos.

### c) Objetivo compartido entre varios supervisores

- [ ] **(mínima obligatoria)** Crear un objetivo numérico con meta, asignado a 2 o 3 personas a la vez. Que cada una cargue su propio seguimiento diario con un valor — confirmar que el "Acumulado del período" suma los aportes de TODOS, no solo del último que cargó.
- [ ] Confirmar que el detalle del objetivo muestra "Falta para la meta" (meta menos acumulado) correctamente.
- [ ] Confirmar que se muestra el desglose "Aporte de cada asignado" con el total de cada persona por separado (sumando todos sus check-ins, nunca solo el último).
- [ ] Confirmar que la barra de progreso principal del objetivo usa acumulado/meta (no la métrica vieja de "días con seguimiento") para un objetivo numérico CON meta cargada.
- [ ] Un objetivo numérico viejo (de antes de la Ronda 16, sin meta) o de tipo "Lista de ítems": confirmar que sigue mostrando su métrica de progreso de siempre, sin cambios.

---

## Regresión general (no romper lo que ya andaba)

- [ ] Repasar el Tablero de Operaciones y Mi Tablero con tareas que NO están vinculadas a ninguna rutina — crear, asignar, completar manualmente — todo tiene que seguir funcionando igual que antes.
- [ ] Repasar Rutinas sin tocar el checklist (asignar, tomar, iniciar, reprogramar, marcar parcial con nota) — todo tiene que seguir funcionando igual que antes.
- [ ] Repasar Objetivos: crear, el tipo "Lista de ítems", la pantalla de Tendencia, el semáforo numérico — todo lo de la Ronda 16 tiene que seguir funcionando igual.
- [ ] El resto de los módulos de la app (Mantenimiento, Devoluciones, Calendario, Reportes, Administración) no se tocaron en esta ronda — un repaso rápido para confirmar que nada se rompió de rebote.
