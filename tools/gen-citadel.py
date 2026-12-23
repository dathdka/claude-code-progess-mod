"""Generates assets/citadel/NN.png: the painted citadel with its first NN window groups lit, and scene.bin: the same pixels for the mod to paint on.

    python3 tools/gen-citadel.py [--preview out.png]

The source painting is tools/art/citadel.webp. Coordinates below are pixels of that file.
"""
import os
import struct
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = os.path.join(HERE, 'art', 'citadel.webp')
OUT = os.path.join(HERE, '..', 'assets', 'citadel')
# 5:2 crop that centres the castle and the tree
CROP = (215, 0, 1515, 520)
SIZE = (1040, 416)
COLORS = 256
SUPERSAMPLE = 4
LIGHT = (255, 226, 140)
HALO = (255, 150, 40)
# the pane's card colour (COLORS.card in hooks/style.ts): the bottom of the painting fades into it
CARD = (23, 29, 39)
FADE_SHARE = 0.3
FADE_CURVE = 1.6
# light left on the brightest stone inside a lancet, 0-255
MULLION = 90
# a pixel this much lighter than in the frame before belongs to the newly lit windows; less is the dither
LIT_STEP = 4
# lancets (x0, y0, x1, y1) per window group, in the order they light up; the gate comes last
GROUPS = [
    [(661, 328, 664, 339), (737, 323, 741, 333), (871, 346, 875, 355), (951, 347, 955, 356)],
    [(686, 226, 690, 241), (692, 225, 695, 240), (686, 250, 689, 261), (691, 250, 694, 260)],
    [(1006, 263, 1010, 277), (1011, 262, 1015, 276), (1024, 263, 1028, 276), (1030, 263, 1033, 276)],
    [(718, 268, 729, 295)],
    [(945, 308, 948, 317), (952, 308, 956, 317), (960, 308, 963, 317), (966, 307, 970, 317)],
    [(794, 285, 799, 298), (805, 285, 811, 297), (817, 284, 820, 297)],
    [(740, 275, 745, 296), (751, 276, 755, 297)],
    [(817, 323, 828, 350)],
    [(762, 278, 767, 299), (773, 279, 776, 300)],
    [(762, 236, 766, 249), (774, 234, 780, 250)],
    [(768, 173, 773, 199), (776, 172, 782, 198)],
    [(794, 173, 799, 202), (801, 175, 806, 203)],
    [(866, 248, 881, 291)],
    [(770, 139, 775, 158), (778, 138, 783, 157)],
    [(793, 137, 798, 158), (800, 140, 804, 158)],
    [(901, 374, 920, 411)],
]


def lancet_mask(size, groups):
    """Pointed-arch shapes of every lancet, anti-aliased."""
    k = SUPERSAMPLE
    mask = Image.new('L', (size[0] * k, size[1] * k), 0)
    draw = ImageDraw.Draw(mask)
    for x0, y0, x1, y1 in (lancet for group in groups for lancet in group):
        x0, x1, y0, y1 = x0 - CROP[0], x1 - CROP[0], y0 - CROP[1], y1 - CROP[1]
        shoulder = y0 + min((x1 - x0) * 0.9, (y1 - y0) * 0.4)
        shape = [(x0, y1), (x0, shoulder), ((x0 + x1) / 2, y0), (x1, shoulder), (x1, y1)]
        draw.polygon([(x * k, y * k) for x, y in shape], fill=255)
    return mask.resize(size, Image.LANCZOS)


def glass_mask(base, groups):
    """How strongly each pixel of the lancets shines: full on the dark glass, faint on the lighter mullions of the same lancet."""
    grey = base.convert('L')
    glass = Image.new('L', base.size, 0)
    for x0, y0, x1, y1 in (lancet for group in groups for lancet in group):
        box = (x0 - CROP[0] - 1, y0 - CROP[1] - 1, x1 - CROP[0] + 1, y1 - CROP[1] + 1)
        part = grey.crop(box)
        low, high = part.getextrema()
        span = max(1, high - low)
        glass.paste(part.point(lambda v: int(255 - (255 - MULLION) * max(0.0, (v - low) / span - 0.35) / 0.65)), box)
    return glass


def light(base, groups):
    """The painting with `groups` lit: glass keeps the painted mullions, plus a warm halo on the stone."""
    if not groups:
        return base
    mask = lancet_mask(base.size, groups)
    glass = glass_mask(base, groups)
    out = base
    for radius, gain in ((14, 1.5), (5, 1.3)):
        halo = mask.filter(ImageFilter.GaussianBlur(radius)).point(lambda v, g=gain: min(255, int(v * g)))
        tint = Image.composite(Image.new('RGB', base.size, HALO), Image.new('RGB', base.size, 0), halo)
        out = ImageChops.screen(out, tint)
    return Image.composite(Image.new('RGB', base.size, LIGHT), out, ImageChops.multiply(mask, glass))


def faded(image):
    """The image with its bottom rows fading into the card, the last one all card."""
    rows = int(image.height * FADE_SHARE)
    mask = Image.new('L', image.size, 0)
    draw = ImageDraw.Draw(mask)
    for i in range(rows):
        y = image.height - rows + i
        draw.line((0, y, image.width, y), fill=int(255 * (i / (rows - 1)) ** FADE_CURVE))
    return Image.composite(Image.new('RGB', image.size, CARD), image, mask)


def frames():
    base = Image.open(SOURCE).convert('RGB').crop(CROP)
    return [faded(light(base, GROUPS[:n]).resize(SIZE, Image.LANCZOS)) for n in range(len(GROUPS) + 1)]


def quantized(images):
    """One palette for all frames, from the dark and the fully lit one, so nothing shifts between them."""
    sheet = Image.new('RGB', (SIZE[0], SIZE[1] * 2))
    sheet.paste(images[0], (0, 0))
    sheet.paste(images[-1], (0, SIZE[1]))
    palette = sheet.quantize(COLORS, method=Image.Quantize.MEDIANCUT)
    return [image.quantize(palette=palette, dither=Image.Dither.FLOYDSTEINBERG) for image in images]


def scene_bytes(painted, images):
    """The palette (256 rgb), the dark frame's palette indexes, then per window group the pixels it changes: u32 run count, per run u32 offset and u8 length, and the runs' indexes."""
    out = [bytes(images[0].getpalette()[:COLORS * 3]), images[0].tobytes()]
    for before, after, image in zip(painted, painted[1:], images[1:]):
        channels = ImageChops.difference(before, after).split()
        changed = ImageChops.lighter(ImageChops.lighter(channels[0], channels[1]), channels[2]).point(lambda v: 255 if v > LIT_STEP else 0).tobytes()
        pixels, runs, at = image.tobytes(), [], changed.find(b'\xff')
        while at >= 0:
            end = changed.find(b'\x00', at)
            end = min(len(changed) if end < 0 else end, at + 255)
            runs.append((at, end - at))
            at = changed.find(b'\xff', end)
        out += [struct.pack('<I', len(runs)), *(struct.pack('<IB', *run) for run in runs), *(pixels[a:a + n] for a, n in runs)]
    return b''.join(out)


def main():
    painted = frames()
    images = quantized(painted)
    os.makedirs(OUT, exist_ok=True)
    for n, image in enumerate(images):
        image.save(os.path.join(OUT, f'{n:02d}.png'), optimize=True)
    with open(os.path.join(OUT, 'scene.bin'), 'wb') as file:
        file.write(scene_bytes(painted, images))
    if '--preview' in sys.argv:
        shown = [images[n].convert('RGB') for n in (0, 8, 16)]
        sheet = Image.new('RGB', (SIZE[0], SIZE[1] * 3 + 20), CARD)
        for i, image in enumerate(shown):
            sheet.paste(image, (0, i * (SIZE[1] + 10)))
        sheet.save(sys.argv[sys.argv.index('--preview') + 1])


if __name__ == '__main__':
    main()
