# Celular 375 px: tarjeta sin foto y diálogo "Editar datos".
from br import *
res = []
def check(i, desc, ok, detail=''):
    res.append(bool(ok)); print(('PASA' if ok else 'FALLA') + f' | {i} | {desc} | {detail}')
with sync_playwright() as p:
    b, page, errs = session(p, 'gerente_mantenimiento', 375, 760)
    page.goto(BASE + '/mantenimiento.html'); page.wait_for_load_state('networkidle'); page.wait_for_timeout(700)
    card = page.locator('#reportsCards .maint-card').first
    imgs = card.locator('img').count()
    check('A1.1-n', 'Celular: la tarjeta de una observación sin foto se muestra sin imagen rota', card.is_visible() and imgs == 0, f'visible={card.is_visible()} imgs={imgs}')
    card.click(); page.wait_for_timeout(800)
    page.click('#dEditDataBtn'); page.wait_for_timeout(300)
    box = page.locator('.modal:has(#edTitle)').bounding_box()
    sw = page.evaluate('document.documentElement.scrollWidth')
    check('A1.2-p', 'Celular 375 px: diálogo "Editar datos" entra en pantalla sin scroll horizontal', box and box['x'] >= 0 and box['x'] + box['width'] <= 376 and sw <= 376, f'x={box and round(box["x"])} ancho={box and round(box["width"])} scrollWidth={sw}')
    page.screenshot(path=os.path.join(OUT, 'v_edit_mobile.png'))
    page.click('#edCancel'); page.wait_for_timeout(200)
    b.close()
    bad = [e for e in errs if '401' not in e]
    check('UI-err-m', 'Sin errores de JavaScript en consola (celular)', not bad, bad[:5])
print('RESUMEN', f'{sum(res)}/{len(res)}')
