"""Makes assets/desk: the pictures the desktop app animates, which an SVG takes as small files.

    python3 tools/gen-desk.py [--small]

Needs bun and Pillow. Run it again after a change of assets/citadel, assets/knights or the code that paints a figure. A sheet
(AVIF) holds the frames of a figure one under the other; pictures.json holds the small ones (WebP) as base64 and
where each window group is. The sheets take some minutes: --small makes pictures.json alone.
"""
import base64
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'assets', 'desk')
# an Svg takes 131072 characters: base64 is a third longer than the file, and the rest of the markup needs room
MAX_BYTES = 92_000
# a large figure rather loses a few pixels than its lines
TRIES = [(size, quality) for size in (1, 0.85, 0.72) for quality in range(80, 50, -6)]


def packed(image, quality, kind='WEBP', **options):
    out = io.BytesIO()
    image.save(out, kind, quality=quality, **options)
    return out.getvalue()


def sheet(image):
    for size, quality in TRIES:
        fitted = image if size == 1 else image.resize((round(image.width * size), round(image.height * size)), Image.LANCZOS)
        data = packed(fitted, quality, 'AVIF', speed=5)
        if len(data) <= MAX_BYTES:
            return data, size, quality
    raise SystemExit('a sheet is too large')


def main():
    is_small = '--small' in sys.argv
    if not is_small:
        shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(OUT, exist_ok=True)
    small = {}
    with tempfile.TemporaryDirectory() as raw:
        subprocess.run(['bun', os.path.join(HERE, 'gen-desk.ts'), raw], check=True)
        with open(os.path.join(raw, 'list.json')) as file:
            pictures = json.load(file)
        for p in pictures:
            with open(os.path.join(raw, p['name'] + '.rgba'), 'rb') as file:
                image = Image.frombytes('RGBA', (p['width'], p['height'] * p['frames']), file.read())
            if p['group'] != 'sheet':
                # four fireworks go into one Svg
                quality, alpha = (60, 45) if p['group'] == 'bursts' else (85, 80)
                webp = base64.b64encode(packed(image, quality, alpha_quality=alpha, method=6)).decode()
                small.setdefault(p['group'], []).append({'webp': webp, 'width': p['width'], 'height': p['height']} if p['group'] == 'titles' else webp)
                continue
            if is_small:
                continue
            data, size, quality = sheet(image)
            print(p['name'], image.size, size, quality, len(data))
            with open(os.path.join(OUT, p['name'] + '.avif'), 'wb') as file:
                file.write(data)
        with open(os.path.join(raw, 'targets.json')) as file:
            small['targets'] = json.load(file)
    with open(os.path.join(OUT, 'pictures.json'), 'w') as file:
        json.dump(small, file, separators=(',', ':'))
    print({k: len(json.dumps(v)) for k, v in small.items()})


if __name__ == '__main__':
    main()
