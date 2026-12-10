#!/usr/bin/env python3
"""Packs the reused Chroma Frontier art (the author's own repo, art/source/) into
small atlases under public/assets/. Run: npm run atlas"""
import json, os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'art', 'source')
OUT = os.path.join(ROOT, 'public', 'assets')
os.makedirs(OUT, exist_ok=True)

# --- units atlas: 9 sprites at 2x (192x224, rendered from the original SVGs by
#     scripts/render_hires_art.mjs) in one row
units = ['red', 'blue', 'yellow', 'orange', 'green', 'purple', 'white', 'black', 'grey']
uw, uh = 192, 224
atlas = Image.new('RGBA', (uw * len(units), uh), (0, 0, 0, 0))
for i, n in enumerate(units):
    im = Image.open(os.path.join(SRC, 'hires', f'unit_{n}@2x.png')).convert('RGBA')
    atlas.paste(im, (i * uw, 0))
atlas.save(os.path.join(OUT, 'units.png'), optimize=True)

# --- fx atlas: each effect is a row of 64x64 frames (downscaled from 128)
fx = {'burst': 6, 'zap': 4, 'void': 6, 'splash': 5, 'holy': 6, 'ring': 5, 'sparkle': 4}
fs = 64
cols = max(fx.values())
fxa = Image.new('RGBA', (cols * fs, len(fx) * fs), (0, 0, 0, 0))
for r, (name, n) in enumerate(fx.items()):
    for c in range(n):
        im = Image.open(os.path.join(SRC, 'fx', f'{name}_{c}.png')).convert('RGBA').resize((fs, fs), Image.LANCZOS)
        fxa.paste(im, (c * fs, r * fs))
fxa.save(os.path.join(OUT, 'fx.png'), optimize=True)

# --- ui bits
Image.open(os.path.join(SRC, 'finger.png')).save(os.path.join(OUT, 'finger.png'), optimize=True)
Image.open(os.path.join(SRC, 'icon_gem.png')).resize((64, 64), Image.LANCZOS).save(os.path.join(OUT, 'gem.png'), optimize=True)
logo = Image.open(os.path.join(SRC, 'hires', 'logo_title@2x.png')).convert('RGBA')
logo.resize((768, 330), Image.LANCZOS).save(os.path.join(OUT, 'logo.png'), optimize=True)

print('atlas ok')
