import contextlib
import datetime
import importlib.util
import io
import json
import os
import shutil
import stat
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('chronicle', os.path.join(HERE, 'chronicle.py'))
chronicle = importlib.util.module_from_spec(spec)
sys.modules['chronicle'] = chronicle
spec.loader.exec_module(chronicle)

NOW = datetime.datetime(2030, 3, 10, 18, 0).timestamp()


def at(hour, minute=0, day=10):
    """An invented local time as the logs write it."""
    local = datetime.datetime(2030, 3, day, hour, minute).astimezone()
    return local.astimezone(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')


def prompt(uid, when, **more):
    return {'type': 'user', 'uuid': uid, 'timestamp': when, 'origin': {'kind': 'human'}, 'message': {'content': 'do it'}, **more}


def reply(mid, when, tokens, *uses):
    content = [{'type': 'tool_use', 'id': i, 'name': n, 'input': a} for i, n, a in uses]
    return {'type': 'assistant', 'timestamp': when, 'message': {'id': mid, 'usage': {'output_tokens': tokens}, 'content': content}}


def bash(uid, command):
    return (uid, 'Bash', {'command': command})


def todo(uid, *pairs):
    return (uid, 'mcp__task-progress__progress', {'tasks': [{'subject': s, 'status': st} for s, st in pairs]})


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir)
        self.projects = os.path.join(self.dir, 'projects')
        self.index = os.path.join(self.dir, 'state', 'chronicle.index')

    def write(self, name, rows):
        path = os.path.join(self.projects, 'p', name + '.jsonl')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'a') as file:
            file.writelines(json.dumps(r, separators=(',', ':')) + '\n' for r in rows)
        return path

    def run_tool(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = chronicle.main(['--projects', self.projects, '--index', self.index, '--now', str(NOW), *args])
        return code, out.getvalue()

    def totals(self, span='day'):
        code, out = self.run_tool('timeline', '--range', span)
        self.assertEqual(code, 0)
        steps = json.loads(out)['steps']
        return {k: steps[-1][k] for k in chronicle.TOTALS}


class Counting(Base):
    def test_counts_the_prompts_of_the_person_only(self):
        self.write('s1', [
            prompt('u1', at(9)),
            prompt('u2', at(9), isMeta=True),
            prompt('u3', at(9), origin={'kind': 'task-notification'}),
            prompt('u4', at(9), isCompactSummary=True),
            {'type': 'user', 'uuid': 'u5', 'timestamp': at(9), 'toolUseResult': {}, 'message': {'content': [{'type': 'tool_result'}]}},
            {'type': 'attachment', 'timestamp': at(9), 'attachment': {'type': 'queued_command', 'commandMode': 'prompt', 'origin': {'kind': 'human'}, 'source_uuid': 'u6'}},
            {'type': 'attachment', 'timestamp': at(9), 'attachment': {'type': 'queued_command', 'commandMode': 'prompt', 'origin': {'kind': 'human'}, 'source_uuid': 'u1'}},
        ])
        self.assertEqual(self.totals()['prompts'], 2)

    def test_counts_calls_edits_and_commits(self):
        self.write('s1', [reply('m1', at(9), 5,
                                bash('t1', 'git commit -m x'),
                                bash('t2', 'cd /w && git -C /w -c user.name=a commit -am y'),
                                bash('t3', 'git commit-tree abc; echo "git commit"; git log --grep commit'),
                                ('t4', 'Edit', {}), ('t5', 'Write', {}), ('t6', 'Read', {}))])
        totals = self.totals()
        self.assertEqual((totals['tools'], totals['edits'], totals['commits']), (6, 2, 2))

    def test_counts_each_message_once_with_its_largest_output(self):
        self.write('s1', [reply('m1', at(9), 3), reply('m1', at(9), 40), reply('m2', at(10), 2)])
        self.assertEqual(self.totals()['tokens'], 42)

    def test_counts_a_task_when_it_newly_becomes_completed(self):
        self.write('s1', [reply('m1', at(9), 1, todo('t1', ('a', 'in_progress'), ('b', 'pending'))),
                          reply('m2', at(10), 1, todo('t2', ('a', 'completed'), ('b', 'in_progress'))),
                          reply('m3', at(11), 1, todo('t3', ('a', 'completed'), ('b', 'completed'))),
                          reply('m4', at(12), 1, ('t4', 'TodoWrite', {'todos': [{'content': 'c', 'status': 'completed'}]})),
                          reply('m5', at(12), 1, ('t5', 'TaskUpdate', {'taskId': '7', 'status': 'completed'}))])
        self.assertEqual(self.totals()['tasks'], 4)

    def test_a_copied_session_is_counted_once(self):
        rows = [prompt('u1', at(9)), reply('m1', at(9), 7, bash('t1', 'ls'), todo('t2', ('a', 'completed')))]
        self.write('s1', rows)
        self.write('s2', rows + [prompt('u2', at(10))])
        totals = self.totals()
        self.assertEqual((totals['prompts'], totals['tools'], totals['tokens'], totals['tasks']), (2, 2, 7, 1))

    def test_a_subagent_adds_its_work_but_no_prompt_or_task(self):
        self.write('s1', [prompt('u1', at(9))])
        self.write('s1/subagents/agent-a1', [prompt('x1', at(9), isSidechain=True),
                                             reply('m9', at(9, 5), 4, bash('t9', 'ls'), todo('t8', ('z', 'completed')))])
        totals = self.totals()
        self.assertEqual((totals['agents'], totals['prompts'], totals['tools'], totals['tokens'], totals['tasks']), (1, 1, 2, 4, 0))

    def test_broken_lines_and_odd_rows_are_skipped(self):
        path = self.write('s1', [{'type': 'assistant', 'timestamp': 'soon', 'message': None}, prompt('u1', at(9))])
        with open(path, 'a') as file:
            file.write('{"type":"assistant", not json\n')
        self.assertEqual(self.totals()['prompts'], 1)


class Timeline(Base):
    def test_lights_follow_the_share_of_the_work_done(self):
        self.write('s1', [reply('m1', at(1), 1, bash('t1', 'ls')),
                          reply('m2', at(12), 1, bash('t2', 'ls'), bash('t3', 'ls'), bash('t4', 'ls'))])
        code, out = self.run_tool('timeline', '--range', 'day')
        data = json.loads(out)
        lit = [s['lit'] for s in data['steps']]
        self.assertEqual((data['v'], len(lit), lit[0], lit[-1]), (1, 120, 0, 16))
        self.assertEqual(lit, sorted(lit))
        self.assertIn(4, lit)

    def test_an_empty_range_stays_dark_and_a_month_takes_in_other_days(self):
        self.write('s1', [reply('m1', at(9, day=2), 1, bash('t1', 'ls'))])
        day = json.loads(self.run_tool('timeline', '--range', 'day')[1])
        self.assertEqual({s['lit'] for s in day['steps']}, {0})
        self.assertEqual(self.totals('month')['tools'], 1)
        month = json.loads(self.run_tool('timeline', '--range', 'month')[1])
        self.assertLessEqual(len(month['steps']), 120)

    def test_the_timeline_names_nothing(self):
        self.write('secret-project', [prompt('u1', at(9)), reply('m1', at(9), 1, todo('t1', ('secret title', 'completed')))])
        out = self.run_tool('timeline', '--range', 'day')[1]
        with open(self.index) as file:
            kept = file.read()
        for word in ('secret', self.dir, 'do it'):
            self.assertNotIn(word, out)
            self.assertNotIn(word, kept)


class Index(Base):
    def test_is_private_and_reads_only_what_changed(self):
        self.write('s1', [prompt('u1', at(9))])
        self.write('s2', [prompt('u2', at(9))])
        self.assertEqual(json.loads(self.run_tool('index')[1])['read'], 2)
        self.assertEqual(stat.S_IMODE(os.stat(self.index).st_mode), 0o600)
        self.assertEqual(json.loads(self.run_tool('index')[1])['read'], 0)
        self.write('s2', [prompt('u3', at(10))])
        self.assertEqual(json.loads(self.run_tool('index')[1])['read'], 1)
        self.assertEqual(self.totals()['prompts'], 3)

    def test_keeps_the_figures_of_a_log_that_was_cleared_away(self):
        path = self.write('s1', [prompt('u1', at(9))])
        self.run_tool('index')
        os.remove(path)
        self.assertEqual(self.totals()['prompts'], 1)

    def test_two_logs_of_one_name_in_two_folders_are_both_read(self):
        self.write('s1', [prompt('u1', at(9))])
        other = os.path.join(self.projects, 'q', 's1.jsonl')
        os.makedirs(os.path.dirname(other))
        with open(other, 'w') as file:
            file.write(json.dumps(prompt('u2', at(9)), separators=(',', ':')) + '\n')
        self.assertEqual(json.loads(self.run_tool('index')[1])['read'], 2)
        self.assertEqual(self.totals()['prompts'], 2)

    def test_a_linked_folder_is_read_once_and_a_bad_index_is_rebuilt(self):
        self.write('s1', [prompt('u1', at(9))])
        link = os.path.join(self.dir, 'other')
        os.symlink(self.projects, link)
        os.makedirs(os.path.dirname(self.index))
        with open(self.index, 'w') as file:
            file.write('not json')
        code, out = self.run_tool('--projects', link, 'index')
        self.assertEqual(json.loads(out)['read'], 1)


    def test_a_log_that_cannot_be_read_does_not_stop_the_others(self):
        self.write('good', [reply('m1', at(9), 5, bash('t1', 'ls'))])
        bad = self.write('bad', [reply('m2', at(9), 5, bash('t2', 'ls'))])
        os.chmod(bad, 0)
        self.assertEqual(self.totals()['tools'], 1)
        os.chmod(bad, 0o600)
        self.assertEqual(self.totals()['tools'], 2)

    def test_an_index_of_another_shape_is_built_again(self):
        self.write('s1', [reply('m1', at(9), 5, bash('t1', 'ls'))])
        os.makedirs(os.path.dirname(self.index))
        for text in ('{"v":1,"files":[]}', '{"v":1,"files":{"a":{"size":1}}}', '{"v":1,"files":{"a":3}}', '[]'):
            with open(self.index, 'w') as file:
                file.write(text)
            self.assertEqual(self.totals()['tools'], 1, text)


@unittest.skipUnless(importlib.util.find_spec('PIL'), 'needs Pillow')
class Gif(Base):
    def test_exports_at_once_each_write_the_file_and_leave_nothing_else(self):
        import subprocess
        self.write('s1', [reply('m1', at(9), 9, bash('t1', 'ls'))])
        out = os.path.join(self.dir, 'gifs', 'a.gif')
        command = [sys.executable, '-B', os.path.join(HERE, 'chronicle.py'), '--projects', self.projects, '--now', str(NOW)]
        runs = [subprocess.Popen([*command, '--index', f'{self.index}{n}', 'gif', '--out', out], stdout=subprocess.DEVNULL) for n in range(3)]
        self.assertEqual([r.wait() for r in runs], [0, 0, 0])
        self.assertEqual(os.listdir(os.path.dirname(out)), ['a.gif'])

    def test_writes_an_animation_of_about_twenty_seconds(self):
        from PIL import Image
        self.write('s1', [reply(f'm{h}', at(h), 9, bash(f't{h}', 'git commit -m x')) for h in range(1, 17)])
        out = os.path.join(self.dir, 'a.gif')
        code, said = self.run_tool('gif', '--range', 'day', '--out', out)
        self.assertEqual((code, json.loads(said)['path']), (0, out))
        with Image.open(out) as image:
            length = 0
            for index in range(image.n_frames):
                image.seek(index)
                length += image.info['duration']
        self.assertTrue(18_000 <= length <= 22_000, length)
        self.assertLess(os.path.getsize(out), 8 * 1024 * 1024)

    def test_the_default_folder_is_under_pictures_when_there_is_one(self):
        self.assertEqual(chronicle.gif_folder(self.dir), os.path.join(self.dir, 'task-progress-chronicle'))
        os.mkdir(os.path.join(self.dir, 'Pictures'))
        self.assertEqual(chronicle.gif_folder(self.dir), os.path.join(self.dir, 'Pictures', 'task-progress'))


if __name__ == '__main__':
    unittest.main()
