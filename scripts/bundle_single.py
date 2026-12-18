#!/usr/bin/env python3
"""Build a single-file HTML5 build for portals that only accept individual files.

Takes a built `dist/` (index.html + assets/*) and inlines the CSS, the ES module
bundle and every image/font as data URIs so the whole game ships as one index.html
(the CrazyGames uploader rejects .zip files).

v1.2: matches the asset-loader call by pattern instead of a hard-coded minified
variable name, and inlines CSS `url()` references with or without quotes.

Usage: python3 scripts/bundle_single.py [src_dir] [out_file]
"""
import base64
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, 'dist')
OUT = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else os.path.join(ROOT, 'release', 'chroma-frontier-single.html')

MIME = {'.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.jpg': 'image/jpeg', '.webp': 'image/webp'}


def data_uri(path):
    ext = os.path.splitext(path)[1].lower()
    with open(path, 'rb') as f:
        return 'data:%s;base64,%s' % (MIME[ext], base64.b64encode(f.read()).decode())


html = open(os.path.join(SRC, 'index.html'), encoding='utf-8').read()
css_name = re.search(r'href="\./assets/(index-[^"]+\.css)"', html).group(1)
js_name = re.search(r'src="\./assets/(index-[^"]+\.js)"', html).group(1)
css = open(os.path.join(SRC, 'assets', css_name), encoding='utf-8').read()
js = open(os.path.join(SRC, 'assets', js_name), encoding='utf-8').read()

# CSS: inline font/image url() references (data: URIs are already fine)
def css_url(m):
    return 'url(%s)' % data_uri(os.path.join(SRC, 'assets', os.path.basename(m.group(1).strip('"\''))))

css = re.sub(r'url\(\s*["\']?(?:\.\./assets/|\./|/assets/)([A-Za-z0-9._-]+)["\']?\s*\)', css_url, css)
leftover_css = re.findall(r'url\(\s*["\']?(?:\.\./assets/|/assets/)[^)]*\)', css)
if leftover_css:
    sys.exit('unresolved css asset references: %s' % leftover_css[:3])

# JS: asset loader map for every png in assets/ + patch the `assets/${name}.png` template
pngs = sorted(f for f in os.listdir(os.path.join(SRC, 'assets')) if f.endswith('.png'))
assets = {os.path.splitext(f)[0]: data_uri(os.path.join(SRC, 'assets', f)) for f in pngs}
asset_map = '{' + ','.join('%s:"%s"' % (k, v) for k, v in assets.items()) + '}'
js, n = re.subn(r'([A-Za-z_$][\w$]*)\.src=`assets/\$\{([A-Za-z_$][\w$]*)\}\.png`',
                r'\1.src=(window.__CF_ASSETS||{})[\2]||`assets/${\2}.png`', js)
assert n == 1, 'asset loader pattern not found (%d matches)' % n

# HTML: swap the external references for inlined versions
html = re.sub(r'  <link rel="preload" href="\./assets/[^"]+" as="font"[^>]*/>\n', '', html)
html = re.sub(r'  <script type="module" crossorigin src="\./assets/[^"]+"></script>\n', '', html)
html = re.sub(r'  <link rel="stylesheet" crossorigin href="\./assets/[^"]+">\n', '', html)
assert '<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>' in html
html = html.replace(
    '<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>',
    '<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>\n'
    '  <script>window.__CF_ASSETS=%s;</script>' % asset_map)
html = html.replace('</head>', '  <style>\n%s\n</style>\n</head>' % css)
html = html.replace('</body>', '  <script type="module">\n%s\n</script>\n</body>' % js)

for inline_png in ('logo', 'finger', 'gem'):
    uri = data_uri(os.path.join(SRC, 'assets', inline_png + '.png'))
    html = html.replace('src="./assets/%s.png"' % inline_png, 'src="%s"' % uri)

leftover = re.findall(r'(?:src|href)="\./assets/[^"]*"', html)
if leftover:
    sys.exit('unresolved asset references: %s' % leftover)
# the game must not fetch anything else besides the SDK and (v1.4) the optional Supabase leaderboard,
# which is the exact REST endpoint of the shared `leaderboards` table and nothing else on that host
LEADERBOARD_URL = 'https://waevdbksckdgdnazmtkl.supabase.co/rest/v1/leaderboards'
external = [u for u in re.findall(r'https?://[^"\'\s)`$]+', html.replace('https://sdk.crazygames.com/crazygames-sdk-v3.js', ''))
            if not u.startswith('http://www.w3.org/') and u != LEADERBOARD_URL]
if external:
    sys.exit('unexpected external references: %s' % external[:5])

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w', encoding='utf-8') as f:
    f.write(html)

print('wrote', OUT, os.path.getsize(OUT), 'bytes')
