# Navegador (Chromium): las 6 vistas a 1366 px y 375 px con Admin General,
# y el bloqueo para Supervisor. Usa los datos que dejó v_api.js.
import os
from playwright.sync_api import sync_playwright
BASE = os.environ.get('BASE', 'http://localhost:3998')
OUT = os.environ.get('OUT_DIR', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'salida'))
PASSWORD = os.environ.get('TEST_PASSWORD', 'PruebaSegura2026')
os.makedirs(OUT, exist_ok=True)
VISTAS = ['resumen', 'diarias', 'importar', 'costos', 'recetas', 'metodo']
pasa = falla = 0
def ok(c, m, x=''):
    global pasa, falla
    if c: pasa += 1; print('PASA ', m)
    else: falla += 1; print('FALLA', m, x)
def sesion(p, user, w, h):
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': w, 'height': h}); pg = ctx.new_page()
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/login.html'); pg.fill('#username', user); pg.fill('#password', PASSWORD)
    pg.click('button[type=submit]'); pg.wait_for_url('**/board.html'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(1000)
    errs.clear()  # el 401 de /api/me en la pantalla de login es previo al ingreso
    return b, pg, errs
with sync_playwright() as p:
    for (w, h, tag) in [(1366, 860, 'escritorio'), (375, 812, 'celular')]:
        b, pg, errs = sesion(p, 't_admin_general', w, h)
        ok(pg.evaluate("!!document.querySelector('a[href*=\"concesiones.html\"]')"), f'{tag}: admin ve Concesiones en el menú')
        for v in VISTAS:
            pg.goto(f'{BASE}/concesiones.html?vista={v}'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(1200)
            txt = pg.inner_text('#concView')
            sw = pg.evaluate('document.documentElement.scrollWidth'); cw = pg.evaluate('document.documentElement.clientWidth')
            ok('Cargando' not in txt and len(txt) > 20, f'{tag}: vista {v} carga contenido')
            ok(sw <= cw + 1, f'{tag}: vista {v} sin desplazamiento horizontal de la página', f'{sw}>{cw}')
            pg.screenshot(path=os.path.join(OUT, f'{tag}-{v}.png'), full_page=False)
        ok(not errs, f'{tag}: sin errores de consola', errs[:3])
        b.close()
    b, pg, errs = sesion(p, 't_supervisor', 1366, 860)
    # Ronda C8: el Supervisor ve Concesiones, pero solo Importar y Justificaciones.
    hrefs = pg.evaluate("[...document.querySelectorAll('a[href*=\"concesiones.html\"]')].map(a => a.getAttribute('href'))")
    ok(sorted(hrefs) == ['/concesiones.html?vista=importar', '/concesiones.html?vista=justificaciones'], 'supervisor: en el menú de Concesiones solo Importar y Justificaciones', hrefs)
    pg.goto(BASE + '/concesiones.html?vista=resumen'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(500)
    ok('vista=importar' in pg.url and 'Pérdida' not in pg.inner_text('body'), 'supervisor: entrando por URL al Resumen no ve datos (lo lleva a Importar)', pg.url)
    print('url supervisor:', pg.url)
    b.close()
print(f'TOTAL: {pasa} PASA, {falla} FALLA')
