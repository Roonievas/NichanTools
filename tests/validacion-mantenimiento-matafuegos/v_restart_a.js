const { login } = require('./client');
(async () => {
  const gm = await login('t_gerente_mantenimiento');
  const meta = (await gm.get('/api/controles/meta')).body;
  const bc = meta.catalogs.mf_tipo.find((x) => x.value === 'B-C');
  const r = await gm.patch('/api/controles/catalog/' + bc.id, { active: true });
  console.log('reactivar B-C:', r.status);
})();
