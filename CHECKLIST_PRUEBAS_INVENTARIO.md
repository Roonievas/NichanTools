# Checklist de pruebas — Inventario, Anomalías y Pósters

Para hacer a mano después de desplegar. Detalle de lo implementado: `INFORME_INVENTARIO.md`.

## Antes de empezar

- [ ] El servidor arranca sin errores en el log (las migraciones corren solas).
- [ ] Reiniciarlo una segunda vez: sigue sin errores y no aparecen planillas repetidas.
- [ ] En Administración existe el rol "Staff de operaciones e inventario". Crear un usuario con ese rol y un complejo.

## 1. Acceso

- [ ] Admin y Directora ven "Inventario" en el menú y pueden elegir cualquier complejo.
- [ ] Gerente de Operaciones y Supervisor lo ven, solo con sus complejos.
- [ ] Staff de operaciones e inventario lo ve, solo con sus complejos, y conserva sus tareas de Staff.
- [ ] Staff de Operaciones, Staff de Mantenimiento, Gerente de Mantenimiento y Proyeccionista **no** ven "Inventario".
- [ ] Con uno de esos usuarios, escribir `/inventario.html` en la barra: lo saca de la pantalla.

## 2. Planillas

- [ ] Cada complejo muestra sus planillas (Alto Verde: Proyección, Gaveta 1 a 4, Cocina, Candy).
- [ ] Con 4 gavetas no deja agregar otra. Desactivar una y volver a agregarla.
- [ ] "+ Agregar producto": crear uno nuevo y sumarlo a varias planillas con "Seleccionar todas".
- [ ] Escribir un nombre que ya existe con otras mayúsculas o sin tilde: ofrece usar el existente.

## 3. Candy (planilla diaria)

- [ ] Cargar cantidades con − y + y con el teclado. Enter pasa al siguiente.
- [ ] Salir a medio cargar y volver: las cantidades siguen ahí.
- [ ] "Guardar conteo de hoy": aparece la tilde y quién guardó.
- [ ] Corregir una cantidad y guardar de nuevo: no crea otro conteo.
- [ ] **Al día siguiente:** la planilla arranca en 0 y cada fila dice "Ayer: X".
- [ ] Elegir el día anterior en el selector de fecha: se ve el conteo, sin poder editar.

## 4. Gavetas y sectores (persistentes)

- [ ] Entrar: se ve en modo lectura. "Editar" habilita las cantidades.
- [ ] Guardar un cambio: aparece en el historial con antes, después y quién.
- [ ] "Deshacer mi último cambio" vuelve al valor anterior.
- [ ] **Al día siguiente:** las cantidades siguen igual.

## 5. Importar desde Excel

- [ ] En una gaveta, "Importar": subir un Excel real del otro sistema.
- [ ] Las columnas de producto y cantidad se detectan solas (si no, elegirlas).
- [ ] La vista previa marca nuevos, actualizados y errores.
- [ ] Probar "Sumar a las actuales" y "Reemplazar cantidades".
- [ ] El historial muestra "Importación".

## 6. Stock general

- [ ] El total de un producto es la suma de todas sus planillas.
- [ ] Buscar, filtrar por categoría y ordenar por total.
- [ ] Admin o Directora: "Todos los complejos" muestra una columna por complejo.
- [ ] Cargar un desperdicio hoy: aparece en la franja de abajo y el total **no** baja.

## 7. Desperdicios

- [ ] Cargar uno desde el celular: producto, cantidad y motivo con un toque.
- [ ] Marcar "ya está en la planilla física" y filtrar por "Falta pasar".
- [ ] Los totales por motivo coinciden con la lista.

## 8. Vencimientos

- [ ] Cargar un lote que vence en 20 días: queda en "Atención".
- [ ] Uno que vence en 10 días: "Crítico". El menú muestra el globito.
- [ ] Uno ya vencido: "Vencido", con "Pasar a desperdicio". Al usarlo aparece en Desperdicios.
- [ ] Al día siguiente llega una sola notificación de vencimientos a quienes tienen acceso a ese complejo.

## 9. Notas del equipo

- [ ] Crear una carpeta y renombrarla.
- [ ] Crear una nota con color, fijarla y adjuntar una foto desde el celular.
- [ ] Otro usuario del mismo complejo la ve. Uno de otro complejo, no.
- [ ] Un Staff de inventario no puede borrar la nota de otro; un Supervisor sí.

## 10. Proyección: Anomalías

- [ ] El Proyeccionista ve "Anomalías" en Proyección; el Staff de inventario no.
- [ ] Registrar una anomalía en una sala: aparece en el registro de esa sala.
- [ ] Registrar una persistente: pasa al panel "para el técnico".
- [ ] "Resuelta por el técnico" con comentario: queda cerrada con la fecha.
- [ ] Borrar una anomalía: solo Directora, Admin y Gerentes.

## 11. Proyección: Pósters y banners

- [ ] Cargar un póster con estreno futuro: va a "Próximos".
- [ ] Uno con estreno reciente: "En cartel". Uno viejo: "Pasados".
- [ ] Filtrar Póster o Banner y buscar por película.
- [ ] Importar la planilla real de pósters desde Excel.
- [ ] Directora y Admin: ver todos los complejos.

## 12. Reportes

- [ ] Con acceso a Inventario: pestaña "Inventario" con Planillas, Stock general, Desperdicios, Vencimientos y Notas.
- [ ] Sin acceso a Inventario: la pestaña no aparece.
- [ ] Proyección tiene 9 reportes, incluidos Anomalías y Pósters y banners.
- [ ] Filtrar por complejo, fechas y categoría.
- [ ] "Exportar a Excel" baja el archivo y abre bien.
- [ ] "Exportar a PDF": en la ventana de impresión elegir "Guardar como PDF".

## 13. Celular y computadora

- [ ] En un teléfono real: las pantallas de Inventario no tienen scroll hacia los costados.
- [ ] Los botones − y + se tocan cómodos y aparece el teclado numérico.
- [ ] En la computadora: lo mismo a pantalla completa.

## 14. Antes de commitear

- [ ] `git status`: no aparece ninguna imagen nueva ni ningún Excel.
- [ ] `docs/referencias/`, `docs/proyeccion/` y `*.png.ref` están en `.gitignore`.
