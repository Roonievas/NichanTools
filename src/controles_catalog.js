// Ronda 21, punto 2: valores iniciales de los catálogos de Controles.
//
// Es la UNIÓN de las listas desplegables (validación de datos) de todas las
// hojas de los cuatro Excel, según el análisis del pedido. Se cargan en la
// tabla ctl_catalog_items la primera vez (ver schema_ronda21.js) y desde
// ahí se administran desde la interfaz (agregar / desactivar) sin tocar
// código. Este archivo NO es la fuente de verdad después de la carga
// inicial: lo es la base de datos.
//
// Se cargan tal como figuran (en MAYÚSCULAS, sin espacios sobrantes). Los
// posibles duplicados por escritura (BC / B-C, AK / A-K, ABC-K / A-B-C-K)
// y el probable error de tipeo 64-40B-C se cargan igual, sin unificar:
// quedan listados en el informe para que se decida a mano.

const SALAS_1_7 = ['SALA 1', 'SALA 2', 'SALA 3', 'SALA 4', 'SALA 5', 'SALA 6', 'SALA 7'];

const GLOBAL_CATALOGS = {
  // Matafuegos
  mf_zona: [
    'CANDY', 'CANDY PA', 'CANDY PB', 'COCINA', 'COCINA/CANDY', 'DEPOSITO', 'ESCALERAS',
    'LOBBY', 'LOBBY PA', 'PASILLO', 'PROYECCION', 'CABINA', ...SALAS_1_7,
  ],
  mf_tipo: [
    '6A-40B-C', '4A-20B-C', '6A-40B', '6A-60B', 'B-C', 'BC', 'ABC', 'A-B-C-K', 'ABC-K', 'A-K', 'AK', 'C3', '64-40B-C',
  ],
  // Handys
  hd_destino: ['ALTO VERDE', 'RUTA 20', 'ALTA GRACIA', 'SALSIPUEDES', '60 CUADRAS', 'GERENCIA', 'ADMINISTRACIÓN'],
  hd_marca: ['BAOFENG'],
  hd_accesorio: ['EQUIPO C/ ANTENA', 'AURICULARES', 'CLIP DE CINTURÓN', 'BATERÍA', 'BATERÍA ADICIONAL', 'SOPORTE DE CARGA'],
  // Maquinarias. FREEZER: en el Excel figura "FREZZER"; se corrige solo en
  // el catálogo porque ningún registro lo usa (indicado en el pedido).
  mq_maquina: [
    'HIELERA', 'NACHERA', 'POPERA', 'PANCHERA', 'HELADERA', 'FREEZER', 'AIRE ACONDICIONADO',
    'EXTRACTOR', 'TERMOTANQUE', 'CÁMARA DE FRÍO',
  ],
  // Luces de emergencia
  le_zona: [
    'LOBBY', 'PASILLOS', 'SALA', 'CABINA', 'SALIDA DE EMERGENCIA GENERAL', 'ESCALERA CABINA', 'SALIDA DE SALAS', 'COCINA',
  ],
  le_tipo_equipo: [
    'CARTEL LUMINOSO SALIDA', 'CARTEL LUMINOSO HOMBRE CON FLECHA', 'MICKEY C/2 LUCES BIDIRECCIONALES',
    'KIT EMERGENCIA BALASTO', 'DICROICAS UPS MALL', 'WAMCOS', 'UNIDAD CENTRAL', 'LUCES 3W', 'UPS MALL- LUCES',
    'LUZ EMERGENCIA 30 LED', 'DICROICAS 5W', 'LUZ EMERGENCIA LED',
  ],
};

// Catálogos con valores propios de cada sucursal (nombre de sucursal ->
// valores). Las salas de Luces de emergencia.
const SUCURSAL_CATALOGS = {
  le_sala: {
    'RUTA 20': SALAS_1_7,
    'ALTO VERDE': SALAS_1_7,
    'ALTA GRACIA': ['SALA 1', 'SALA 2'],
    'SALSIPUEDES': ['SALA 1', 'SALA 2'],
    '60 CUADRAS': ['SALA 1', 'SALA 2'],
  },
};

// Qué columnas de estado usa cada sucursal en Luces de emergencia. Es solo
// el valor inicial: se cambia desde la interfaz (ctl_sucursal_config).
//  - 'autonomo': equipos autónomos -> ESTADO PLACA + ESTADO FUSIBLES
//  - 'central':  sistema con UNIDAD CENTRAL -> ESTADO FUENTE + ESTADO RELÉS
const LUCES_SISTEMA_DEFAULT = {
  'RUTA 20': 'autonomo',
  '60 CUADRAS': 'autonomo',
  'ALTO VERDE': 'central',
  'SALSIPUEDES': 'central',
  'ALTA GRACIA': 'central',
};

// Catálogos que se pueden administrar desde la interfaz, con su etiqueta y
// si sus valores son por sucursal.
const CATALOG_DEFS = {
  mf_zona: { label: 'Zonas (Matafuegos)', control: 'matafuegos', perSucursal: false },
  mf_tipo: { label: 'Tipos de matafuego', control: 'matafuegos', perSucursal: false },
  hd_destino: { label: 'Destinos (Handys)', control: 'handys', perSucursal: false },
  hd_marca: { label: 'Marcas / modelos (Handys)', control: 'handys', perSucursal: false },
  hd_accesorio: { label: 'Accesorios (Handys)', control: 'handys', perSucursal: false },
  mq_maquina: { label: 'Máquinas', control: 'maquinarias', perSucursal: false },
  le_zona: { label: 'Zonas (Luces de emergencia)', control: 'luces', perSucursal: false },
  le_sala: { label: 'Salas (Luces de emergencia)', control: 'luces', perSucursal: true },
  le_tipo_equipo: { label: 'Tipos de equipo (Luces de emergencia)', control: 'luces', perSucursal: false },
};

// Valores cerrados (no son catálogos editables: cambian reglas del sistema).
const ENUMS = {
  mf_situacion: ['EN UBICACIÓN', 'FALTANTE', 'RETIRADO PARA RECARGA'],
  // Ronda 22, punto 5.1: se agrega SOBRECARGA.
  mf_presion: ['OK', 'AL LÍMITE', 'SOBRECARGA', 'SIN MEDIDOR'],
  mf_unidad: ['KG', 'LTS'],
  hd_estado: ['NUEVO', 'USADO', 'FUERA DE USO/ROTO'],
  hd_tipo_movimiento: ['ENTREGA', 'DEVOLUCIÓN', 'REASIGNACIÓN', 'BAJA'],
  hd_tipo_item: ['E', 'B', 'BR', 'S'],
  mq_motivo: ['PREVENTIVO', 'CORRECTIVO'],
  mq_realizado_por: ['INTERNO', 'TERCERIZADO'],
  mq_estado: ['RESUELTO', 'PENDIENTE'],
  le_estado: ['OK', 'NO FUNCIONA', 'NO APLICA'],
  le_sistema: ['autonomo', 'central'],
};

module.exports = { GLOBAL_CATALOGS, SUCURSAL_CATALOGS, LUCES_SISTEMA_DEFAULT, CATALOG_DEFS, ENUMS };
