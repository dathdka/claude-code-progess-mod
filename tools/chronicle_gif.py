"""Draws a timeline of tools/chronicle.py over the painting: the windows light step by step, a bar under the picture
says when it is and what has been done by then."""
import os
import tempfile
import unicodedata

from PIL import Image, ImageDraw, ImageFont

CITADEL = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'citadel')
TOTAL_MS = 20_000
# the finished castle stands this long before the GIF starts over
HOLD_MS = 2600
# the colours of hooks/style.ts
CARD = (23, 29, 39)
TEXT = (211, 217, 226)
MUTED = (148, 160, 178)
LAMP = (235, 203, 122)
TRACK = (58, 71, 90)
BAR_HEIGHT = 104
SIDE = 24
RULE_TOP = 6
RULE_HEIGHT = 3
TITLE_WIDTH = 270
RANGE_TITLES = {'day': 'Hôm nay', 'month': 'Tháng này'}
FIGURES = (('tools', 'lệnh'), ('edits', 'lần sửa'), ('commits', 'commit'), ('tasks', 'việc xong'),
           ('prompts', 'lời nhắc'), ('agents', 'trợ lý phụ'), ('tokens', 'token viết'))
FONT_FOLDERS = ('/usr/share/fonts/truetype/noto', '/usr/share/fonts/noto', '/usr/local/share/fonts',
                '/usr/share/fonts/truetype/dejavu', '/usr/share/fonts/TTF', '/Library/Fonts',
                '/System/Library/Fonts/Supplemental')
# each has the Vietnamese letters
FONT_NAMES = {True: ('NotoSans-Bold.ttf', 'DejaVuSans-Bold.ttf', 'Arial Bold.ttf'),
              False: ('NotoSans-Regular.ttf', 'DejaVuSans.ttf', 'Arial.ttf')}


def font(size, is_bold):
    for name in FONT_NAMES[is_bold]:
        for folder in FONT_FOLDERS:
            path = os.path.join(folder, name)
            if os.path.isfile(path):
                return ImageFont.truetype(path, size)
    return ImageFont.load_default(size)


def short(number):
    """A count in at most five signs, with the Vietnamese decimal comma."""
    for size, unit in ((1_000_000, ' tr'), (10_000, ' N')):
        if number >= size:
            value = number / (size if unit == ' tr' else 1000)
            return f'{value:.1f}'.replace('.', ',').replace(',0', '') + unit
    return str(number)


def bar(width, span, step, share, fonts):
    """The caption under the painting; `share` is how far the range has been played."""
    image = Image.new('RGB', (width, BAR_HEIGHT), CARD)
    draw = ImageDraw.Draw(image)
    draw.rectangle((SIDE, RULE_TOP, width - SIDE, RULE_TOP + RULE_HEIGHT), fill=TRACK)
    draw.rectangle((SIDE, RULE_TOP, SIDE + int((width - 2 * SIDE) * share), RULE_TOP + RULE_HEIGHT), fill=LAMP)
    say = lambda x, y, text, face, fill, anchor: draw.text((x, y), unicodedata.normalize('NFC', text), font=face, fill=fill, anchor=anchor)
    say(SIDE, 52, step['label'], fonts['when'], LAMP, 'ls')
    say(SIDE, 82, RANGE_TITLES[span], fonts['name'], MUTED, 'ls')
    cell = (width - TITLE_WIDTH - SIDE) / len(FIGURES)
    for index, (key, name) in enumerate(FIGURES):
        middle = TITLE_WIDTH + cell * (index + 0.5)
        say(middle, 52, short(step[key]), fonts['figure'], TEXT, 'ms')
        say(middle, 82, name, fonts['name'], MUTED, 'ms')
    return image


def frames(data):
    """A frame per step, all in the palette the paintings share, so that nothing shifts between them."""
    paintings, steps = {}, data['steps']
    fonts = {'when': font(30, True), 'figure': font(30, True), 'name': font(17, False)}
    for index, step in enumerate(steps):
        lit = step['lit']
        if lit not in paintings:
            with Image.open(os.path.join(CITADEL, f'{lit:02d}.png')) as picture:
                paintings[lit] = picture.copy()
        painting = paintings[lit]
        frame = Image.new('P', (painting.width, painting.height + BAR_HEIGHT))
        frame.putpalette(painting.getpalette())
        frame.paste(painting, (0, 0))
        under = bar(painting.width, data['range'], step, (index + 1) / len(steps), fonts)
        frame.paste(under.quantize(palette=painting, dither=Image.Dither.NONE), (0, painting.height))
        yield frame


def render(data, out):
    pictures = list(frames(data))
    # a GIF counts time in hundredths of a second
    each = max(2, round((TOTAL_MS - HOLD_MS) / len(pictures) / 10)) * 10
    durations = [each] * (len(pictures) - 1) + [HOLD_MS + each]
    os.makedirs(os.path.dirname(out), exist_ok=True)
    # a name of its own: two sessions may export at once
    handle, temporary = tempfile.mkstemp(dir=os.path.dirname(out), prefix='.chronicle-', suffix='.part')
    try:
        with os.fdopen(handle, 'wb') as file:
            pictures[0].save(file, format='GIF', save_all=True, append_images=pictures[1:], duration=durations, loop=0, optimize=False)
        os.replace(temporary, out)
    finally:
        if os.path.exists(temporary):
            os.remove(temporary)
