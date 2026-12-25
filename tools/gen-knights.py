"""Cuts the painted knights of tools/art/knight out of their background and gives them life, in assets/knights:

    <figure>.bin   its picture at the scene's size, and how each point of it moves in every frame of its breath and its strike
    <figure>.png   the same picture on the pane's card, for the collection
    ../../hooks/figures.ts says how large each is and where it stands

    python3 tools/gen-knights.py [--preview folder] [--only figure]

A figure is one painting. Nothing is cut into pieces: `RIG` tells where its wings and cloth are and where its weapon is, the
places that move follow from that, and the mod bends the picture by them. All coordinates in RIG are shares of the cut-out's width
and height, as it is painted; `flip` mirrors the picture after that, so that it faces the castle.
"""
import math
import os
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.join(HERE, 'art', 'knight')
OUT = os.path.join(HERE, '..', 'assets', 'knights')
TABLE = os.path.join(HERE, '..', 'hooks', 'figures.ts')
# the pane's card colour (COLORS.card in hooks/style.ts)
CARD = (23, 29, 39)
CARD_SIZE = (160, 160)
# moonlight on figures painted in a studio
TINT = (0.81, 0.865, 0.94)
# clear pixels around the picture: the breath moves it into them
MARGIN = 10
# one point of the movement per this many pixels each way
STEP = 4
IDLE_FRAMES = 12
STRIKE_FRAMES = 10
# a movement is kept in one byte: these many of its steps make a pixel
IDLE_UNIT = 12
STRIKE_UNIT = 1
# the maker's mark: a small part alone in the lower right corner
MARK = (4000, 0.8)
SPECK = 25
# how far forward the figure is in each frame of the strike: it draws back, falls upon the foe, and comes back
STRIKE = (-0.45, -1.0, 0.55, 1.0, 1.0, 0.92, 0.68, 0.4, 0.17, 0.04)
LEAN = math.radians(11)
STRIDE = 30
# the dragon is the one that is hit: it only reels
REEL = (0, 0, 0.3, 0.62, 0.55, 0.42, 0.3, 0.18, 0.08, 0.02)

# height: in the scene. wings: (shoulder, reach, polygon). cloth: (where it hangs from, reach, polygon). weapon: lines that stay stiff
RIG = {
    'nameless': dict(file='knight.webp', height=168, flip=True, wings=[], cloth=[((.55, .45), .25, [(.2, .45), (.95, .45), (.95, .68), (.2, .68)])], weapon=[]),
    'dragon-1': dict(file='dragon-1.webp', height=172, flip=False, wings=[],
                     cloth=[((.32, .36), .3, [(.0, .34), (.27, .34), (.24, .62), (.0, .62)]), ((.5, .5), .3, [(.28, .52), (.72, .52), (.7, .78), (.28, .78)])],
                     weapon=[(.0, .0, 1., .43)]),
    'dragon-2': dict(file='dragon-2.webp', height=184, flip=False, wings=[],
                     cloth=[((.42, .38), .42, [(.0, .37), (.38, .36), (.36, .95), (.0, .95)]), ((.5, .5), .35, [(.3, .52), (.75, .52), (.75, .9), (.3, .9)])],
                     weapon=[(.0, .44, 1., .03)]),
    'dragon-3': dict(file='dragon-3.webp', height=214, flip=True, wings=[((.5, .27), .62, [(.0, .0), (.55, .0), (.5, .3), (.36, .42), (.25, .8), (.0, .8)])],
                     cloth=[((.52, .5), .45, [(.18, .48), (.46, .48), (.5, .92), (.2, .95)]), ((.75, .45), .45, [(.72, .42), (1.05, .5), (1.05, .9), (.8, .9)])],
                     weapon=[(.08, .0, .64, .9)]),
    'dragon-4': dict(file='dragon-4.webp', height=232, flip=False,
                     wings=[((.44, .27), .5, [(-.05, .05), (.45, .05), (.42, .3), (.33, .38), (.2, .8), (-.05, .8)]), ((.65, .27), .45, [(.62, .05), (1.05, .05), (1.05, .8), (.82, .7), (.68, .36)])],
                     cloth=[((.5, .5), .45, [(.15, .5), (.47, .46), (.45, .95), (.18, .92)]), ((.6, .5), .4, [(.6, .46), (.86, .52), (.86, .82), (.62, .86)])],
                     weapon=[(.87, .0, .68, 1.)]),
    'seraph-1': dict(file='seraph-1.webp', height=172, flip=False, wings=[((.4, .16), .42, [(-.05, .0), (.4, .0), (.38, .3), (-.05, .36)])],
                     cloth=[((.5, .45), .28, [(.25, .46), (.72, .46), (.7, .74), (.25, .74)])], weapon=[(.88, .3, .88, 1.)]),
    'seraph-2': dict(file='seraph-2.webp', height=190, flip=False, wings=[((.42, .32), .55, [(-.05, -.05), (.2, -.05), (.46, .28), (.4, .5), (.2, .45), (-.05, .2)])],
                     cloth=[((.48, .5), .45, [(.18, .56), (.44, .5), (.46, .95), (.2, .95)]), ((.6, .55), .4, [(.5, .56), (.7, .6), (.7, .92), (.54, .9)])],
                     weapon=[(.58, .54, 1., .8)]),
    'seraph-3': dict(file='seraph-3.webp', height=216, flip=True,
                     wings=[((.42, .3), .5, [(-.05, .15), (.4, .15), (.4, .55), (.2, .62), (-.05, .7)]), ((.6, .3), .5, [(.6, .15), (1.05, .2), (1.05, .68), (.8, .62), (.62, .4)])],
                     cloth=[((.5, .5), .45, [(.15, .58), (.42, .55), (.45, .92), (.2, .95)]), ((.66, .55), .45, [(.62, .6), (.82, .6), (.82, .92), (.62, .92)])],
                     weapon=[(.1, .0, .5, 1.), (.7, .4, .7, .6)]),
    'seraph-4': dict(file='seraph-4.webp', height=234, flip=True,
                     wings=[((.44, .33), .52, [(-.05, .0), (.36, .1), (.45, .3), (.4, .44), (.2, .42), (-.05, .2)]), ((.6, .33), .52, [(.58, .3), (.66, .1), (1.05, -.02), (1.05, .25), (.76, .44), (.62, .42)]),
                            ((.44, .5), .48, [(-.05, .44), (.4, .43), (.4, .6), (.2, .66), (-.05, .74)]), ((.6, .48), .48, [(.62, .42), (1.05, .5), (1.05, .74), (.8, .65), (.66, .6)])],
                     cloth=[((.48, .55), .42, [(.18, .62), (.42, .58), (.46, .95), (.2, .95)]), ((.6, .55), .42, [(.58, .6), (.76, .6), (.76, .95), (.58, .95)])],
                     weapon=[(.05, .0, .33, .43), (.62, .42, .74, .54)]),
    'tree-1': dict(file='tree-1.webp', height=172, flip=False, wings=[], cloth=[((.4, .5), .25, [(.28, .5), (.7, .5), (.7, .7), (.28, .7)]), ((.86, .25), .3, [(.74, .0), (1.02, .0), (1.02, .2), (.82, .25)])],
                   weapon=[(.15, .35, .15, .62)]),
    'tree-2': dict(file='tree-2.webp', height=190, flip=False, wings=[], cloth=[((.32, .25), .5, [(-.05, .28), (.28, .24), (.3, .75), (-.05, .7)]), ((.45, .5), .3, [(.28, .54), (.56, .54), (.56, .8), (.28, .8)])],
                   weapon=[(.05, .6, 1., .0)]),
    'tree-3': dict(file='tree-3.webp', height=218, flip=False, wings=[], cloth=[((.62, .35), .6, [(.62, .42), (1.02, .5), (1.02, .95), (.66, .8)]), ((.45, .6), .25, [(.34, .62), (.6, .62), (.58, .8), (.34, .8)]), ((.5, .25), .35, [(.2, .0), (.72, .0), (.66, .16), (.32, .16)])],
                   weapon=[(.97, .0, .74, .86)]),
    'tree-4': dict(file='tree-4.webp', height=234, flip=False, wings=[], cloth=[((.58, .35), .6, [(.56, .42), (.75, .45), (.9, .75), (.86, .95), (.56, .86)]), ((.4, .62), .25, [(.2, .6), (.5, .64), (.5, .8), (.2, .8)]), ((.42, .25), .35, [(.12, -.02), (.62, -.02), (.6, .2), (.16, .2)])],
                   weapon=[(.9, .1, .7, .55)]),
    'boss': dict(file='dragon.webp', height=236, flip=False, wings=[((.5, .38), .62, [(.33, -.02), (.5, -.02), (.62, -.02), (1.05, .3), (1.05, .8), (.8, .6), (.6, .5), (.5, .42), (.4, .4)])],
                 cloth=[((.95, .85), .9, [(.05, .9), (.6, .9), (.6, 1.03), (.05, 1.03)])], weapon=[], swing=REEL),
}


def keyed(path):
    """The painting without its magenta ground, as rgba."""
    a = np.array(Image.open(path).convert('RGB'), np.float32)
    magenta = np.clip((np.minimum(a[..., 0], a[..., 2]) - a[..., 1]) / 235, 0, 1)
    alpha = np.clip(1 - (magenta - .10) / .55, 0, 1)
    alpha[alpha < .06] = 0
    color = (a - (1 - alpha[..., None]) * np.array([255, 0, 255])) / np.maximum(alpha, .02)[..., None]
    spill = np.clip(np.minimum(color[..., 0], color[..., 2]) - color[..., 1], 0, None) * (alpha < .98)
    color[..., 0] -= spill
    color[..., 2] -= spill
    return np.dstack([np.clip(color, 0, 255), alpha * 255]).astype('uint8')


def parts(solid):
    """The connected parts of a mask: their pixel count and box."""
    height, width = solid.shape
    seen = ~solid
    for y0, x0 in zip(*np.nonzero(solid)):
        if seen[y0, x0]:
            continue
        seen[y0, x0] = True
        stack, count, box = [(y0, x0)], 0, [x0, y0, x0, y0]
        while stack:
            y, x = stack.pop()
            count += 1
            box = [min(box[0], x), min(box[1], y), max(box[2], x), max(box[3], y)]
            for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= ny < height and 0 <= nx < width and not seen[ny, nx]:
                    seen[ny, nx] = True
                    stack.append((ny, nx))
        yield count, box


def cut_out(path):
    """The figure alone, without the maker's mark and specks, cropped."""
    image = keyed(path)
    alpha = image[..., 3]
    height, width = alpha.shape
    for count, (x0, y0, x1, y1) in parts(alpha > 90):
        if count < MARK[0] and x0 > width * MARK[1] and y0 > height * MARK[1]:
            alpha[max(0, y0 - 14):y1 + 15, max(0, x0 - 14):x1 + 15] = 0
        elif count < SPECK:
            alpha[y0:y1 + 1, x0:x1 + 1] = 0
    alpha[alpha < 30] = 0
    ys, xs = np.where(alpha > 60)
    return Image.fromarray(image).crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))


def smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


class Rig:
    """The places of one figure that move, on the coarse grid of its picture."""

    def __init__(self, spec, width, height):
        self.width, self.height = width, height
        self.columns, self.rows = math.ceil((width + 2 * MARGIN) / STEP) + 1, math.ceil((height + 2 * MARGIN) / STEP) + 1
        self.y, self.x = [v.astype(np.float32) * STEP - MARGIN for v in np.mgrid[0:self.rows, 0:self.columns]]
        self.flip = spec['flip']
        self.swing = spec.get('swing', STRIKE)
        # nothing but the weapon itself is stiff, and what is near it a little
        stiff = np.ones_like(self.x)
        for x0, y0, x1, y1 in spec['weapon']:
            stiff *= smooth(2, .13 * height, self.away((x0, y0), (x1, y1)))
        self.wings = [self.wing(*w, stiff) for w in spec['wings']]
        self.cloth = [self.hanging(*c, stiff) for c in spec['cloth']]

    def point(self, at):
        x = at[0] * self.width
        return (self.width - x if self.flip else x), at[1] * self.height

    def away(self, a, b):
        """How far each point is from a line."""
        (x0, y0), (x1, y1) = self.point(a), self.point(b)
        dx, dy = x1 - x0, y1 - y0
        t = np.clip(((self.x - x0) * dx + (self.y - y0) * dy) / (dx * dx + dy * dy), 0, 1)
        return np.hypot(self.x - x0 - t * dx, self.y - y0 - t * dy)

    def inside(self, polygon):
        """1 inside, falling to 0 over a wide edge."""
        mask = Image.new('L', (self.columns * 4, self.rows * 4), 0)
        ImageDraw.Draw(mask).polygon([tuple((v + MARGIN) / STEP * 4 for v in self.point(p)) for p in polygon], fill=255)
        return np.array(mask.filter(ImageFilter.GaussianBlur(9)).resize((self.columns, self.rows), Image.BOX), np.float32) / 255

    def wing(self, shoulder, reach, polygon, stiff):
        """A beat turns every point around the shoulder, the further the more: dx and dy of the highest point of the beat."""
        x0, y0 = self.point(shoulder)
        vx, vy = self.x - x0, self.y - y0
        far = np.hypot(vx, vy)
        amount = np.clip(far / (reach * self.width), 0, 1.15) ** 1.6 * self.inside(polygon) * stiff
        up = -np.sign(np.mean(vx[self.inside(polygon) > .5]))
        far = np.maximum(far, 1)
        return -vy / far * amount * up, vx / far * amount * up

    def hanging(self, anchor, reach, polygon, stiff):
        """How freely cloth hangs at each point, and how late the wind reaches it."""
        x0, y0 = self.point(anchor)
        far = np.hypot(self.x - x0, self.y - y0) / (reach * self.height)
        return np.clip(far, 0, 1.1) ** 1.4 * self.inside(polygon) * stiff, far

    def idle(self, frame):
        """How far each point has moved in one frame of the breath."""
        turn = 2 * math.pi * frame / IDLE_FRAMES
        chest = 1 - smooth(.5 * self.height, .8 * self.height, self.y)
        dx, dy = np.zeros_like(self.x), -1.3 * chest * math.sin(turn)
        for wx, wy in self.wings:
            beat = math.sin(turn - .5) + .22 * math.sin(2 * turn)
            dx, dy = dx + wx * 6.2 * beat, dy + wy * 6.2 * beat
        for free, late in self.cloth:
            dx = dx + free * 4.2 * np.sin(turn - 2.6 * late)
            dy = dy + free * 1.6 * np.cos(turn - 2.6 * late)
        return dx, dy

    def strike(self, frame):
        """The same for the strike, to the right: the figure turns around its feet and strides; wings and cloth stay behind."""
        go = self.swing[frame]
        before = self.swing[frame - 1] if frame > 0 else 0
        up = np.maximum(0, self.height - self.y)
        angle = LEAN * go
        dx = up * math.sin(angle) + STRIDE * go * (1 if go > 0 else .4)
        dy = up * (1 - math.cos(angle)) * 1.0 + (self.x - self.width / 2) * math.sin(angle) * smooth(0, .4 * self.height, up)
        speed = go - before
        for wx, wy in self.wings:
            dx, dy = dx + wx * 16 * -speed, dy + wy * 16 * -speed
        for free, late in self.cloth:
            dx = dx - free * 13 * speed
        return dx, dy


def packed(moves, unit):
    """The movement as signed bytes, x then y of each point."""
    dx, dy = moves
    both = np.stack([dx, dy], -1) * unit
    if np.abs(both).max() > 127:
        raise ValueError(f'a movement does not fit its byte: {np.abs(both).max() / unit:.1f} px')
    return np.round(both).astype(np.int8)


def bent(picture, moves):
    """The picture with every point taken from where it came: what the mod does, for the preview."""
    height, width = picture.shape[:2]
    grid = np.stack([np.array(Image.fromarray(m.astype(np.float32)).resize((moves[0].shape[1] * STEP, moves[0].shape[0] * STEP), Image.BILINEAR))[:height, :width] for m in moves], -1)
    # the grid's points lie at the corners of its cells
    ys, xs = np.mgrid[0:height, 0:width].astype(np.float32)
    sx, sy = np.clip(xs - grid[..., 0], 0, width - 1.001), np.clip(ys - grid[..., 1], 0, height - 1.001)
    x0, y0 = sx.astype(int), sy.astype(int)
    fx, fy = (sx - x0)[..., None], (sy - y0)[..., None]
    p = picture.astype(np.float32)
    p = np.concatenate([p[..., :3] * p[..., 3:] / 255, p[..., 3:]], -1)
    return (p[y0, x0] * (1 - fx) + p[y0, x0 + 1] * fx) * (1 - fy) + (p[y0 + 1, x0] * (1 - fx) + p[y0 + 1, x0 + 1] * fx) * fy


def build(name):
    spec = RIG[name]
    figure = cut_out(os.path.join(ART, spec['file']))
    height = spec['height']
    size = (round(figure.width * height / figure.height), height)
    if spec['flip']:
        figure = figure.transpose(Image.FLIP_LEFT_RIGHT)
    small = np.array(figure.resize(size, Image.LANCZOS), np.float32)
    small[..., :3] *= np.array(TINT)
    picture = np.zeros((height + 2 * MARGIN, size[0] + 2 * MARGIN, 4), np.uint8)
    picture[MARGIN:-MARGIN, MARGIN:-MARGIN] = small.clip(0, 255).astype(np.uint8)
    rig = Rig(spec, *size)
    idle = [rig.idle(i) for i in range(IDLE_FRAMES)]
    strike = [rig.strike(i) for i in range(STRIKE_FRAMES)]
    data = b''.join([picture.tobytes(), *[packed(m, IDLE_UNIT).tobytes() for m in idle], *[packed(m, STRIKE_UNIT).tobytes() for m in strike]])
    card = Image.new('RGB', CARD_SIZE, CARD)
    fit = min((CARD_SIZE[0] - 8) / figure.width, (CARD_SIZE[1] - 8) / figure.height)
    shown = figure.resize((round(figure.width * fit), round(figure.height * fit)), Image.LANCZOS)
    card.paste(shown, ((CARD_SIZE[0] - shown.width) // 2, CARD_SIZE[1] - 4 - shown.height), shown)
    return name, picture, idle, strike, data, card, (rig.columns, rig.rows)


def table(built):
    lines = ['/** Written by tools/gen-knights.py: how large the pictures in assets/knights are. A file holds the picture as rgba, then for each frame of the breath and of the strike how far each point of a grid has moved, x and y, as signed bytes. */',
             'export type FigureSize = { width: number; height: number; columns: number; rows: number }', '',
             f'export const FIGURE_MARGIN = {MARGIN}', f'export const GRID_STEP = {STEP}', f'export const IDLE_FRAMES = {IDLE_FRAMES}', f'export const STRIKE_FRAMES = {STRIKE_FRAMES}',
             f'export const IDLE_UNIT = {IDLE_UNIT}', f'export const STRIKE_UNIT = {STRIKE_UNIT}', '', 'export const FIGURES = {']
    for name, picture, _, _, _, _, (columns, rows) in built:
        lines.append(f"  '{name}': {{ width: {picture.shape[1]}, height: {picture.shape[0]}, columns: {columns}, rows: {rows} }},")
    return '\n'.join([*lines, '} as const satisfies Record<string, FigureSize>', 'export type FigureName = keyof typeof FIGURES', ''])


def preview(built, folder):
    """Every figure beside the castle, breathing and striking."""
    os.makedirs(folder, exist_ok=True)
    scene = np.array(Image.open(os.path.join(HERE, '..', 'assets', 'citadel', '12.png')).convert('RGB'), np.float32)
    for name, picture, idle, strike, *_ in built:
        height, width = picture.shape[:2]
        x = 758 if name == 'boss' else max(-MARGIN, 112 - width // 2)
        y = 400 + MARGIN - height
        frames = []
        order = [(idle[i % IDLE_FRAMES], 200) for i in range(IDLE_FRAMES)] + [(m, 100) for m in strike]
        pad = 60
        wide = np.zeros((height, width + 2 * pad, 4), np.uint8)
        wide[:, pad:-pad] = picture
        for (dx, dy), ms in order:
            grown = [np.pad(m, ((0, 0), (pad // STEP, pad // STEP)), mode='edge') for m in (dx, dy)]
            top = bent(wide, grown)
            frame = scene.copy()
            x0 = x - pad
            left, right = max(0, x0), min(SCENE[0], x0 + wide.shape[1])
            part = top[:, left - x0:right - x0]
            cut = frame[y:y + height, left:right]
            frame[y:y + height, left:right] = cut * (1 - part[..., 3:] / 255) + part[..., :3]
            box = (560, 100, 1040, 416) if name == 'boss' else (0, 100, 480, 416)
            frames.append((Image.fromarray(frame.clip(0, 255).astype(np.uint8)).crop(box), ms))
        frames[0][0].save(os.path.join(folder, f'{name}.gif'), save_all=True, append_images=[f for f, _ in frames[1:]], duration=[ms for _, ms in frames], loop=0)
        np.save(os.path.join(folder, f'{name}.npy'), np.stack([np.array(f) for f, _ in frames]))


SCENE = (1040, 416)


def main():
    only = sys.argv[sys.argv.index('--only') + 1].split(',') if '--only' in sys.argv else list(RIG)
    with Pool(4) as pool:
        built = pool.map(build, only)
    if '--preview' in sys.argv:
        preview(built, sys.argv[sys.argv.index('--preview') + 1])
    if len(only) < len(RIG):
        return
    os.makedirs(OUT, exist_ok=True)
    for name, *_, data, card, _ in built:
        with open(os.path.join(OUT, f'{name}.bin'), 'wb') as out:
            out.write(data)
        card.quantize(128).save(os.path.join(OUT, f'{name}.png'), optimize=True)
    with open(TABLE, 'w', encoding='utf-8') as out:
        out.write(table(built))


if __name__ == '__main__':
    main()
