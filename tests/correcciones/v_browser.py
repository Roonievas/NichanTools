# Navegador (Chromium): aviso de "Desactivar" en Administración, botones de
# carga de Controles por rol, Procedimientos por Staff (375 px) y el filtro
# "Persona" de Objetivos. Corre después de v_api.js (usa sus datos).
import os
from playwright.sync_api import sync_playwright
BASE = os.environ.get('BASE', 'http://localhost:3997')
OUT = os.environ.get('OUT_DIR', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'salida'))
PASSWORD = os.environ.get('TEST_PASSWORD', 'PruebaSegura2026')
os.makedirs(OUT, exist_ok=True)
pasa = falla = 0
def ok(c, m, x=''):
    global pasa, falla
    if c: pasa += 1; print('PASA ', m)
    else: falla += 1; print('FALLA', m, x)
def sesion(p, user, w=1366, h=860):
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': w, 'height': h}); pg = ctx.new_page()
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/login.html'); pg.fill('#username', user); pg.fill('#password', PASSWORD)
    pg.click('button[type=submit]'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(1000)
    errs.clear()
    return b, pg, errs
def eliminar(pg, nombre_busqueda):
    pg.fill('#userSearchInput', nombre_busqueda); pg.wait_for_timeout(400)
    pg.locator('.deleteUserBtn').first.click()
    pg.locator('.confirm-dialog [data-act="ok"]').click()  # "Eliminar usuario"
    pg.wait_for_timeout(1200)

with sync_playwright() as p:
    # ---- Punto 1: Administración > Usuarios ----
    b, pg, errs = sesion(p, 't_admin_general')
    pg.goto(BASE + '/admin.html'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(800)
    eliminar(pg, 'EJ_CON_RUTINA')
    dlg = pg.locator('.confirm-dialog')
    txt = dlg.inner_text() if dlg.count() else ''
    ok('No se puede eliminar' in txt and 'desactivalo' in txt, 'con historial: aviso con el motivo', txt)
    ok(dlg.locator('[data-act="ok"]').inner_text().strip() == 'Desactivar' if dlg.count() else False, 'el aviso ofrece el botón Desactivar')
    pg.screenshot(path=os.path.join(OUT, 'p1-aviso-desactivar.png'))
    dlg.locator('[data-act="ok"]').click(); pg.wait_for_timeout(1200)
    fila = pg.locator('#usersTable tbody tr, tbody tr').filter(has_text='EJ_CON_RUTINA').first.inner_text()
    ok('Inactivo' in fila, 'al tocar Desactivar el usuario queda Inactivo', fila)
    eliminar(pg, 'EJ_SIN_NADA_2')
    pg.fill('#userSearchInput', 'EJ_SIN_NADA_2'); pg.wait_for_timeout(400)
    ok(pg.locator('.deleteUserBtn').count() == 0, 'sin historial: se elimina desde la pantalla')
    ok(not any('500' in e for e in errs), 'sin errores 500 en consola', errs[:3])
    # ---- Pendiente 2: filtro "Persona" de Objetivos ----
    pg.goto(BASE + '/objetivos.html'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(900)
    pg.evaluate("() => { const s = document.getElementById('fRole'); s.value = 'staff_operaciones'; s.dispatchEvent(new Event('change')); }")
    pg.wait_for_timeout(300)
    opciones = pg.locator('#fUser option').all_inner_texts()
    ok('EJ EJ_CON_RANKING (inactivo)' in opciones and 'EJ EJ_CON_RANKING' not in opciones, 'Objetivos > Persona: el desactivado aparece con "(inactivo)"', opciones)
    ok('EJ EJ_PARA_FK' in opciones and 'EJ EJ_PARA_FK (inactivo)' not in opciones, 'Objetivos > Persona: un activo aparece sin la marca', opciones)
    b.close()

    # ---- Punto 2: Controles ----
    for role, debe in [('t_supervisor', False), ('t_gerente_operaciones', True)]:
        b, pg, errs = sesion(p, role)
        for key in ['matafuegos', 'handys', 'maquinarias', 'luces']:
            pg.goto(f'{BASE}/controles.html?control={key}'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(900)
            vis = pg.locator('#newBtn').is_visible() or pg.locator('#rondaBtn').is_visible()
            ok(vis == debe, f'{role[2:]} en {key}: botones de carga {"visibles" if debe else "ocultos"}')
            if not debe:
                ok(pg.locator('#ctlSection').is_visible() and pg.locator('#filtersBtn').is_visible(), f'{role[2:]} en {key}: ve el listado y los filtros')
        if not debe: pg.screenshot(path=os.path.join(OUT, 'p2-supervisor-luces.png'))
        ok(not errs, f'{role[2:]}: sin errores de consola en Controles', errs[:3])
        b.close()

    # ---- Punto 3: Procedimientos ----
    for role, area in [('t_staff_mantenimiento', 'Mantenimiento'), ('t_staff_operaciones', 'Operaciones')]:
        b, pg, errs = sesion(p, role, 375, 812)
        pg.goto(BASE + '/procedimientos.html'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(900)
        body = pg.inner_text('.container')
        otros = [a for a in ['OPERACIONES', 'MANTENIMIENTO', 'RRHH'] if a.lower() != area.lower()]
        ok(f'Manual {area.upper()}' in body and not any(f'Manual {o}' in body for o in otros), f'{role[2:]}: la pantalla muestra solo el manual de {area}', body[:300])
        pg.screenshot(path=os.path.join(OUT, f'p3-{role[2:]}.png'))
        ok(not errs, f'{role[2:]}: sin errores de consola', errs[:3])
        b.close()
print(f'TOTAL: {pasa} PASA, {falla} FALLA')
