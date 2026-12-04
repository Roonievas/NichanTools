const { login } = require('./client');
(async () => {
  const sup = await login('t_supervisor');
  const tipos = (await sup.get('/api/controles/meta')).body.catalogs.mf_tipo.map((x) => x.value);
  const ok = tipos.includes('B-C') && tipos.length === 6;
  console.log(`${ok ? 'PASA' : 'FALLA'} | B-j | Tras reiniciar, la migración no pisa un tipo reactivado desde "Listas y configuración" | ${JSON.stringify(tipos)}`);
  const gm = await login('t_gerente_mantenimiento');
  const bc = (await gm.get('/api/controles/meta')).body.catalogs.mf_tipo.find((x) => x.value === 'B-C');
  console.log('restaurar B-C desactivado:', (await gm.patch('/api/controles/catalog/' + bc.id, { active: false })).status);
})();
