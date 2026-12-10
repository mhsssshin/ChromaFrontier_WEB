#!/usr/bin/env python3
"""Subsets the OFL Jua font to the glyphs the game uses (ASCII + every char in src/i18n.ts)
-> public/assets/jua.woff2 (~tens of KB instead of 2 MB). Run: npm run font"""
import os, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
chars = set(chr(c) for c in range(0x20, 0x7f))
chars |= set(open(os.path.join(ROOT, 'src', 'i18n.ts'), encoding='utf-8').read())
chars |= set('★☆·−…×✕▶⏩→←◀◆✓')
text = ''.join(sorted(c for c in chars if c >= ' '))
tmp = os.path.join(ROOT, 'scripts', '.glyphs.txt')
open(tmp, 'w', encoding='utf-8').write(text)
out = os.path.join(ROOT, 'public', 'assets', 'jua.woff2')
subprocess.check_call([sys.executable, '-m', 'fontTools.subset', os.path.join(ROOT, 'art', 'source', 'Jua-Regular.ttf'),
                       f'--text-file={tmp}', '--flavor=woff2', f'--output-file={out}', '--layout-features=*'])
os.remove(tmp)
import shutil; shutil.copy(os.path.join(ROOT, 'art', 'source', 'Jua-OFL.txt'), os.path.join(ROOT, 'public', 'assets', 'Jua-OFL.txt'))
print('font ok', os.path.getsize(out), 'bytes')
