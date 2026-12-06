// Mini cliente HTTP con cookie para probar la API.
const BASE = process.env.BASE || 'http://localhost:3999';
const TEST_PASSWORD = process.env.TEST_PASSWORD || 'PruebaSegura2026';
async function login(username, password = TEST_PASSWORD) {
  const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const body = await r.json();
  if (!r.ok) throw new Error('login ' + username + ': ' + JSON.stringify(body));
  const call = async (method, path, data) => {
    const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: data ? JSON.stringify(data) : undefined });
    let j = null; try { j = await res.json(); } catch {}
    return { status: res.status, body: j };
  };
  return { cookie, user: body, get: (p) => call('GET', p), post: (p, d) => call('POST', p, d), patch: (p, d) => call('PATCH', p, d), del: (p) => call('DELETE', p) };
}
module.exports = { login, BASE };
