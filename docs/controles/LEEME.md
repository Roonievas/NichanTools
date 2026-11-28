# Excel de referencia de Controles

Copiá en esta carpeta los cuatro archivos:

- `MATAFUEGOS.xlsx`
- `Entrega_de_Handys.xlsx`
- `CONTROL_PREVENTIVO_Y_CORRECTIVO_MAQUINARIAS.xlsx`
- `SISTEMAS_LUCES_DE_EMERGENCIA.xlsx`

Después corré la importación (usa la misma base que la app: SQLite local o la
`DATABASE_URL` de Postgres si está configurada):

```bash
npm run importar-controles              # importa
node scripts/importar-controles.js --simular   # solo lee y muestra el resumen, no guarda nada
```

Se puede correr más de una vez: cada fila tiene una clave calculada a partir de
su contenido y su hoja, así que una segunda ejecución no duplica registros (las
informa como "ya estaban"). Al final muestra, por hoja, las filas leídas,
importadas, ya existentes y marcadas para revisar, y compara los totales con
los esperados (Matafuegos 102, Handys 186, Maquinarias 25, Luces 121).

Conviene correr primero `--simular` y revisar el resumen antes de importar.
