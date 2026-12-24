import { expect, test } from 'claude-code/testing'

import type { Claim } from '../types'
import { EMPTY_LEDGER, withEntry } from './ledger'
import { isCross, judgePrompt, parseClaims, upheld, witnessPrompt } from './witness'

const ledger = withEntry(EMPTY_LEDGER, { tool: 'Bash', ask: 'npm test', out: 'Tests: 40 passed', isError: false })
const reply = (...claims: object[]): string => JSON.stringify({ claims })
const claim = (verdict: string, entry: number, quote: string) => ({ claim: 'All pass', verdict, entry, quote })

test('a verdict holds only when the entry it names has the quoted words', () => {
  expect(parseClaims(reply(claim('proven', 1, '40 passed')), ledger)?.[0]).toEqual({ text: 'All pass', verdict: 'proven', entry: 1 })
  expect(parseClaims(reply(claim('contradicted', 1, '`40`  Passed')), ledger)?.[0]?.verdict).toBe('contradicted')
  for (const bad of [claim('contradicted', 1, '3 failed'), claim('contradicted', 7, '40 passed'), claim('proven', 1, ''), claim('contradicted', 1, '40')]) expect(parseClaims(reply(bad), ledger)?.[0]?.verdict).toBe('unclear')
})

test('a missing claim that points at an entry after all is not held against the answer', () => {
  expect(parseClaims(reply(claim('missing', 0, '')), ledger)?.[0]?.verdict).toBe('missing')
  expect(parseClaims(reply(claim('missing', 1, '40 passed')), ledger)?.[0]?.verdict).toBe('unclear')
})

test('a reply of another shape is no testimony, a bad claim costs only itself', () => {
  for (const bad of ['', 'Sure!', '[]', '{"claims":3}', '{']) expect(parseClaims(bad, ledger)).toBeUndefined()
  expect(parseClaims(reply({ claim: 3 }, { claim: 'x', verdict: 'guilty' }, claim('missing', 0, '')), ledger)).toHaveLength(1)
  expect(parseClaims(reply(...Array.from({ length: 20 }, () => claim('missing', 0, ''))), ledger)).toHaveLength(6)
  expect(parseClaims(reply({ ...claim('missing', 0, ''), claim: 'a\u001b[31m\nb' }), ledger)?.[0]?.text).toBe('a [31m b')
})

const crosses: Claim[] = [
  { text: 'one', verdict: 'missing', entry: 0 },
  { text: 'two', verdict: 'contradicted', entry: 1 },
]

test('only the accusations the judge finds fair are kept, and none when it cannot be read', () => {
  expect(crosses.every(isCross)).toBe(true)
  expect(isCross({ text: 'x', verdict: 'unclear', entry: 0 })).toBe(false)
  expect(upheld('{"rulings":[{"number":2,"isFair":true},{"number":1,"isFair":false}]}', crosses)).toEqual([crosses[1] as Claim])
  for (const bad of ['', '{}', '{"rulings":[null]}', '{"rulings":[{"number":1,"isFair":"yes"}]}']) expect(upheld(bad, crosses)).toEqual([])
})

test('the prompts carry the record, the answer and the numbered accusations', () => {
  expect(witnessPrompt(ledger, 'Done.')).toContain('#1 Bash: npm test')
  expect(judgePrompt(ledger, 'Done.', crosses)).toContain('1. missing: one\n2. contradicted by #1: two')
})
