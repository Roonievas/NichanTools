# Helper de navegador: login + captura de errores de consola.
import sys, json, os
from playwright.sync_api import sync_playwright
BASE = os.environ.get('BASE', 'http://localhost:3999')
OUT = os.environ.get('OUT_DIR', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'salida'))
os.makedirs(OUT, exist_ok=True)
def session(p, role, width=1366, height=860):
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': width, 'height': height})
    page = ctx.new_page()
    errs = []
    page.on('console', lambda m: errs.append(f'{m.type}: {m.text}') if m.type in ('error',) else None)
    page.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
    page.goto(BASE + '/login.html')
    page.fill('#username', 't_' + role)
    page.fill('#password', os.environ.get('TEST_PASSWORD', 'PruebaSegura2026'))
    page.click('button[type=submit]')
    page.wait_for_load_state('networkidle')
    return b, page, errs
