#!/usr/bin/env python3
"""Lossless-structure VRM optimizer: re-lays out the GLB buffer and downsizes oversized PNG textures.
Geometry, skins, morph targets, VRM extension JSON and every texture index are untouched.
Usage: optimize-vrm.py in.vrm out.vrm [--max-tex 1024] [--thumb 256]"""
import struct, json, io, sys
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
MAX = int(sys.argv[sys.argv.index('--max-tex') + 1]) if '--max-tex' in sys.argv else 1024
THUMB = int(sys.argv[sys.argv.index('--thumb') + 1]) if '--thumb' in sys.argv else 256

d = open(src, 'rb').read()
assert d[:4] == b'glTF'
jl = struct.unpack('<I', d[12:16])[0]
j = json.loads(d[20:20 + jl])
off = 20 + jl
bl = struct.unpack('<I', d[off:off + 4])[0]
bin0 = off + 8
binary = d[bin0:bin0 + bl]
bvs = j['bufferViews']
thumb_tex = j['extensions']['VRM']['meta'].get('texture', -1)
img_by_bv = {}
for ti, t in enumerate(j['textures']):
    img_by_bv.setdefault(j['images'][t['source']]['bufferView'], []).append(ti)
thumb_bv = j['images'][j['textures'][thumb_tex]['source']]['bufferView'] if thumb_tex >= 0 else None

report = []
new = {}
for im in j['images']:
    i = im['bufferView']
    b = bvs[i]
    raw = binary[b.get('byteOffset', 0):b.get('byteOffset', 0) + b['byteLength']]
    img = Image.open(io.BytesIO(raw))
    limit = THUMB if i == thumb_bv else MAX
    w, h = img.size
    if max(w, h) > limit:
        s = limit / max(w, h)
        img = img.resize((max(1, round(w * s)), max(1, round(h * s))), Image.LANCZOS)
    out = io.BytesIO()
    img.save(out, 'PNG', optimize=True)
    data = out.getvalue()
    if len(data) >= len(raw) and img.size == (w, h):
        data = raw  # never make a texture larger
    new[i] = data
    report.append((im.get('name'), (w, h), img.size, len(raw), len(data)))

parts, pos = [], 0
for i, b in enumerate(bvs):
    data = new.get(i, binary[b.get('byteOffset', 0):b.get('byteOffset', 0) + b['byteLength']])
    pad = (-pos) % 4
    parts.append(b'\0' * pad); pos += pad
    b['byteOffset'] = pos; b['byteLength'] = len(data)
    parts.append(data); pos += len(data)
pad = (-pos) % 4
parts.append(b'\0' * pad); pos += pad
newbin = b''.join(parts)
j['buffers'][0]['byteLength'] = len(newbin)
js = json.dumps(j, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
js += b' ' * ((-len(js)) % 4)
total = 12 + 8 + len(js) + 8 + len(newbin)
out = struct.pack('<4sII', b'glTF', 2, total) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(newbin), b'BIN\0') + newbin
open(dst, 'wb').write(out)
for r in report:
    if r[3] != r[4]: print(f'{str(r[0]):32} {r[1]} -> {r[2]}  {r[3]:>8} -> {r[4]:>8}')
print(f'file {len(d)} -> {len(out)} bytes ({100*(1-len(out)/len(d)):.1f}% smaller)')
