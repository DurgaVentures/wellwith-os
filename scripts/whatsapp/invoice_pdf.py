"""Offline only. Read {sale,seller} JSON from stdin and emit a PDF to stdout."""
import base64
from html import escape
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from fontTools.ttLib import TTFont
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
FONT_DIR = Path(os.environ.get('WA_NOTO_DIR', '/usr/share/fonts/truetype/noto'))


def validated(payload):
    result = subprocess.run(['node', str(HERE / 'print-input.mjs')], input=payload,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
    if result.returncode:
        raise ValueError('Model validation failed or Functions build missing. Hold for review.')
    return json.loads(result.stdout)


def local_fonts():
    css = []
    coverage = {}
    for weight, style in [(400, 'Regular'), (700, 'Bold')]:
        coverage[weight] = set()
        for family in ('NotoSans', 'NotoSansKannada'):
            path = FONT_DIR / f'{family}-{style}.ttf'
            with TTFont(path) as font:
                coverage[weight].update(font.getBestCmap())
            data = base64.b64encode(path.read_bytes()).decode('ascii')
            css.append(f'@font-face{{font-family:{family};font-weight:{weight};'
                       f'src:url(data:font/ttf;base64,{data}) format("truetype")}}')
    return ''.join(css), coverage[400] & coverage[700]


def markup(data, fonts):
    m, seller, buyer = data['model'], data['model']['seller'], data['model']['buyer']
    esc = escape
    headers = ''.join('<th>'+esc(v)+'</th>' for v in data['columns'])
    rows = []
    for fields, row in zip(data['cells'], m['rows'], strict=True):
        values = [esc(v) for v in fields]
        values[1] += '<small>'+esc(row['sku'])+'</small>'
        rows.append('<tr>'+''.join('<td>'+v+'</td>' for v in values)+'</tr>')
    totals = ''.join(f'<div><span>{esc(k)}</span><b>{esc(v)}</b></div>' for k, v in data['totals'])
    actual = '<b>Actual sale date</b>'+esc(m['actualSaleDate']) if m['actualSaleDate'] else ''
    phone = ' · Phone: '+esc(seller['phone']) if seller['phone'] else ''
    gstin = '<b>GSTIN: '+esc(buyer['gstin'])+'</b>' if buyer['gstin'] else ''
    return f"""<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:">
<style>{fonts}
@page{{size:A4;margin:12mm 12mm 16mm}}
*{{box-sizing:border-box}} body{{margin:0;color:#202820;font:11px/1.5 NotoSans,NotoSansKannada;overflow-wrap:anywhere}}
header,footer,.totals div{{display:flex;justify-content:space-between;gap:18px}}
header{{border-bottom:2px solid #253b2d;padding-bottom:12px}}
h1,h2{{margin:0 0 6px;font-size:19px}} h2{{white-space:nowrap}} p{{margin:3px 0}}
.meta{{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin:14px 0}}
.meta b,small{{display:block;color:#485b4b}} table{{width:100%;table-layout:fixed;border-collapse:collapse;font-size:10px}}
thead{{display:table-header-group}} tr,header,.meta,.closing{{break-inside:avoid}}
th,td{{padding:7px 4px;text-align:left;vertical-align:top;border-bottom:1px solid #e1e8df}}
th{{background:#edf2ea}}th:nth-child(1){{width:5%}}th:nth-child(2){{width:26%}}
th:nth-child(3){{width:9%}}th:nth-child(4){{width:10%}}th:nth-child(6){{width:8%}}
.totals{{margin:14px 0 14px auto;width:48%}}.totals div{{padding:5px 0}}
.totals div:last-child{{border-top:1px solid #293d30;font-size:14px;font-weight:700}}
footer{{border-top:1px solid #e1e7e0;padding:12px 0}}footer div:last-child{{text-align:right}}
</style><header><div><h1>{esc(seller['legalName'])}</h1>{esc(seller['address'])}
<p>GSTIN: {esc(seller['gstin'])}{phone}</p></div><h2>{esc(m['title'])}</h2></header>
<section class="meta"><div><b>Invoice No.</b>{esc(m['invoiceNo'])}<b>Invoice date</b>{esc(m['invoiceDate'])}{actual}</div>
<div><b>Bill to</b>{esc(buyer['name'])}<br>{esc(buyer['address'])}<br>{esc(buyer['mobile'])}{gstin}
<p>Place of supply: {esc(buyer['place'])}</p></div></section>
<table><thead><tr>{headers}</tr></thead><tbody>{''.join(rows)}</tbody></table>
<section class="closing"><div class="totals">{totals}</div>
<footer><div>Payment mode: {esc(m['paymentMode'])}<br>Sales channel: {esc(m['channel'])}<br>{esc(m['footer'])}</div>
<div>For {esc(seller['legalName'])}<br><br>{esc(m['signature'])}</div></footer>
<small>{esc(m['disclaimer'])}</small></section>"""


def render(browser, payload):
    data = validated(payload)
    fonts, coverage = local_fonts()
    page = browser.new_page(locale='en-IN', timezone_id='Asia/Kolkata', service_workers='block')
    try:
        page.route('**/*', lambda route: route.abort())
        page.emulate_media(media='print')
        page.set_content(markup(data, fonts))
        page.evaluate("async()=>{await Promise.all([...document.fonts].map(f=>f.load()));await document.fonts.ready}")
        visible = page.locator('body').inner_text()
        if any(ord(c) not in coverage and c not in '\n\r\t\u200c\u200d' for c in visible):
            raise ValueError('Unsupported glyph. Hold for review.')
        # Measure at actual A4 content width, leaving room for a repeated table heading.
        page.evaluate("document.body.style.width='186mm'")
        if page.evaluate("""[...document.querySelectorAll('tr,header,.meta,.closing')].some(
            e=>e.getBoundingClientRect().height>900 || e.scrollWidth>e.clientWidth+1)"""):
            raise ValueError('Oversized invoice section. Hold for review.')
        pdf = page.pdf(format='A4', prefer_css_page_size=True, print_background=True,
                       display_header_footer=True, header_template='<span></span>',
                       footer_template='<div style="font-size:9px;width:100%;text-align:center">'
                                       '<span class="pageNumber"></span> / <span class="totalPages"></span></div>')
        # Chromium writes wall-clock metadata. Preserve object lengths and xref offsets.
        return re.sub(rb'/(CreationDate|ModDate) \(D:[0-9]{14}[^)]*\)',
                      lambda m: b' ' * len(m[0]), pdf, count=2)
    finally:
        page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('WA_CHROMIUM'))
        try:
            sys.stdout.buffer.write(render(browser, sys.stdin.buffer.read()))
        finally:
            browser.close()
