# Ronda C8 en el navegador (Chromium): Supervisor importa/justifica con foto,
# Gerente de la sucursal aprueba y ve la foto, Admin ve el efecto en el
# Resumen, las marcas de Diferencias diarias y la pantalla de Motivos.
# Usa los usuarios y datos que dejó v_justificaciones.js (Salsipuedes,
# septiembre de 2026).
import os, json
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
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': w, 'height': h}); pg = ctx.new_page()
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/login.html'); pg.fill('#username', user); pg.fill('#password', PASSWORD)
    pg.click('button[type=submit]'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(1000)
    errs.clear()
    return b, pg, errs
def ir(pg, vista):
    pg.goto(f'{BASE}/concesiones.html?vista={vista}'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(900)
def sin_scroll(pg):
    return pg.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1')

with sync_playwright() as p:
    # Una foto de verdad (PNG) para el formulario: la pantalla la comprime a JPEG.
    b0 = p.chromium.launch(); pg0 = b0.new_page(viewport={'width': 640, 'height': 480})
    pg0.set_content('<body style="margin:0;background:linear-gradient(45deg,#c33,#36c)"><h1 style="color:#fff;padding:40px">Foto de prueba</h1></body>')
    FOTO = os.path.join(OUT, 'foto-prueba.png'); pg0.screenshot(path=FOTO); b0.close()

    for (w, h, tag, cod, cant) in [(1366, 860, 'escritorio', 'TB1', '1'), (375, 812, 'celular', 'TB1', '1')]:
        b, pg, errs = sesion(p, 'j_sup_ss', w, h)
        hrefs = pg.evaluate("[...document.querySelectorAll('a[href*=\"concesiones.html\"]')].map(a => a.getAttribute('href'))")
        ok(sorted(hrefs) == ['/concesiones.html?vista=importar', '/concesiones.html?vista=justificaciones'], f'{tag}: supervisor ve solo Importar y Justificaciones en el menú', hrefs)
        ir(pg, 'importar')
        tabs = pg.locator('#concTabs a').all_inner_texts()
        ok([t.strip() for t in tabs] == ['Importar reportes', 'Justificaciones'], f'{tag}: pestañas del supervisor', tabs)
        ok('Subí el conteo diario' in pg.inner_text('#concView') and 'Papelera' not in pg.inner_text('#concView'), f'{tag}: Importar del supervisor: solo el conteo, sin papelera ni ventas')
        sid = pg.evaluate("document.querySelector('#ccJSuc option:nth-child(2)').value")
        pg.select_option('#ccJSuc', sid); pg.wait_for_timeout(300)
        pg.select_option('#ccJFecha', '2026-09-02'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(600)
        fila = pg.locator('tr', has_text='GASEOSA 500').first
        ok(fila.locator('[data-justificar]').count() == 1, f'{tag}: el conteo del 02/09 lista TB1 con "Justificar"')
        fila.locator('[data-justificar]').click(); pg.wait_for_timeout(300)
        pg.select_option('#ccJMot', label='Evento'); pg.fill('#ccJCant', cant); pg.fill('#ccJCom', f'prueba {tag}')
        pg.locator('.modal [data-jd="save"]').click(); pg.wait_for_timeout(400)
        ok('foto' in pg.inner_text('#ccJErr').lower(), f'{tag}: sin foto no deja guardar')
        pg.set_input_files('#ccJFoto', FOTO); pg.wait_for_timeout(1200)
        ok(pg.locator('#ccJPrev').is_visible(), f'{tag}: se ve la vista previa de la foto (comprimida)')
        pg.screenshot(path=os.path.join(OUT, f'c8-{tag}-justificar.png'))
        pg.locator('.modal [data-jd="save"]').click(); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(900)
        ok(pg.locator('.modal').count() == 0 and 'Evento 1 · pendiente' in pg.locator('tr', has_text='GASEOSA 500').first.inner_text(), f'{tag}: justificación guardada y pendiente en la lista')
        ok(sin_scroll(pg), f'{tag}: Importar del supervisor sin desplazamiento horizontal')
        ir(pg, 'justificaciones')
        txt = pg.inner_text('#concView')
        ok('Evento' in txt and '$ a costo' not in txt and 'Aprobar' not in txt, f'{tag}: Justificaciones del supervisor: sin montos ni botón Aprobar')
        ok(sin_scroll(pg), f'{tag}: Justificaciones sin desplazamiento horizontal')
        pg.screenshot(path=os.path.join(OUT, f'c8-{tag}-justificaciones-supervisor.png'), full_page=True)
        ok(not errs, f'{tag}: supervisor sin errores de consola', errs[:3])
        b.close()

    # Gerente de la sucursal: aprueba desde la lista y ve la foto
    b, pg, errs = sesion(p, 'j_ger_ss', 1366, 860)
    hrefs = pg.evaluate("[...document.querySelectorAll('a[href*=\"concesiones.html\"]')].map(a => a.getAttribute('href'))")
    ok(hrefs == ['/concesiones.html?vista=justificaciones'], 'gerente de operaciones: en Concesiones solo Justificaciones', hrefs)
    ir(pg, 'justificaciones')
    fila = pg.locator('tr', has_text='prueba escritorio').first
    ok(fila.locator('[data-japrobar]').count() == 1, 'gerente: la pendiente tiene Aprobar y Rechazar')
    fila.locator('[data-jfoto]').click(); pg.wait_for_timeout(700)
    ok(pg.locator('.modal img').count() == 1 and pg.evaluate("document.querySelector('.modal img').naturalWidth > 0"), 'gerente: ve la foto')
    pg.locator('.modal button').click(); pg.wait_for_timeout(200)
    fila.locator('[data-japrobar]').click(); pg.wait_for_timeout(300)
    pg.locator('.confirm-dialog [data-act="ok"]').click(); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(900)
    ok('aprobada' in pg.locator('tr', has_text='prueba escritorio').first.inner_text(), 'gerente: aprueba desde la lista')
    fila = pg.locator('tr', has_text='prueba celular').first
    fila.locator('[data-jrechazar]').click(); pg.wait_for_timeout(300)
    pg.locator('.modal [data-r="si"]').click(); pg.wait_for_timeout(200)
    ok('motivo' in pg.inner_text('#ccRErr').lower(), 'gerente: rechazar pide el motivo')
    pg.fill('#ccRMot', 'no corresponde a ese día'); pg.locator('.modal [data-r="si"]').click(); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(900)
    ok('rechazada' in pg.locator('tr', has_text='prueba celular').first.inner_text(), 'gerente: rechaza con motivo')
    pg.screenshot(path=os.path.join(OUT, 'c8-escritorio-justificaciones-gerente.png'), full_page=True)
    ok(not errs, 'gerente: sin errores de consola', errs[:3])
    b.close()

    # Admin: Resumen, Diferencias diarias y Motivos
    b, pg, errs = sesion(p, 't_admin_general', 1366, 860)
    ss = pg.evaluate("fetch('/api/concesiones/meta').then(r => r.json()).then(m => m.sucursales.find(s => s.codigo === '003').id)")
    pg.evaluate("(s) => sessionStorage.setItem('cc_ui_v1', JSON.stringify({ sucursal: s, dSuc: s, desde: '2026-09-01', hasta: '2026-09-30' }))", ss)
    ir(pg, 'resumen')
    blk = pg.locator('.card-panel', has_text='Diferencias justificadas por motivo')
    ok(blk.count() == 1 and 'Error de tickeo' in blk.inner_text() and 'Sin justificar' in blk.inner_text(), 'admin: Resumen con el bloque de justificadas por motivo')
    ev = blk.locator('tr', has_text='Evento').first.inner_text()
    ok('—' in ev and '$ 0' not in ev, 'admin: un motivo sin precio de venta muestra "—" (no $ 0)', ev)
    pg.screenshot(path=os.path.join(OUT, 'c8-escritorio-resumen.png'), full_page=True)
    ir(pg, 'diarias')
    ok(pg.locator('.cc-cell.just-ok').count() >= 2 and pg.locator('.cc-cell.just-pend').count() >= 1, 'admin: Diferencias diarias marca celdas con justificación aprobada y pendiente', (pg.locator('.cc-cell.just-ok').count(), pg.locator('.cc-cell.just-pend').count()))
    pg.locator('.cc-cell.just-ok').first.click(); pg.wait_for_timeout(400)
    ok('Justificaciones' in pg.inner_text('.modal') and 'aprobada' in pg.inner_text('.modal'), 'admin: el editor muestra la justificación')
    pg.screenshot(path=os.path.join(OUT, 'c8-escritorio-diarias-editor.png'))
    pg.keyboard.press('Escape')
    ir(pg, 'motivos')
    ok(pg.locator('[data-msave]').count() == 7 and 'desactivado' in pg.inner_text('#concView'), 'admin: pantalla de Motivos (7, uno desactivado)')
    pg.screenshot(path=os.path.join(OUT, 'c8-escritorio-motivos.png'), full_page=True)
    ok(not errs, 'admin: sin errores de consola', errs[:3])
    b.close()

    b, pg, errs = sesion(p, 't_directora_operaciones', 1366, 860)
    ir(pg, 'justificaciones')
    ok(pg.locator('[data-japrobar]').count() == 0 and '$ a costo' in pg.inner_text('#concView'), 'directora: ve las justificaciones con montos, sin Aprobar')
    ok(pg.evaluate("!document.querySelector('a[href=\"/concesiones.html?vista=motivos\"]')"), 'directora: no ve Motivos')
    b.close()
print(f'TOTAL: {pasa} PASA, {falla} FALLA')
