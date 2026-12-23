"""Cuts the paintings of tools/art into what the pane draws, in assets/citadel:

    NN.png       the castle at night with its first NN window groups lit
    scene.bin    the same pixels, for the mod to paint on
    sprites.bin  the houses, the towers' fires and windows, and a firework, each a picture of its own; hooks/cuts.ts says where they lie

    python3 tools/gen-citadel.py [--preview out.png]

night.webp is the ground. village, windows and beacons.webp are the same castle at sunset (citadel.webp) with one thing added,
so what differs from citadel.webp is that thing. Coordinates below are pixels of those files.
"""
import os
import struct
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.join(HERE, 'art')
OUT = os.path.join(HERE, '..', 'assets', 'citadel')
CUTS = os.path.join(HERE, '..', 'hooks', 'cuts.ts')
# 5:2 crop from the first house to the last
CROP = (142, 0, 1582, 576)
SIZE = (1040, 416)
SCALE = SIZE[0] / (CROP[2] - CROP[0])
COLORS = 256
# the pane's card colour (COLORS.card in hooks/style.ts): the bottom of the painting fades into it
CARD = (23, 29, 39)
FADE_SHARE = 0.17
FADE_CURVE = 1.6
HALO = (255, 150, 40)
# a pixel this much lighter than in the frame before belongs to the newly lit windows; less is the dither
LIT_STEP = 4
# windows of the halls and the great tower per group, in the order they light up
GROUPS = [
    [(735, 322, 744, 337)],
    [(751, 322, 760, 337)],
    [(764, 328, 788, 343)],
    [(873, 303, 893, 317)],
    [(951, 306, 967, 320)],
    [(983, 293, 995, 336), (1006, 320, 1014, 334)],
    [(716, 271, 731, 299)],
    [(737, 272, 758, 299)],
    [(759, 275, 780, 302)],
    [(792, 282, 824, 301)],
    [(758, 234, 783, 253)],
    [(794, 325, 809, 355), (812, 325, 831, 355)],
    [(838, 322, 855, 355)],
    [(845, 256, 885, 295)],
    [(765, 172, 785, 203), (790, 172, 809, 203)],
    [(766, 138, 785, 161), (789, 138, 807, 161)],
]
# per tower, the ones that stand out most first: its windows, and its fire with the brazier
SEATS = [
    ([(869, 342, 878, 386)], (855, 274, 888, 326)),
    ([(949, 343, 958, 386)], (934, 278, 966, 326)),
    ([(656, 326, 667, 343)], (655, 274, 686, 312)),
    ([(1075, 351, 1084, 366)], (1058, 300, 1088, 334)),
    ([(1008, 260, 1018, 280), (1021, 260, 1036, 280)], (1002, 252, 1038, 284)),
    ([(685, 226, 698, 245), (700, 226, 713, 245)], (682, 218, 714, 246)),
    ([(1155, 354, 1164, 368)], (1138, 306, 1170, 344)),
    ([], (1090, 262, 1124, 296)),
    ([], (566, 296, 600, 328)),
]
# towers painted without a window take that of another: the seat it comes from and how far it moves
BORROWED = {7: (3, 31, -42), 8: (3, -490, -7)}
# the houses with their fences, no smoke
HOUSES = [
    (142, 354, 293, 458), (254, 372, 287, 395), (288, 357, 346, 402), (346, 382, 375, 402), (374, 393, 407, 414),
    (396, 390, 530, 473), (510, 426, 551, 450), (546, 424, 609, 471), (610, 427, 680, 481), (693, 445, 759, 488),
    (752, 452, 789, 480), (826, 404, 859, 427), (869, 411, 899, 435), (908, 425, 937, 448), (939, 438, 980, 466),
    (906, 452, 947, 480), (806, 459, 841, 484), (844, 462, 882, 488), (975, 404, 1006, 428), (1018, 412, 1049, 436),
    (1055, 418, 1093, 446), (1104, 428, 1134, 444), (1085, 437, 1117, 460), (1121, 439, 1150, 461), (1146, 430, 1189, 465),
    (1185, 440, 1214, 463), (1046, 460, 1102, 494), (1093, 462, 1172, 511), (1190, 425, 1296, 497), (1283, 400, 1339, 444),
    (1337, 390, 1369, 418), (1324, 415, 1438, 488), (1394, 357, 1437, 386), (1446, 338, 1505, 380), (1512, 352, 1552, 377),
    (1467, 381, 1582, 465),
]
# houses that begin above this row stand against the sky
SKYLINE = 401
# sunset to moonlight
NIGHT_TINT = (0.52, 0.6, 0.86)
# how far the light of a cottage's windows reaches, and how strong it is
COTTAGE_GLOW = (5, 1.5)
FIREWORK = (0, 72, 432, 504)
FIREWORK_SIZE = 256
# the faint light between the rays: not seen on a night sky, and slow to paint
HAZE = 40
KINDS = {'house': 0, 'fire': 1, 'windows': 2}


def art(name):
    return Image.open(os.path.join(ART, f'{name}.webp')).convert('RGB')


def grey_max(image):
    r, g, b = image.split()
    return ImageChops.lighter(ImageChops.lighter(r, g), b)


def ramp(image, low, high):
    """0 up to `low`, 255 from `high`."""
    return image.point(lambda v: max(0, min(255, (v - low) * 255 // (high - low))))


def boxes_mask(size, boxes):
    mask = Image.new('L', size, 0)
    for box in boxes:
        mask.paste(255, box)
    return mask


def windows_mask(sunset, lit):
    return ramp(grey_max(ImageChops.subtract(lit, sunset)), 14, 60)


def with_windows(ground, lit, mask, groups):
    """The ground with these windows lit and their light on the stone around."""
    if not groups:
        return ground
    glass = ImageChops.multiply(mask, boxes_mask(mask.size, [box for group in groups for box in group]))
    out = ground
    for radius, gain in ((12, 1.1), (4, 0.9)):
        halo = glass.filter(ImageFilter.GaussianBlur(radius)).point(lambda v, g=gain: min(255, int(v * g)))
        out = ImageChops.screen(out, Image.composite(Image.new('RGB', out.size, HALO), Image.new('RGB', out.size, 0), halo))
    return Image.composite(brightened(lit), out, glass)


def brightened(image):
    """Windows painted against a sunset are too dim for the night."""
    r, g, b = image.split()
    return Image.merge('RGB', (r.point(lambda v: min(255, int(v * 1.25))), g.point(lambda v: min(255, int(v * 1.25))), b.point(lambda v: min(255, int(v * 1.1)))))


def at_night(sunset, village):
    """The houses in moonlight, and where their windows are: warm pixels, bright or brighter than the wall around them, that are not the sky's."""
    dim = Image.merge('RGB', [c.point(lambda v, t=t: int(v * t)) for c, t in zip(village.split(), NIGHT_TINT)])
    r, _, b = village.split()
    spots = ramp(ImageChops.subtract(r, r.filter(ImageFilter.GaussianBlur(3))), 14, 30)
    warm = ImageChops.multiply(ImageChops.lighter(ramp(r, 150, 195), spots), ramp(ImageChops.subtract(r, b), 55, 95))
    return dim, ImageChops.multiply(warm, ramp(grey_max(ImageChops.difference(sunset, village)), 20, 40))


def house_masks(sunset, village):
    """Per house where it stands: a pixel two boxes share belongs to the house in front, the one whose foot is lower."""
    changed = grey_max(ImageChops.difference(sunset, village)).filter(ImageFilter.GaussianBlur(0.6)).point(lambda v: 255 if v > 16 else 0)
    solid = changed.filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.MinFilter(11))
    taken = Image.new('L', solid.size, 0)
    masks = {}
    for i in sorted(range(len(HOUSES)), key=lambda i: -HOUSES[i][3]):
        own = ImageChops.subtract(ImageChops.multiply(solid, boxes_mask(solid.size, [HOUSES[i]])), taken)
        taken = ImageChops.lighter(taken, own.filter(ImageFilter.MaxFilter(3)))
        masks[i] = own.filter(ImageFilter.GaussianBlur(0.8))
    return [masks[i] for i in range(len(HOUSES))]


def sprite(kind, index, color, mask, box):
    """The part of the picture inside the box, shrunk to the scene: kind, index, where it lies, and its pixels."""
    x0, y0, x1, y1 = [round((v - o) * SCALE) for v, o in zip(box, (CROP[0], CROP[1]) * 2)]
    back = [v / SCALE + o for v, o in zip((x0, y0, x1, y1), (CROP[0], CROP[1]) * 2)]
    size = (x1 - x0, y1 - y0)
    rgba = color.resize(size, Image.LANCZOS, box=back)
    rgba.putalpha(mask.resize(size, Image.LANCZOS, box=back))
    return KINDS[kind], index, x0, y0, rgba


def grown(box, by):
    return (box[0] - by, box[1] - by, box[2] + by, box[3] + by)


def union(boxes):
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def sprites(sunset, lit, mask):
    village, beacons = art('village'), art('beacons')
    dim, glow = at_night(sunset, village)
    out = []
    reach, gain = COTTAGE_GLOW
    warm = Image.new('RGB', village.size, HALO)
    for i, (box, own) in enumerate(zip(HOUSES, house_masks(sunset, village))):
        # the rim of a house against the sunset sky is as bright as its windows: only what lies well inside it is a window
        rim = 7 if box[1] < SKYLINE else 3
        inside = ImageChops.multiply(glow, own.filter(ImageFilter.MinFilter(rim)))
        halo = inside.filter(ImageFilter.GaussianBlur(reach)).point(lambda v: min(255, int(v * gain)))
        house = ImageChops.screen(dim, Image.composite(warm, Image.new('RGB', village.size, 0), halo))
        out.append(sprite('house', i, Image.composite(brightened(village), house, inside), own, box))
    r, _, b = beacons.split()
    burning = ImageChops.multiply(ramp(grey_max(ImageChops.difference(sunset, beacons)), 22, 70), ramp(ImageChops.subtract(r, b), 60, 120))
    # a flame's core has the colour of the sky behind it: what the flame encloses belongs to it
    burning = burning.filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.MinFilter(7))
    for i, (windows, fire) in enumerate(SEATS):
        out.append(sprite('fire', i, brightened(beacons), ImageChops.multiply(burning, boxes_mask(mask.size, [fire])), grown(fire, 2)))
        if i in BORROWED:
            continue
        glass = ImageChops.multiply(mask, boxes_mask(mask.size, windows))
        out.append(sprite('windows', i, brightened(lit), glass, grown(union(windows), 2)))
    for i, (seat, dx, dy) in BORROWED.items():
        _, _, x, y, image = next(s for s in out if s[:2] == (KINDS['windows'], seat))
        out.append((KINDS['windows'], i, x + round(dx * SCALE), y + round(dy * SCALE), image))
    return sorted(out, key=lambda s: s[:2])


def firework():
    burst = grey_max(art('fireworks')).crop(FIREWORK).resize((FIREWORK_SIZE, FIREWORK_SIZE), Image.LANCZOS)
    return burst.point(lambda v: max(0, (v - HAZE) * 255 // (255 - HAZE)))


def cuts_source(found):
    """The TypeScript that says where the pictures of sprites.bin lie in the scene, in the order the file has them."""
    lines = ['/** Written by tools/gen-citadel.py: where the pictures of sprites.bin lie in the painting, in the order the file has them. */', 'export type Cut = { x: number; y: number; width: number; height: number }', '']
    for name, kind in (('HOUSE_CUTS', 'house'), ('FIRE_CUTS', 'fire'), ('WINDOW_CUTS', 'windows')):
        cuts = [f'  {{ x: {x}, y: {y}, width: {image.width}, height: {image.height} }},' for k, _, x, y, image in found if k == KINDS[kind]]
        lines += [f'export const {name}: readonly Cut[] = [', *cuts, ']']
    return '\n'.join([*lines, '/** The firework is a square of light, one byte a pixel; the others have four, rgba. */', f'export const FIREWORK_SIZE = {FIREWORK_SIZE}', ''])


def faded(image):
    """The image with its bottom rows fading into the card, the last one all card."""
    rows = int(image.height * FADE_SHARE)
    mask = Image.new('L', image.size, 0)
    draw = ImageDraw.Draw(mask)
    for i in range(rows):
        y = image.height - rows + i
        draw.line((0, y, image.width, y), fill=int(255 * (i / (rows - 1)) ** FADE_CURVE))
    return Image.composite(Image.new('RGB', image.size, CARD), image, mask)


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
        changed = grey_max(ImageChops.difference(before, after)).point(lambda v: 255 if v > LIT_STEP else 0).tobytes()
        pixels, runs, at = image.tobytes(), [], changed.find(b'\xff')
        while at >= 0:
            end = changed.find(b'\x00', at)
            end = min(len(changed) if end < 0 else end, at + 255)
            runs.append((at, end - at))
            at = changed.find(b'\xff', end)
        out += [struct.pack('<I', len(runs)), *(struct.pack('<IB', *run) for run in runs), *(pixels[a:a + n] for a, n in runs)]
    return b''.join(out)


def preview(images, found, path):
    """The dark castle, and the castle with all there is."""
    full = images[-1].convert('RGB')
    order = sorted(found, key=lambda s: (s[0], s[3] + s[4].height))
    for _, _, x, y, image in order:
        full.paste(image.convert('RGB'), (x, y), image.getchannel('A'))
    sheet = Image.new('RGB', (SIZE[0], SIZE[1] * 2 + 10), CARD)
    sheet.paste(images[0].convert('RGB'), (0, 0))
    sheet.paste(full, (0, SIZE[1] + 10))
    sheet.save(path)


def main():
    night, sunset, lit = art('night'), art('citadel'), art('windows')
    mask = windows_mask(sunset, lit)
    painted = [faded(with_windows(night, lit, mask, GROUPS[:n]).crop(CROP).resize(SIZE, Image.LANCZOS)) for n in range(len(GROUPS) + 1)]
    images = quantized(painted)
    found = sprites(sunset, lit, mask)
    os.makedirs(OUT, exist_ok=True)
    for n, image in enumerate(images):
        image.save(os.path.join(OUT, f'{n:02d}.png'), optimize=True)
    for name, data in (('scene.bin', scene_bytes(painted, images)), ('sprites.bin', b''.join(s[4].tobytes() for s in found) + firework().tobytes())):
        with open(os.path.join(OUT, name), 'wb') as file:
            file.write(data)
    with open(CUTS, 'w', encoding='utf-8') as file:
        file.write(cuts_source(found))
    if '--preview' in sys.argv:
        preview(images, found, sys.argv[sys.argv.index('--preview') + 1])


if __name__ == '__main__':
    main()
