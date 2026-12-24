#!/usr/bin/env python3
"""The work of a day or a month as the castle shows it: reads the session logs, keeps a small index, prints a timeline
or draws it as a GIF. Neither output has a title, a prompt, a project name or a path of a log in it.

    chronicle.py [--projects DIR ...] [--index FILE] [--now SECONDS] index
    chronicle.py ... timeline --range day|month
    chronicle.py ... gif --range day|month [--out FILE]

The index keeps one entry per log, under a hash of its real path: its size and time, so that only a changed log is read
again, and its events [kind, minute, hash of an id, value]. Events rather than sums, as a resumed or forked session
copies rows into its own log: the same id then counts once.
"""
import argparse
import datetime
import glob
import hashlib
import json
import os
import re
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor

INDEX_VERSION = 1
TIMELINE_VERSION = 1
MAX_STEPS = 120
WINDOW_GROUPS = 16
WORKERS = 2
NICENESS = 10
# less than this to read is quicker done here than by starting a pool
POOL_BYTES = 50_000_000
# an entry whose log is gone is kept while it can still be part of a month
KEEP_GONE_SECONDS = 62 * 86400
PILLOW_MISSING = 3
ENTRY_FIELDS = {'size', 'mtime', 'start', 'end', 'events'}
# the letter of each kind of event, and the name of its sum in the timeline
KINDS = {'p': 'prompts', 't': 'tools', 'e': 'edits', 'c': 'commits', 'd': 'tasks', 'o': 'tokens', 's': 'agents'}
TOTALS = tuple(KINDS.values())
EDIT_TOOLS = ('Edit', 'Write', 'MultiEdit', 'NotebookEdit')
LIST_TOOLS = {'mcp__task-progress__progress': ('tasks', 'subject'), 'TodoWrite': ('todos', 'content')}
HEREDOC = re.compile(r'(<<-?\s*[\'"]?(\w+)[\'"]?[^\n]*\n).*?^\s*\2\s*$', re.M | re.S)
QUOTED = r'(?:"[^"]*"|\'[^\']*\'|\S+)'
COMMIT = re.compile(r'(?:^|[;&|\n({]|\bthen\b|\bdo\b)\s*(?:[A-Za-z_]\w*=' + QUOTED + r'?\s+)*git'
                    r'(?:\s+(?:-[Cc]\s+' + QUOTED + r'|--?[\w-]+(?:=' + QUOTED + r')?))*\s+commit(?![\w-])')


def digest(text):
    return hashlib.blake2b(str(text).encode('utf-8', 'replace'), digest_size=6).hexdigest()


def minute_of(row):
    try:
        return int(datetime.datetime.fromisoformat(row['timestamp'].replace('Z', '+00:00')).timestamp() // 60)
    except (KeyError, ValueError, AttributeError, TypeError):
        return None


def is_commit(command):
    return isinstance(command, str) and COMMIT.search(HEREDOC.sub(r'\1', command)) is not None


def is_persons(origin):
    return isinstance(origin, dict) and origin.get('kind') == 'human'


def prompt_id(row):
    """The id of the row when it is a prompt the person wrote, else None."""
    if row.get('type') == 'attachment':
        queued = row.get('attachment') or {}
        is_typed = queued.get('type') == 'queued_command' and queued.get('commandMode') == 'prompt'
        return queued.get('source_uuid') if is_typed and is_persons(queued.get('origin')) else None
    if row.get('type') != 'user' or row.get('isMeta') or row.get('isCompactSummary') or row.get('isSidechain'):
        return None
    return row.get('uuid') if is_persons(row.get('origin')) else None


def completions(use, done):
    """The keys of the tasks this call completes for the first time in the session; `done` remembers them."""
    name, given = use.get('name'), use.get('input') or {}
    if name == 'TaskUpdate':
        labels = [f"#{given.get('taskId')}"] if given.get('status') == 'completed' else []
    else:
        field, label = LIST_TOOLS.get(name, ('', ''))
        items = given.get(field)
        labels = [str(i.get(label)) for i in items if isinstance(i, dict) and i.get('status') == 'completed'] if isinstance(items, list) else []
    keys = [digest(f"{use.get('id')}/{n}") for n, text in enumerate(labels) if text not in done]
    done.update(labels)
    return keys


def call_events(use, minute, done):
    """What one tool call adds; `done` is None where its task lists do not count."""
    key, name = digest(use.get('id')), use.get('name')
    events = [['t', minute, key, 1]]
    if name in EDIT_TOOLS:
        events.append(['e', minute, key, 1])
    if name == 'Bash' and is_commit((use.get('input') or {}).get('command')):
        events.append(['c', minute, key, 1])
    if done is not None:
        events += [['d', minute, k, 1] for k in completions(use, done)]
    return events


def row_events(row, minute, done):
    if row.get('type') != 'assistant':
        uid = prompt_id(row) if done is not None else None
        return [] if uid is None else [['p', minute, digest(uid), 1]]
    message = row.get('message') or {}
    events = []
    tokens = (message.get('usage') or {}).get('output_tokens')
    if isinstance(tokens, int) and message.get('id'):
        events.append(['o', minute, digest(message['id']), tokens])
    for block in message.get('content') or []:
        if isinstance(block, dict) and block.get('type') == 'tool_use':
            events += call_events(block, minute, done)
    return events


def is_worth_reading(line):
    """Told from the bytes alone: parsing every row of gigabytes is what would be slow."""
    if b'"type":"assistant"' in line or b'"queued_command"' in line:
        return True
    return b'"type":"user"' in line and b'"tool_result"' not in line and b'"toolUseResult":' not in line


def read_log(path, is_sub):
    """The events of one log, or None when it cannot be read: one such log must not stop the others."""
    try:
        return log_events(path, is_sub)
    except OSError:
        return None


def log_events(path, is_sub):
    """The events of one log; a row that cannot be read is skipped."""
    done = None if is_sub else set()
    events, seen = [], {}
    with open(path, 'rb') as file:
        for line in file:
            if not is_worth_reading(line):
                continue
            try:
                row = json.loads(line)
                minute = minute_of(row)
                found = [] if minute is None else row_events(row, minute, done)
            except (ValueError, AttributeError, TypeError):
                continue
            for event in found:
                # a message comes back over several rows: its largest count stands
                key = (event[0], event[2])
                if key not in seen:
                    seen[key] = event
                    events.append(event)
                elif event[3] > seen[key][3]:
                    seen[key][3] = event[3]
    if is_sub and events:
        events.append(['s', events[0][1], digest(os.path.basename(path)), 1])
    return events


def logs_in(folders):
    """Every log once, however many links lead to it: its hashed name, path, and whether a subagent wrote it."""
    found = {}
    for folder in {os.path.realpath(f) for f in folders}:
        for path in glob.glob(os.path.join(glob.escape(folder), '**', '*.jsonl'), recursive=True):
            real = os.path.realpath(path)
            found[digest(real)] = (real, 'subagents' in path.split(os.sep))
    return found


def load_index(path):
    try:
        with open(path, encoding='utf-8') as file:
            data = json.load(file)
        files = data['files'] if data.get('v') == INDEX_VERSION else {}
        return files if all(ENTRY_FIELDS <= entry.keys() for entry in files.values()) else {}
    except (OSError, ValueError, KeyError, AttributeError, TypeError):
        return {}


def save_index(path, files):
    folder = os.path.dirname(path)
    os.makedirs(folder, mode=0o700, exist_ok=True)
    # mkstemp makes the file for its owner alone
    handle, temporary = tempfile.mkstemp(dir=folder, prefix='chronicle-', suffix='.tmp')
    try:
        with os.fdopen(handle, 'w', encoding='utf-8') as file:
            json.dump({'v': INDEX_VERSION, 'files': files}, file, separators=(',', ':'))
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.remove(temporary)


def read_changed(changed):
    """The events of each changed log, by two processes when there is much to read."""
    paths, subs = [c[1] for c in changed], [c[2] for c in changed]
    if len(changed) < 2 or sum(c[3].st_size for c in changed) < POOL_BYTES:
        return list(map(read_log, paths, subs))
    with ProcessPoolExecutor(max_workers=WORKERS) as pool:
        return list(pool.map(read_log, paths, subs, chunksize=4))


def refresh(folders, index_path, now):
    """The index brought up to date, and how many logs were read for it."""
    old = load_index(index_path)
    logs = logs_in(folders)
    files = {k: v for k, v in old.items() if k in logs or v['end'] * 60 > now - KEEP_GONE_SECONDS}
    changed = []
    for key, (path, is_sub) in logs.items():
        try:
            info = os.stat(path)
        except OSError:
            continue
        kept = old.get(key)
        if kept is None or (kept['size'], kept['mtime']) != (info.st_size, info.st_mtime_ns):
            changed.append((key, path, is_sub, info))
    for (key, _, is_sub, info), events in zip(changed, read_changed(changed)):
        if events is None:
            continue
        minutes = [e[1] for e in events]
        files[key] = {'size': info.st_size, 'mtime': info.st_mtime_ns, 'sub': is_sub,
                      'start': min(minutes, default=0), 'end': max(minutes, default=0), 'events': events}
    if changed or len(files) != len(old):
        save_index(index_path, files)
    return files, len(changed)


def merged(files):
    """Each event once over all logs, in order of time: the first time it happened, with its largest value."""
    seen = {}
    for entry in files.values():
        for kind, minute, key, value in entry['events']:
            had = seen.get((kind, key))
            seen[(kind, key)] = (minute, value) if had is None else (min(had[0], minute), max(had[1], value))
    return sorted((minute, kind, value) for (kind, _), (minute, value) in seen.items())


def range_start(span, now):
    day = datetime.datetime.fromtimestamp(now).replace(hour=0, minute=0, second=0, microsecond=0)
    return int((day.replace(day=1) if span == 'month' else day).timestamp())


def timeline(events, span, now):
    """At most MAX_STEPS equal slices of the range up to now, each with the windows lit and the sums so far.
    The windows follow the share of the range's tool calls made by then."""
    start = range_start(span, now)
    inside = [e for e in events if start <= e[0] * 60 <= now]
    work = sum(value for _, kind, value in inside if kind == 't')
    count = min(MAX_STEPS, max(1, (int(now) - start) // 60))
    sums, at, steps = dict.fromkeys(TOTALS, 0), 0, []
    for index in range(count):
        end = start + (int(now) - start) * (index + 1) // count
        while at < len(inside) and inside[at][0] * 60 <= end:
            sums[KINDS[inside[at][1]]] += inside[at][2]
            at += 1
        moment = datetime.datetime.fromtimestamp(end)
        label = moment.strftime('%d/%m/%Y' if span == 'month' else '%H:%M · %d/%m')
        lit = WINDOW_GROUPS * sums['tools'] // work if work else 0
        steps.append({'t': end, 'label': label, 'lit': lit, **sums})
    return {'v': TIMELINE_VERSION, 'range': span, 'steps': steps}


def default_folders():
    home = os.path.expanduser('~')
    own = os.environ.get('CLAUDE_CONFIG_DIR')
    found = [os.path.join(home, '.claude'), *glob.glob(os.path.join(home, '.claude-*')), *([own] if own else [])]
    return [os.path.join(f, 'projects') for f in found]


def gif_folder(home):
    pictures = os.path.join(home, 'Pictures')
    return os.path.join(pictures, 'task-progress') if os.path.isdir(pictures) else os.path.join(home, 'task-progress-chronicle')


def draw_gif(data, out):
    """0 and the path on stdout, or PILLOW_MISSING."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    sys.dont_write_bytecode = True
    try:
        import chronicle_gif
    except ImportError as error:
        print(f'Pillow is missing: {error}', file=sys.stderr)
        return PILLOW_MISSING
    if out is None:
        day = datetime.datetime.fromtimestamp(data['steps'][-1]['t']).strftime('%Y-%m-%d')
        out = os.path.join(gif_folder(os.path.expanduser('~')), f"chronicle-{data['range']}-{day}.gif")
    chronicle_gif.render(data, os.path.abspath(out))
    print(json.dumps({'v': TIMELINE_VERSION, 'path': os.path.abspath(out)}))
    return 0


def parse_args(argv):
    parser = argparse.ArgumentParser(description='The work of a day or a month, as the castle shows it.')
    parser.add_argument('--projects', action='append', help='a folder of session logs; may be repeated')
    parser.add_argument('--index', help='where the index is kept')
    parser.add_argument('--now', type=float, help='the time the range ends, seconds since 1970')
    parser.add_argument('command', choices=('index', 'timeline', 'gif'))
    parser.add_argument('--range', choices=('day', 'month'), default='day', dest='span')
    parser.add_argument('--out', help='the GIF to write')
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    config = os.environ.get('CLAUDE_CONFIG_DIR') or os.path.expanduser('~/.claude')
    index = args.index or os.path.join(config, 'task-progress', 'chronicle.index')
    now = time.time() if args.now is None else args.now
    files, read = refresh(args.projects or default_folders(), index, now)
    if args.command == 'index':
        print(json.dumps({'v': INDEX_VERSION, 'files': len(files), 'read': read}))
        return 0
    data = timeline(merged(files), args.span, now)
    if args.command == 'gif':
        return draw_gif(data, args.out)
    print(json.dumps(data, separators=(',', ':')))
    return 0


if __name__ == '__main__':
    os.nice(NICENESS)
    sys.exit(main())
