// Ayudante mínimo para manejar Chrome headless por CDP (Node 22+, sin dependencias).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function open({ profileDir, port = 9334 }) {
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, '--user-data-dir=' + profileDir, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  let ws;
  for (let i = 0; i < 60 && !ws; i++) { try { const t = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = t.find((x) => x.type === 'page'); if (p) ws = p.webSocketDebuggerUrl; } catch {} if (!ws) await wait(250); }
  const sock = new WebSocket(ws); await new Promise((r) => { sock.onopen = r; });
  let id = 0; const pending = new Map(); const errors = []; const listeners = [];
  sock.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') errors.push('excepción: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push('console.error: ' + d.params.args.map((a) => a.value ?? a.description).join(' '));
    if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') errors.push('log: ' + d.params.entry.text + ' ' + (d.params.entry.url || ''));
    for (const l of listeners) l(d);
  };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); sock.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('DOM.enable'); await send('Log.enable');
  const S = {
    errors, send,
    // Escuchar eventos del navegador (p. ej. pedidos de red).
    on(fn) { listeners.push(fn); },
    async eval(expr) { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text)); return r.result.result.value; },
    async viewport(width, height, mobile = false) { S.vp = { width, height, mobile }; await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }); await send('Emulation.setTouchEmulationEnabled', { enabled: mobile }); },
    async cookie(base, cookie) { await send('Network.clearBrowserCookies'); const [name, value] = cookie.split('='); await send('Network.setCookie', { name, value, url: base }); },
    async go(url) { await send('Page.navigate', { url }); await wait(400); await S.waitFor('document.readyState === "complete"'); await S.idle(); },
    async waitFor(expr, ms = 15000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await S.eval(`!!(${expr})`)) return true; } catch {} await wait(150); } throw new Error('timeout esperando: ' + expr); },
    // Espera a que no queden pantallas de "Cargando…" ni resultados en curso.
    async idle() { await S.waitFor('!document.querySelector(".loading-state") && !document.querySelector(".py-skel") && !document.querySelector(".py-search.busy")', 20000); await wait(250); },
    async click(sel) { const ok = await S.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.scrollIntoView({block:'center'}); e.click(); return true; })()`); if (!ok) throw new Error('no encontré ' + sel); await wait(250); },
    async setValue(sel, value, { change = true } = {}) {
      const ok = await S.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.focus(); e.value = ${JSON.stringify(String(value))}; e.dispatchEvent(new Event('input', {bubbles:true})); ${change ? "e.dispatchEvent(new Event('change', {bubbles:true}));" : ''} return true; })()`);
      if (!ok) throw new Error('no encontré ' + sel); await wait(250);
    },
    async setFiles(sel, files) {
      const doc = await send('DOM.getDocument', { depth: -1 });
      const q = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: sel });
      await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files });
    },
    // Página completa: se agranda la ventana al alto del contenido (así el
    // menú lateral fijo ocupa todo el alto, como en pantalla) y se restaura.
    vp: { width: 1366, height: 900, mobile: false },
    async shot(file, { full = true, maxHeight = 7000 } = {}) {
      if (full) {
        const h = await S.eval('Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)');
        await send('Emulation.setDeviceMetricsOverride', { width: S.vp.width, height: Math.min(maxHeight, Math.max(S.vp.height, h)), deviceScaleFactor: 1, mobile: S.vp.mobile });
        await wait(500);
      }
      const r = await send('Page.captureScreenshot', { format: 'png' });
      if (full) { await send('Emulation.setDeviceMetricsOverride', { width: S.vp.width, height: S.vp.height, deviceScaleFactor: 1, mobile: S.vp.mobile }); await wait(200); }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
    },
    close() { try { sock.close(); } catch {} chrome.kill(); },
  };
  return S;
}
module.exports = { open, wait };
