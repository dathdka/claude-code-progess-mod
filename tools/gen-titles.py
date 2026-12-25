"""Draws the titles that cross the painting into assets/citadel/titles.bin.

    python3 tools/gen-titles.py [--preview out.png]

Per title: u16 width, u16 height, then the letters with their glow, one byte of light a pixel. Needs Pillow and Noto Serif
(SIL Open Font License); only the drawn letters are kept. The order is that of TITLES in hooks/banner.ts.
"""
import os
import struct
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'assets', 'citadel', 'titles.bin')
FONT = '/usr/share/fonts/truetype/noto/NotoSerif-Bold.ttf'
TITLES = ['CƯỜNG ĐỊCH ĐÃ GỤC', 'ĐẠI NGHIỆP HOÀN THÀNH', 'KHẾ ƯỚC ĐÃ LẬP', 'HIỆP SĨ THĂNG BẬC']
SIZE = 50
SPACING = 5
MARGIN = 16
GLOW = 7
GLOW_SHARE = 0.55


def letters(title):
    font = ImageFont.truetype(FONT, SIZE)
    width = int(sum(font.getlength(c) + SPACING for c in title) - SPACING)
    top, bottom = font.getbbox(title)[1::2]
    image = Image.new('L', (width + 2 * MARGIN, bottom - top + 2 * MARGIN), 0)
    draw, x = ImageDraw.Draw(image), MARGIN
    for c in title:
        draw.text((x, MARGIN - top), c, font=font, fill=255)
        x += font.getlength(c) + SPACING
    return image


def main():
    out, sheet = [], []
    for title in TITLES:
        mask = letters(title)
        glow = mask.filter(ImageFilter.GaussianBlur(GLOW)).point(lambda v: min(255, int(v * GLOW_SHARE)))
        light = ImageChops.screen(mask, glow)
        out += [struct.pack('<HH', *light.size), light.tobytes()]
        sheet.append(light)
    with open(OUT, 'wb') as f:
        f.write(b''.join(out))
    print([m.size for m in sheet], os.path.getsize(OUT))
    if '--preview' in sys.argv:
        page = Image.new('L', (max(m.width for m in sheet), sum(m.height for m in sheet)), 0)
        y = 0
        for m in sheet:
            page.paste(m, (0, y))
            y += m.height
        page.save(sys.argv[sys.argv.index('--preview') + 1])


main()
