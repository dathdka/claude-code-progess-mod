import { expect, test } from 'claude-code/testing'

import type { Resume } from '../types'
import { noticeFor } from './notify'
import { EMPTY_RESUME, progressRecord } from './share'

const record = (over: Partial<Resume>) => progressRecord('me', [], 0, { ...EMPTY_RESUME, ...over })
const ENTRY = { name: 'Fix the order API', account: 'B' }

test('an idle session that waits says its name and what it waits for', () => {
  expect(noticeFor('idle_prompt', record({ next: 'Waiting for your OK: push' }), ENTRY)).toEqual({ title: 'B Fix the order API', text: 'Waiting for your OK: push' })
})

test('an idle session that waits for nothing adds no notification', () => {
  expect(noticeFor('idle_prompt', record({}), ENTRY)).toBeUndefined()
})

test('a permission dialog names the tool, never an older next step', () => {
  const next = 'Waiting for your OK: push'
  expect(noticeFor('permission_prompt', record({ next, isAsking: true, askingTool: 'Bash' }), ENTRY)?.text).toBe('Chờ duyệt: Bash')
  expect(noticeFor('permission_prompt', record({ next }), ENTRY)?.text).toBe('Chờ duyệt một thao tác')
})

test('every other kind of notification is left alone, the ones plugins raise first of all', () => {
  for (const kind of ['plugin_notification', 'auth_success', 'elicitation_dialog', '']) {
    expect(noticeFor(kind, record({ next: 'x' }), ENTRY)).toBeUndefined()
  }
})

test('nothing in a name or a text can break out of the escape sequence the terminal gets', () => {
  const notice = noticeFor('idle_prompt', record({ next: 'a\u001b]0;x\u0007b' }), { name: 'x;y\u001bz', account: '' })
  expect(notice).toEqual({ title: 'x y z', text: 'a ]0;x b' })
  expect(noticeFor('idle_prompt', record({ next: 'a' }), { name: '', account: '' })?.title).toBe('Claude Code')
})
