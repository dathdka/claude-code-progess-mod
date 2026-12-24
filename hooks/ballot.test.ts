import { expect, test } from 'claude-code/testing'

import type { CouncilMember, CouncilPoint } from '../types'
import { groupPoints, parseBallot } from './ballot'

const point = (severity: CouncilPoint['severity'], text: string, place: string): CouncilPoint => ({ severity, text, place })
const json = (vote: string, points: unknown) => JSON.stringify({ vote, points })
const voter = (role: CouncilMember['role'], points: CouncilPoint[]): CouncilMember => ({ role, agentId: role, state: 'voted', vote: 'fix', points, why: '' })

test('a ballot is read from plain, fenced and surrounded JSON', () => {
  const body = json('stop', [{ severity: 'high', text: 'Mất dữ liệu', place: 'Task 2' }])
  for (const reply of [body, `\`\`\`json\n${body}\n\`\`\``, `Here {is} my view:\n${body}\nDone.`]) {
    expect(parseBallot(reply)).toEqual({ vote: 'stop', points: [point('high', 'Mất dữ liệu', 'Task 2')] })
  }
})

test('a reply that is not the JSON asked for is no ballot, never a yes', () => {
  const bad = ['', 'Looks good!', '[]', '{}', '{"vote":"yes","points":[]}', '{"vote":"go"}', '{"vote":"go","points":"none"}', '{"vote":1,"points":[]}', '{"vote":"go","points":[']
  for (const reply of bad) expect(parseBallot(reply)).toBeUndefined()
})

test('bad points are skipped, control characters go, and at most 4 stay, the worst first', () => {
  const many = [1, 2, 3, 4, 5].map(n => ({ severity: 'low', text: `ý ${n}`, place: 'a.ts:1' }))
  const ballot = parseBallot(json('fix', [null, 7, { severity: 'huge', text: 'x', place: '' }, { severity: 'high', text: '', place: '' }, ...many, { severity: 'high', text: 'a\u001b[31m\nb', place: 3 }]))
  expect(ballot?.points).toHaveLength(4)
  expect(ballot?.points[0]).toEqual(point('high', 'a [31m b', ''))
})

test('a go with a high or medium point counts as fix', () => {
  expect(parseBallot(json('go', [{ severity: 'medium', text: 'x', place: '' }]))?.vote).toBe('fix')
  expect(parseBallot(json('go', [{ severity: 'low', text: 'x', place: '' }]))?.vote).toBe('go')
  expect(parseBallot(json('go', []))).toEqual({ vote: 'go', points: [] })
})

test('points of several members on one place or in the same words are one group, raised first', () => {
  const members = [
    voter('breaker', [point('low', 'Chỉ một người nêu', 'db.ts:9'), point('medium', 'Không có bước quay lại dữ liệu cũ', 'Task 3')]),
    voter('minimalist', [point('high', 'Bước này thừa', 'task 3.')]),
    voter('operator', [point('low', 'Thiếu bước quay lại dữ liệu cũ khi lỗi', 'Rollout')]),
  ]
  const groups = groupPoints(members)
  expect(groups.map(g => [g.said.map(s => s.role), g.severity])).toEqual([[['breaker', 'minimalist', 'operator'], 'high'], [['breaker'], 'low']])
  expect(groups[0]?.text).toBe('Bước này thừa')
  // folded under the worst sentence, never thrown away
  expect(groups[0]?.said.map(s => s.text)).toContain('Thiếu bước quay lại dữ liệu cũ khi lỗi')
})

test('two points of one member stay apart, and an empty place joins nothing', () => {
  const own = voter('breaker', [point('low', 'alpha', 'Task 1'), point('low', 'beta', 'Task 1')])
  const blank = [voter('minimalist', [point('low', 'gamma', '')]), voter('operator', [point('low', 'delta', '')])]
  expect(groupPoints([own, ...blank])).toHaveLength(4)
})
