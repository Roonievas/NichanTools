# Checklist de pruebas — Módulo Proyección

Para hacer después de desplegar, en **computadora** y en **celular real**.
Marcá cada ítem. Si algo falla, anotá el usuario, el equipo y una captura.

**Usuarios que hacen falta:**

- un **Administrador General** o la **Directora de Operaciones**;
- un **Gerente de Operaciones** con Alto Verde (y, si se puede, Ruta 20);
- un **Supervisor** de Alto Verde;
- un **Proyeccionista** de Alto Verde (se crea en el paso 1);
- un **Staff de Operaciones** de Alto Verde;
- un Proyeccionista o Supervisor de **otro complejo** (por ejemplo Alta Gracia).

**Archivos para probar:** la planilla "Información de proyectores" y la de "Control de horas de las lámparas".

## 1. Rol Proyeccionista

- [ ] En Administración → Usuarios, crear un usuario con rol **Proyeccionista**, sucursal Alto Verde y un área.
- [ ] Como Gerente, crear otro Proyeccionista en su sucursal. No deja elegir una sucursal ajena.
- [ ] Como Supervisor, asignarle una tarea en Operaciones: el Proyeccionista aparece en la lista.
- [ ] Entrar como Proyeccionista: ve la tarea, ve **Ranking** y ve **Proyección** en el menú, con sus 8 subsecciones.
- [ ] En Ranking (como Gerente), el Proyeccionista aparece entre el staff.
- [ ] Entrar como **Staff de Operaciones**: no ve Proyección en el menú. Si escribe `/proyeccion.html` a mano, lo saca de la página.

## 2. Equipos

- [ ] Equipos → **Importar desde Excel** con la planilla de proyectores: aparece la vista previa. Revisar que cada fila diga qué se hace.
- [ ] Confirmar. Abrir **Sala 1 de Alto Verde**: Barco DP2K-32B, Dolby IMS 3000, N.º 396148, software 3.21.8-0, pantalla 13,9 m, sin 3D, Dolby Atmos, Crown CE1000/CE2000, 48 Hotsound, cantidad 4/1.
- [ ] El lente quedó separado del conversor ("1.26x Converter Konica Minolta A0DM-100").
- [ ] Lo que falta se ve como "— falta cargar". Tocarlo, completar la **vida útil** de la lámpara y guardar.
- [ ] Importar la misma planilla de nuevo: no duplica equipos.
- [ ] Cargar un control de lámparas y una limpieza para ese equipo. Después **Mover de sala** a una sala libre: en la ficha siguen sus horas, su limpieza y el historial dice "Movido desde Sala 1 a Sala …".
- [ ] Mover a una sala ocupada: avisa que se intercambian.

## 3. Trailers

- [ ] Como Gerente, en Ruta 20, cargar un trailer pegando el DCP `NOCHEESTR_TLR-2_F_ES-XX_51_2K`, con título y duración 2:14. Abajo dice "Detectado: Trailer 2 · Flat · Español · 5.1 · 2K".
- [ ] En Alto Verde, buscar "noche estrellada": aparece el aviso "no está en Alto Verde. Lo tiene Ruta 20". Con el Gerente, el botón "Ver en Ruta 20" lleva a ese complejo.
- [ ] En Alto Verde, pegar el mismo DCP: avisa que ya existe y el botón dice "Sumar a Alto Verde". Guardar: no se duplica.
- [ ] Buscar con mayúsculas, con tilde y con guiones ("NOCHE-estrelláda"): encuentra lo mismo.
- [ ] Probar los filtros 2D, 3D, Subtitulado, Doblado y Cargados este mes.
- [ ] "Cargar varios": pegar tres líneas de DCP, ver la vista previa y cargar.
- [ ] Como Admin, elegir "Todos los complejos" y buscar.

## 4. Publicidades

- [ ] Cargar una **vigente** (termina en más de 7 días), una **por vencer** (termina en 3 días) y una **vencida** (terminó hace unos días).
- [ ] Colores y orden: primero la vencida (rojo), después la que vence (ámbar), después la vigente (verde).
- [ ] Los cuatro contadores coinciden y al tocarlos filtran.
- [ ] Como Dirección, cargar una para **todos los complejos**. Un Supervisor de un complejo la ve pero no la puede editar.
- [ ] Abrir Proyección → Inicio: aparece el aviso de la vencida. En Notificaciones, al Proyeccionista, al Supervisor y al Gerente **del complejo** les llegó **una** notificación. Volver a entrar al Inicio varias veces: no llega otra.
- [ ] Al Proyeccionista de **otro complejo** no le llegó la de Alto Verde.
- [ ] Abrir la vencida y tocar "Marcar retirada": deja de aparecer el aviso.

## 5. Trailers por disco

- [ ] Registrar un disco con **6 trailers** (pegando los DCP, uno por línea).
- [ ] Marcar **4** como descargados (con dónde), uno "No" con motivo "sin espacio" y dejar uno pendiente. **Guardar y sumar al catálogo**.
- [ ] En Trailers aparecen los 4. Guardar otra vez: no se duplican.
- [ ] La lista de discos muestra "4/6" en naranja. En Inicio aparece "1 disco sin completar".
- [ ] En la ficha de uno de esos trailers se ve en qué disco llegó.

## 6. Contenido de servidores

- [ ] Como **Proyeccionista**: cargar la capacidad y el espacio disponible de la Sala 1, y cargar 3 o 4 contenidos pegando la lista.
- [ ] Como **Supervisor**: ve la lista, pero no tiene casillas ni botón "Autorizar borrado".
- [ ] Como **Gerente**: tildar uno o varios, "Autorizar borrado": quedan en rojo con "Autorizó [nombre] · fecha".
- [ ] Al Proyeccionista le llega la notificación.
- [ ] Como **Proyeccionista**: tocar "Ya lo borré": sale de la lista (queda en "Ver borrados") y el espacio libre sube lo que pesaba.
- [ ] En un cine chico (2 salas) las tarjetas se ven más anchas.

## 7. Horas de lámparas

- [ ] Desde el **celular**, Lámparas → "Cargar control de hoy": una fila por sala con el último valor. Al escribir, debajo aparece el estado ("Quedan 78 h · cambiar pronto", "Pasada 588 h").
- [ ] Guardar. Las tarjetas muestran horas restantes, barra, horas usadas y uso del mes.
- [ ] Un equipo sin vida útil cargada dice "Sin dato · falta cargar vida útil".
- [ ] Cargar horas **menores** al control anterior: no deja y explica por qué.
- [ ] Cargar de nuevo el mismo día con otro valor: reemplaza.
- [ ] "Registrar cambio de lámpara": el contador arranca de nuevo y el cambio aparece en el historial del equipo.
- [ ] Tocar una tarjeta: se abre el gráfico con la evolución.
- [ ] Como Gerente, cambiar el aviso de 100 h a otro valor.
- [ ] "Importar historial" con la planilla de control de horas: revisar la vista previa antes de confirmar.

## 8. Limpieza

- [ ] Registrar una limpieza de proyector y filtros en **Ruta 20**: próxima de filtros a 1 mes y de proyector a **3 meses**.
- [ ] Lo mismo en **Alta Gracia**: filtros a 1 mes y proyector a **6 meses**.
- [ ] Registrar una con fecha vieja (más de un mes): filtros "Vencida" con los días de atraso, aviso en el Inicio y una sola notificación al Proyeccionista y al Gerente.
- [ ] Registrar una con **foto** desde el celular. Tocar el nombre de la sala: en el historial, "Ver foto".
- [ ] Como Gerente, cambiar la frecuencia: cambian las próximas fechas.

## 9. Celular

- [ ] Recorrer las 8 pantallas en un celular (360 px de ancho): sin scroll horizontal, tablas como tarjetas y botones cómodos para el dedo.
- [ ] En Trailers aparece el botón flotante "Cargar trailer" y el formulario ocupa toda la pantalla.

## 10. Tareas del Staff en tarjetas

- [ ] Entrar como **Staff de Operaciones** a Operaciones → Tareas, en computadora y en celular: tres columnas (Pendiente, En progreso, Completada). En el celular, una por pantalla con pestañas.
- [ ] Mover una tarea a En progreso y a Completada, **arrastrando** (computadora) y con los **botones** (celular).
- [ ] Abrir una tarea con subtareas y tildar la primera: la barra sube y la tarea pasa sola a En progreso.
- [ ] Completar una tarea: aparece el festejo y se cierra tocándolo.
- [ ] Completar la **última** pendiente: festejo especial "¡Terminaste todo lo de hoy!".
- [ ] El Staff sigue sin poder crear ni borrar tareas.
- [ ] Con "reducir movimiento" activado en el sistema: sale solo el sticker, sin animación.
