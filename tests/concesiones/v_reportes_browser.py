# Ronda C7: pestaña Reportes en el navegador (Chromium), a 1366 px y a
# 375 px, con Admin General. Usa los datos que cargó v_reportes.js
# (003 Salsipuedes y 004 Alta Gracia, septiembre de 2026).
import os
from playwright.sync_api import sync_playwright
BASE = os.environ.get('BASE', 'http://localhost:3998')
OUT = os.environ.get('OUT_DIR', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'salida'))
PASSWORD = os.environ.get('TEST_PASSWORD', 'PruebaSegura2026')
os.makedirs(OUT, exist_ok=True)
pasa = falla = 0
def ok(c, m, x=''):
    global pasa, falla
    if c: pasa += 1; print('PASA ', m)
    else: falla += 1; print('FALLA', m, x)
def sesion(p, user, w, h):
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': w, 'height': h}, accept_downloads=True); pg = ctx.new_page()
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/login.html'); pg.fill('#username', user); pg.fill('#password', PASSWORD)
    pg.click('button[type=submit]'); pg.wait_for_url('**/board.html'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(800)
    errs.clear()
    return b, pg, errs
def ir(pg, r):
    pg.goto(f'{BASE}/concesiones.html?vista=reportes&r={r}'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(900)
def fecha(pg, sel, valor):
    pg.evaluate("([s, v]) => { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }", [sel, valor])
    pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(700)
def sin_scroll(pg):
    return pg.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1')

with sync_playwright() as p:
    for (w, h, tag) in [(1366, 860, 'escritorio'), (375, 812, 'celular')]:
        b, pg, errs = sesion(p, 't_admin_general', w, h)
        # Menú y pestaña
        ok(pg.evaluate("!!document.querySelector('a[href=\"/concesiones.html?vista=reportes\"]')"), f'{tag}: "Reportes" en el menú de Concesiones')
        # ---- R1 ----
        ir(pg, 'stock')
        ok(pg.locator('#concTabs a.active').inner_text().strip() == 'Reportes' and pg.locator('.cc-subtabs a.active').inner_text().strip() == 'Stock del día', f'{tag}: pestaña Reportes > Stock del día activa')
        fecha(pg, '#ccRFecha', '2026-09-02')
        pg.select_option('#ccRDato', 'diferencia'); pg.wait_for_timeout(400)
        fila = pg.locator('tr', has_text='GASEOSA 500').first.inner_text()
        ok('-4' in fila and 'aj.' in fila, f'{tag}: R1 diferencia vigente de TB1 (-4, ajustado)', fila)
        fila = pg.locator('tr', has_text='(INSUMO) SAL').first.inner_text()
        ok('s/c' in fila and 'con s/c' in fila, f'{tag}: R1 TI4 "s/c" y fila marcada', fila)
        ok(sin_scroll(pg), f'{tag}: R1 sin desplazamiento horizontal de la página')
        pg.select_option('#ccRDato', 'stock'); pg.wait_for_timeout(400)
        fila = pg.locator('tr', has_text='(INSUMO) SAL').first.inner_text()
        ok('3' in fila and 's/c' not in fila, f'{tag}: R1 en modo Stock, TI4 sin contar muestra su stock (3) sin "s/c"', fila)
        pg.select_option('#ccRDato', 'diferencia'); pg.wait_for_timeout(400)
        pg.screenshot(path=os.path.join(OUT, f'c7-{tag}-stock.png'), full_page=True)
        # quitar una sucursal: la columna desaparece
        cols_antes = pg.locator('.cc-table thead th').count()
        pg.locator('[data-rsuc]', has_text='Alta Gracia').click(); pg.wait_for_timeout(400)
        ok(pg.locator('.cc-table thead th').count() == cols_antes - 1, f'{tag}: R1 quitar una sucursal saca su columna')
        pg.locator('[data-rsuc="todas"]').click(); pg.wait_for_timeout(400)
        with pg.expect_download() as dl:
            pg.locator('[data-export="reporte"]').click()
        ok(dl.value.suggested_filename == 'stock_del_dia_2026-09-02.xlsx', f'{tag}: R1 descarga el Excel', dl.value.suggested_filename)
        # ---- R2 y R3 (período 01/09 al 30/09) ----
        ir(pg, 'insumos')
        fecha(pg, '#ccDesde', '2026-09-01'); fecha(pg, '#ccHasta', '2026-09-30')
        txt = pg.inner_text('#concView')
        ok('BALDE GRANDE' in txt and 'Recetas incompletas' in txt and 'Ciclo en recetas' in txt, f'{tag}: R2 muestra consumo, incompletas y el aviso de ciclo')
        tal = pg.locator('.card-panel', has_text='Se venden tal cual').inner_text(); sin = pg.locator('.card-panel', has=pg.locator('h2', has_text='Sin receta')).inner_text()
        ok('AGUA' in tal and 'CHOCOLATE' not in tal and 'CHOCOLATE' in sin and 'AGUA' not in sin, f'{tag}: R2 separa "Se venden tal cual" (AGUA) de "Sin receta" (CHOCOLATE)')
        ok(sin_scroll(pg), f'{tag}: R2 sin desplazamiento horizontal de la página')
        pg.screenshot(path=os.path.join(OUT, f'c7-{tag}-insumos.png'), full_page=True)
        ir(pg, 'composicion')
        txt = pg.inner_text('#concView')
        ok('POCHOCLO' in txt and 'Venta perdida' in txt and 'Por producto' in txt, f'{tag}: R3 muestra grupos y venta perdida')
        ok(sin_scroll(pg), f'{tag}: R3 sin desplazamiento horizontal de la página')
        pg.screenshot(path=os.path.join(OUT, f'c7-{tag}-composicion.png'), full_page=True)
        # ---- R4 ----
        ir(pg, 'rendimiento')
        fecha(pg, '#ccADesde', '2026-08-01'); fecha(pg, '#ccAHasta', '2026-08-31'); fecha(pg, '#ccBDesde', '2026-09-01'); fecha(pg, '#ccBHasta', '2026-09-30')
        txt = pg.inner_text('#concView')
        ok('Insumos (a costo)' in txt and 'GASEOSA 500' in txt and 'AGUA' in txt, f'{tag}: R4 muestra totales e ítems')
        ok(sin_scroll(pg), f'{tag}: R4 sin desplazamiento horizontal de la página')
        pg.screenshot(path=os.path.join(OUT, f'c7-{tag}-rendimiento.png'), full_page=True)
        pg.locator('[data-rquick="mes"]').click(); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(700)
        a = pg.input_value('#ccADesde'); bb = pg.input_value('#ccBDesde')
        ok(a < bb and a[8:] == '01' and bb[8:] == '01', f'{tag}: R4 atajo "mes actual vs. anterior"', (a, bb))
        ok(not errs, f'{tag}: sin errores de consola', errs[:3])
        b.close()
print(f'TOTAL: {pasa} PASA, {falla} FALLA')
