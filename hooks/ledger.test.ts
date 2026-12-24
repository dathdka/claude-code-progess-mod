import { expect, test } from 'claude-code/testing'

import { EMPTY_LEDGER, PROMPT_ENTRY, askOf, clip, ledgerText, outOf, withEntry } from './ledger'

const call = (ask: string, out: string) => ({ tool: 'Bash', ask, out, isError: false })

test('a long output keeps its start and its end and says that it was cut', () => {
  expect(clip('abcdef', 3, 3)).toEqual({ text: 'abcdef', isCut: false })
  const cut = clip('abcdefgh', 2, 2)
  expect(cut.isCut).toBe(true)
  expect(cut.text.startsWith('ab')).toBe(true)
  expect(cut.text.endsWith('gh')).toBe(true)
})

test('a call is told by its command, or its path and what was written', () => {
  expect(askOf('Bash', { command: 'npm test', description: 'x' })).toBe('npm test')
  expect(askOf('Edit', { file_path: '/a.ts', new_string: 'let b' })).toBe('/a.ts\nlet b')
  expect(askOf('Read', { file_path: '/a.ts' })).toBe('/a.ts')
  expect(askOf('Grep', { pattern: 'x' })).toBe('{"pattern":"x"}')
  expect(askOf('Odd', undefined)).toBe('{}')
})

test('the text the model read comes first, then the streams, then the record', () => {
  expect(outOf({ text: 'seen', result: { stdout: 'raw' } })).toBe('seen')
  expect(outOf({ result: { stdout: 'a', stderr: 'b' } })).toBe('a\nb')
  expect(outOf({ result: 'plain' })).toBe('plain')
  expect(outOf({ result: { n: 1 } })).toBe('{"n":1}')
  expect(outOf({ deny: 'no' })).toBe('denied: no')
  expect(outOf({})).toBe('')
})

test('the oldest entries go when the ledger is full, their number is told and numbers are not reused', () => {
  let ledger = EMPTY_LEDGER
  for (let i = 0; i < 80; i += 1) ledger = withEntry(ledger, call(`run ${i}`, 'x'.repeat(5000)))
  expect(ledger.dropped).toBeGreaterThan(0)
  expect(ledger.dropped + ledger.entries.length).toBe(80)
  expect(ledger.entries.at(-1)?.n).toBe(80)
  expect(ledgerText(ledger).length).toBeLessThan(70_000)
  expect(ledgerText(ledger)).toMatch(/^\(\d+ older entries are not shown\)/)
})

test('escapes and control characters do not reach the model', () => {
  const ledger = withEntry(EMPTY_LEDGER, call('ls\u0007', '\u001b[31mred\u001b[0m\nnext'))
  expect(ledger.entries[0]).toMatchObject({ ask: 'ls ', out: 'red\nnext', isCut: false })
})

test('a prompt reads as the words of the user, a call with what came back', () => {
  const ledger = withEntry(withEntry(EMPTY_LEDGER, { tool: PROMPT_ENTRY, ask: 'go', out: '', isError: false }), { ...call('false', ''), isError: true })
  expect(ledgerText(ledger)).toBe('#1 the user wrote: go\n\n#2 Bash FAILED: false\n-> (no output)')
})

test('a cut without an end keeps the start alone', () => {
  expect(clip('abcdefgh', 3, 0).text.startsWith('abc')).toBe(true)
  expect(clip('abcdefgh', 3, 0).text).not.toContain('defgh')
})

test('one huge call neither fills the record nor pushes the older ones out', () => {
  let ledger = withEntry(EMPTY_LEDGER, call('npm test', '40 passed'))
  ledger = withEntry(ledger, { tool: 'Write', ask: `/a.ts\n${'x'.repeat(300_000)}`, out: 'ok', isError: false })
  ledger = withEntry(ledger, { tool: PROMPT_ENTRY, ask: 'y'.repeat(50_000), out: '', isError: false })
  expect(ledger.dropped).toBe(0)
  expect(ledgerText(ledger)).toContain('40 passed')
  expect(ledgerText(ledger).length).toBeLessThan(4000)
})

test('a record that began in the middle of a conversation says so', () => {
  expect(ledgerText({ ...EMPTY_LEDGER, isPartial: true })).toContain('older entries are not shown')
  expect(withEntry({ ...EMPTY_LEDGER, isPartial: true }, call('ls', '')).isPartial).toBe(true)
})
