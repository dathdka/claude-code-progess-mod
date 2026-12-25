"""Makes assets/desk: the painting and all that moves in it for the desktop app, which draws them finer than a terminal can.

    python3 tools/gen-desk.py [--small]

    castle-NN.avif               the castle at night with its first NN window groups lit
    <figure>-<kind>-<n>.avif     the frames of a figure one under the other: the n-th part of its breath, blow or fall
    pictures.json                the small pictures as base64 with where they lie in the scene, where each window group is,
                                 and how many parts each figure's frames have

Needs bun, numpy and Pillow with AVIF. Run it again after a change of tools/art or of the code that paints a figure. The figures
take some minutes: --small leaves them as they are.
"""
import base64
import importlib.util
import io
import json
import math
import os
import subprocess
import sys
import tempfile
from multiprocessing import Pool

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'assets', 'desk')
# as fine as the paintings of tools/art are; gen-desk.ts has the same number
ZOOM = 1.5
# an Svg takes 131072 characters: base64 is a third longer than the file, and the rest of the markup needs room
MAX_BYTES = 92_000
QUALITIES = (70, 64, 58, 52)


def tool(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), os.path.join(HERE, name + '.py'))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def packed(image, quality, kind='WEBP', **options):
    out = io.BytesIO()
    image.save(out, kind, quality=quality, **options)
    return out.getvalue()


def avif(image, quality):
    return packed(image, quality, 'AVIF', speed=6, max_threads=1)


def write(name, data):
    with open(os.path.join(OUT, name + '.avif'), 'wb') as file:
        file.write(data)


def castle(citadel):
    night, sunset, lit = citadel.art('night'), citadel.art('citadel'), citadel.art('windows')
    mask = citadel.windows_mask(sunset, lit)
    for n in range(len(citadel.GROUPS) + 1):
        image = citadel.faded(citadel.with_windows(night, lit, mask, citadel.GROUPS[:n]).crop(citadel.CROP).resize(citadel.SIZE, Image.LANCZOS))
        data = next(d for d in (avif(image, q) for q in range(84, 40, -4)) if len(d) <= MAX_BYTES)
        write(f'castle-{n:02d}', data)
    return citadel.sprites(sunset, lit, mask)


def figure(name):
    """The cut-out as gen-knights.py makes it, ZOOM times as large, with its margin."""
    knights = tool('gen-knights')
    spec = knights.RIG[name]
    cut = knights.cut_out(os.path.join(knights.ART, spec['file']))
    if spec['flip']:
        cut = cut.transpose(Image.FLIP_LEFT_RIGHT)
    width, height, margin = round(cut.width * spec['height'] / cut.height), spec['height'], round(knights.MARGIN * ZOOM)
    fine = np.array(cut.resize((round(width * ZOOM), round(height * ZOOM)), Image.LANCZOS), np.float32)
    fine[..., :3] *= np.array(knights.TINT)
    # rounded half up, as the mod's code does
    whole = [math.floor((side + 2 * knights.MARGIN) * ZOOM + 0.5) for side in (height, width)]
    picture = np.zeros((*whole, 4), np.uint8)
    part = picture[margin:margin + fine.shape[0], margin:margin + fine.shape[1]]
    part[:] = fine.clip(0, 255).astype(np.uint8)[:part.shape[0], :part.shape[1]]
    return name, picture.tobytes()


def sheet(job):
    """One figure's frames in as few parts as fit."""
    raw, p = job
    with open(os.path.join(raw, p['name'] + '.rgba'), 'rb') as file:
        image = Image.frombytes('RGBA', (p['width'], p['height'] * p['frames']), file.read())
    count = max(1, math.ceil(len(avif(image, QUALITIES[0])) / MAX_BYTES))
    ends = [round(p['frames'] * i / count) for i in range(count + 1)]
    for i in range(count):
        part = image.crop((0, ends[i] * p['height'], p['width'], ends[i + 1] * p['height']))
        data = next(d for d in (avif(part, q) for q in QUALITIES) if len(d) <= MAX_BYTES)
        write(f"{p['name']}-{i}", data)
    return p['name'], count


def main():
    is_small = '--small' in sys.argv
    os.makedirs(OUT, exist_ok=True)
    table = os.path.join(OUT, 'pictures.json')
    small = {'houses': [], 'fires': [], 'windows': [], 'sheets': {}}
    if is_small:
        with open(table) as file:
            small['sheets'] = json.load(file)['sheets']
    else:
        for old in os.listdir(OUT):
            os.remove(os.path.join(OUT, old))
    citadel = tool('gen-citadel')
    citadel.SCALE *= ZOOM
    citadel.SIZE = tuple(round(v * ZOOM) for v in citadel.SIZE)
    for kind, _, x, y, image in castle(citadel):
        webp = base64.b64encode(packed(image, 88, alpha_quality=90, method=6)).decode()
        small[('houses', 'fires', 'windows')[kind]].append({'webp': webp, **{k: round(v / ZOOM, 2) for k, v in (('x', x), ('y', y), ('width', image.width), ('height', image.height))}})
    with tempfile.TemporaryDirectory() as raw, Pool(4) as pool:
        if not is_small:
            for name, data in pool.map(figure, tool('gen-knights').RIG):
                with open(os.path.join(raw, name + '.figure'), 'wb') as file:
                    file.write(data)
        subprocess.run(['bun', os.path.join(HERE, 'gen-desk.ts'), raw, *(['--small'] if is_small else [])], check=True)
        with open(os.path.join(raw, 'list.json')) as file:
            pictures = json.load(file)
        for p in pictures:
            if p['group'] == 'sheet':
                continue
            with open(os.path.join(raw, p['name'] + '.rgba'), 'rb') as file:
                image = Image.frombytes('RGBA', (p['width'], p['height']), file.read())
            # four fireworks go into one Svg
            quality, alpha = (60, 45) if p['group'] == 'bursts' else (85, 80)
            webp = base64.b64encode(packed(image, quality, alpha_quality=alpha, method=6)).decode()
            small.setdefault(p['group'], []).append({'webp': webp, 'width': p['width'], 'height': p['height']} if p['group'] == 'titles' else webp)
        with open(os.path.join(raw, 'targets.json')) as file:
            small['targets'] = json.load(file)
        for name, count in pool.imap(sheet, [(raw, p) for p in pictures if p['group'] == 'sheet']):
            small['sheets'][name] = count
            print(name, count, flush=True)
    with open(table, 'w') as file:
        json.dump(small, file, separators=(',', ':'))
    print({k: len(json.dumps(v)) for k, v in small.items()}, sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)))


if __name__ == '__main__':
    main()
