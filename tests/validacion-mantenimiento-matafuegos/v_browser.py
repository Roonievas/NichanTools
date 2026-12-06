# Validación en navegador (Playwright/Chromium) de los pedidos 3 y 4.
from br import *
res = []
def check(i, desc, ok, detail=''):
    res.append(bool(ok))
    print(('PASA' if ok else 'FALLA') + f' | {i} | {desc} | {detail}')

def pick(page, name):
    page.click('#maintSucursalTabs .cpk-btn'); page.click(f'.cpk-list li:has-text("{name}")'); page.wait_for_timeout(700)

with sync_playwright() as p:
    # ---------- Gerente de Mantenimiento ----------
    b, page, errs = session(p, 'gerente_mantenimiento')
    page.goto(BASE + '/mantenimiento.html'); page.wait_for_load_state('networkidle'); page.wait_for_timeout(500)
    pick(page, 'Salsipuedes')
    page.goto(BASE + '/notificaciones.html'); page.wait_for_load_state('networkidle')
    page.goto(BASE + '/mantenimiento.html'); page.wait_for_load_state('networkidle'); page.wait_for_timeout(600)
    s1 = page.locator('#maintSucursalTabs .cpk-name').inner_text()
    page.reload(); page.wait_for_load_state('networkidle'); page.wait_for_timeout(600)
    s2 = page.locator('#maintSucursalTabs .cpk-name').inner_text()
    check('A1.4-b', 'Sucursal elegida se conserva al navegar y al recargar', s1 == 'Salsipuedes' and s2 == 'Salsipuedes', f'navegar={s1} recargar={s2}')
    before = page.locator('#reportsBody tr').count()
    page.click('#newReportBtn'); page.wait_for_timeout(300)
    sel_vis = page.locator('#mSucursalField').is_visible(); fixed = page.locator('#mSucursalFixedName').inner_text(); lbl = page.locator('#mPhotoLabel').inner_text()
    check('A1.4-c', 'Nueva observación: sin selector de sucursal, muestra la elegida', (not sel_vis) and fixed == 'Salsipuedes', f'selector visible={sel_vis} fija={fixed}')
    check('A1.1-i', 'GM: etiqueta "Fotos (opcional)"', lbl == 'Fotos (opcional)', lbl)
    page.select_option('#mArea', 'Candy'); page.fill('#mDescription', 'Observación sin foto desde navegador')
    page.click('#mSaveBtn'); page.wait_for_timeout(1000)
    after = page.locator('#reportsBody tr').count()
    closed = not page.locator('#newModalBackdrop').is_visible()
    check('A1.1-j', 'GM guarda sin foto desde la pantalla (modal se cierra, aparece la fila)', closed and after == before + 1, f'filas {before}->{after}')
    first = page.locator('#reportsBody tr').first
    rowtxt = first.inner_text().replace('\n', ' ')
    check('A1.4-d', 'La nueva fila quedó en Salsipuedes, área Candy', 'Candy' in rowtxt, rowtxt[:140])
    first.click(); page.wait_for_timeout(800)
    read_txt = page.locator('#dReadIndicator').inner_text()
    check('A1.3-d', 'Detalle: la creada por GM figura como leída', 'Leída' in read_txt and 'No leída' not in read_txt, read_txt)
    has_btn = page.locator('#dEditDataBtn').count()
    check('A1.2-k', 'GM ve "Editar datos"', has_btn == 1, has_btn)
    page.click('#dEditDataBtn'); page.wait_for_timeout(300)
    page.fill('#edDescription', ''); page.click('#edSave'); page.wait_for_timeout(400)
    fe = page.locator('#edError').inner_text()
    check('A1.2-l', 'Validación en pantalla: descripción vacía', 'obligatoria' in fe, fe)
    page.fill('#edDescription', 'Descripción corregida en navegador'); page.select_option('#edArea', 'Lobby')
    page.click('#edSave'); page.wait_for_timeout(1300)
    corr = page.locator('.drawer h3:has-text("Correcciones de datos")').count()
    desc = page.locator('.drawer .desc-readonly').first.inner_text() if page.locator('.drawer .desc-readonly').count() else ''
    hist = page.locator('.drawer-section:has(h3:has-text("Correcciones de datos"))').inner_text().replace('\n', ' ') if corr else ''
    check('A1.2-m', 'Tras guardar: descripción nueva y sección "Correcciones de datos" con antes→después', corr == 1 and 'corregida en navegador' in desc and 'Candy → Lobby' in hist, hist[:200])
    page.screenshot(path=os.path.join(OUT, 'v_edit_gm.png'))
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    # Procedimientos y manuales
    page.goto(BASE + '/procedimientos.html'); page.wait_for_load_state('networkidle'); page.wait_for_timeout(300)
    menu = page.locator('.sb-link:has-text("Procedimientos")').inner_text().strip(); h1 = page.locator('.container h1').inner_text(); title = page.title()
    check('A2-a', 'Menú, título h1 y pestaña dicen "Procedimientos y manuales"', menu == 'Procedimientos y manuales' and h1 == 'Procedimientos y manuales' and title.startswith('Procedimientos y manuales'), f'menú={menu} | h1={h1} | title={title}')
    # Controles: columna fabricación y filtro
    page.goto(BASE + '/controles.html?control=matafuegos&sucursal_id=1'); page.wait_for_load_state('networkidle'); page.wait_for_timeout(700)
    row = page.locator('#ctlTable tr:has-text("V-ABC")').first.inner_text().replace('\n', ' ')
    check('A3-m', 'Tabla de matafuegos: fila V-ABC muestra POR VENCER y "Vence 01/2027"', 'Vence 01/2027' in row and 'POR VENCER' in row, row[:160])
    rsin = page.locator('#ctlTable tr:has-text("V-SINFAB")').first.inner_text().replace('\n', ' ')
    check('A3-n', 'V-SINFAB (sin fecha) no muestra vencimiento por fabricación', 'Vence' not in rsin.split('V-SINFAB')[-1][:60] or 'Vence 01/2027' not in rsin, rsin[:160])
    page.goto(BASE + '/controles.html?control=matafuegos&sucursal_id=1&estado_fabricacion=' + 'POR%20VENCER'); page.wait_for_load_state('networkidle'); page.wait_for_timeout(700)
    nums = page.locator('#ctlTable tbody tr').count()
    txt = page.locator('#ctlTable tbody').inner_text()
    check('A3-o', 'Enlace del aviso (filtro POR VENCER de fabricación) muestra solo esos equipos', nums == 5 and 'V-BC97' in txt and 'V-ABC97' not in txt and 'V-C3B' not in txt and 'V-BC\t' not in txt, f'filas={nums}')
    # Pedido 4 en pantalla (gestión)
    page.goto(BASE + '/controles.html?control=matafuegos'); page.wait_for_load_state('networkidle'); page.wait_for_timeout(600)
    page.click('#rondaBtn'); page.wait_for_timeout(500)
    if page.locator('#rondaTable tbody tr').count() == 0: page.click('#rondaAddRowBtn'); page.wait_for_timeout(200)
    opts = page.locator('#rondaTable tbody tr').first.locator('select[data-name="tipo"] option').all_inner_texts()
    check('B-h', 'GM: "Nuevo control de sucursal" ofrece solo — ABC BC A-B-C-K AK C3', opts == ['—', 'ABC', 'BC', 'A-B-C-K', 'AK', 'C3'], opts)
    page.click('#rondaCancelBtn'); page.wait_for_timeout(200)
    gm_errs = [e for e in errs if '401' not in e and '400' not in e]
    b.close()

    # ---------- Administrador General ----------
    b, page, errs2 = session(p, 'admin_general')
    page.goto(BASE + '/mantenimiento.html'); page.wait_for_load_state('networkidle'); page.wait_for_timeout(500)
    pick(page, 'Ruta 20')
    page.click('#newReportBtn'); page.wait_for_timeout(300)
    check('A1.1-k', 'Admin General: etiqueta "Fotos (opcional)"', page.locator('#mPhotoLabel').inner_text() == 'Fotos (opcional)', page.locator('#mPhotoLabel').inner_text())
    page.click('#mCancelBtn'); page.wait_for_timeout(200)
    page.locator('#reportsBody tr').first.click(); page.wait_for_timeout(700)
    check('A1.2-n', 'Admin General ve "Editar datos"', page.locator('#dEditDataBtn').count() == 1, page.locator('#dEditDataBtn').count())
    ag_errs = [e for e in errs2 if '401' not in e and '400' not in e]
    b.close()

    # ---------- Supervisor ----------
    b, page, errs3 = session(p, 'supervisor')
    page.goto(BASE + '/mantenimiento.html'); page.wait_for_load_state('networkidle'); page.wait_for_timeout(500)
    pick(page, 'Ruta 20')
    page.click('#newReportBtn'); page.wait_for_timeout(300)
    lbl = page.locator('#mPhotoLabel').inner_text()
    check('A1.1-l', 'Supervisor: etiqueta de foto obligatoria', 'obligatoria' in lbl, lbl)
    page.fill('#mDescription', 'x'); page.click('#mSaveBtn'); page.wait_for_timeout(400)
    me = page.locator('#mError').inner_text()
    check('A1.1-m', 'Supervisor sin foto: la pantalla bloquea el guardado', 'obligatoria' in me, me)
    page.click('#mCancelBtn'); page.wait_for_timeout(200)
    page.locator('#reportsBody tr').first.click(); page.wait_for_timeout(700)
    check('A1.2-o', 'Supervisor NO ve "Editar datos"', page.locator('#dEditDataBtn').count() == 0, page.locator('#dEditDataBtn').count())
    page.keyboard.press('Escape'); page.wait_for_timeout(200)
    # Correcciones 2026-12, punto 2: el Supervisor solo consulta Controles.
    # La carga se pide por API con su sesión (la pantalla ya no le muestra
    # el botón): el servidor tiene que responder 403.
    r = page.request.post(BASE + '/api/controles/matafuegos/ronda', data={'sucursal_id': 1, 'fecha': '2026-12-01', 'filas': []})
    check('B-i2', 'Supervisor: cargar un control de matafuegos responde 403', r.status == 403, r.status)
    sup_errs = [e for e in errs3 if '401' not in e and '400' not in e]
    b.close()

    # ---------- Gerente de Operaciones ----------
    # B-i (antes con Supervisor): el Supervisor ya no carga controles
    # (Correcciones 2026-12, punto 2); el Gerente de Operaciones sí.
    b, page, errs5 = session(p, 'gerente_operaciones')
    page.goto(BASE + '/controles.html?control=matafuegos'); page.wait_for_load_state('networkidle'); page.wait_for_timeout(600)
    page.click('#rondaBtn'); page.wait_for_timeout(500)
    if page.locator('#rondaTable tbody tr').count() == 0: page.click('#rondaAddRowBtn'); page.wait_for_timeout(200)
    opts = page.locator('#rondaTable tbody tr').first.locator('select[data-name="tipo"] option').all_inner_texts()
    check('B-i', 'Gerente de Operaciones: "Nuevo control de sucursal" ofrece solo — ABC BC A-B-C-K AK C3', opts == ['—', 'ABC', 'BC', 'A-B-C-K', 'AK', 'C3'], opts)
    page.click('#rondaCancelBtn'); page.wait_for_timeout(200)
    go_errs = [e for e in errs5 if '401' not in e and '400' not in e]
    b.close()

    # ---------- Celular (375 px): diálogo de edición ----------
    b, page, errs4 = session(p, 'gerente_mantenimiento', 375, 760)
    page.goto(BASE + '/mantenimiento.html'); page.wait_for_load_state('networkidle'); page.wait_for_timeout(600)
    page.locator('#reportsCards .maint-card').first.click(); page.wait_for_timeout(700)
    page.click('#dEditDataBtn'); page.wait_for_timeout(300)
    box = page.locator('.modal:has(#edTitle)').bounding_box()
    sw = page.evaluate('document.documentElement.scrollWidth')
    check('A1.2-p', 'Celular 375 px: diálogo "Editar datos" entra en pantalla sin scroll horizontal', box and box['x'] >= 0 and box['x'] + box['width'] <= 376 and sw <= 376, f'box={box} scrollWidth={sw}')
    page.screenshot(path=os.path.join(OUT, 'v_edit_mobile.png'))
    b.close()

    allerr = gm_errs + ag_errs + sup_errs + go_errs + [e for e in errs4 if '401' not in e]
    check('UI-err', 'Sin errores de JavaScript en consola', len(allerr) == 0, allerr[:5])
print('RESUMEN', f'{sum(res)}/{len(res)}')
