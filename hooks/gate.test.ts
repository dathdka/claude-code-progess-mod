import { expect, test } from 'claude-code/testing'

import type { Autonomy, Level } from '../types'
import { NO_AUTONOMY, withLevel, withOrigin } from './autonomy'
import { gateReason, readGateRules } from './gate'

const RULES = readGateRules({ prTargets: 'test', askPattern: 'crm (post|update)', prPattern: 'forge open --into test' })
const at = (level: Level, origin = 'composer'): Autonomy => withOrigin(withLevel(NO_AUTONOMY, level), origin)
const asks = (command: string, state: Autonomy): boolean => gateReason(command, state, RULES) !== undefined

test('the asking level gates nothing, so a session that never raised it is unchanged', () => {
  for (const command of ['git push origin master', 'git push -f', 'gh pr merge 3', 'crm post x']) expect(asks(command, NO_AUTONOMY)).toBe(false)
})

test('a push that names a feature branch passes', () => {
  for (const command of [
    'git push -u origin feat/x',
    'git push origin feat/x 2>&1 | tail -3',
    'cd /repo && git add -A && git commit -q -m "a" && git push -u origin fix/BE-1_b.2',
    'git -C /repo push --set-upstream origin feat/x; git status',
    'git push -q "origin" "feat/x"',
    'git stash push -m wip',
    'git status && git log --oneline',
  ])
    expect(`${command}: ${String(asks(command, at('push')))}`).toBe(`${command}: false`)
})

test('a push to a protected or shared branch, a forced one and one whose target is not spelled out ask', () => {
  for (const command of [
    'git push origin master',
    'git push origin main',
    'git push origin refs/heads/master',
    'git push -u origin feat/x test',
    'git push origin release/2.1',
    'git push origin v1.2.0',
    'git push',
    'git push origin',
    'git push origin HEAD',
    'git push origin HEAD:master',
    'git push origin feat/x:master',
    'git push origin +feat/x',
    'git push --force origin feat/x',
    'git push -f origin feat/x',
    'git push -uf origin feat/x',
    'git push origin feat/x --force-with-lease',
    'git push origin --delete feat/x',
    'git push --all origin',
    'git push --tags origin feat/x',
    'git push -o merge_request.create origin feat/x',
    'git push origin "$BRANCH"',
    'git push https://example.com/r.git feat/x',
    'git -c a.b=c push origin master',
    'bash -c "git push origin master"',
    'git push origin feat/x && git push origin master',
    'git push \\\n  origin master',
  ])
    expect(`${command}: ${String(asks(command, at('push')))}`).toBe(`${command}: true`)
})

test('a merge asks at every raised level, also in a turn the user started', () => {
  for (const command of ['gh pr merge 12 --squash', 'glab mr merge 4', 'curl -X PUT https://h/api/v4/projects/1/merge_requests/4/merge', 'gh api -X PUT repos/o/r/pulls/3/merge'])
    for (const level of ['push', 'mr'] as const) expect(asks(command, at(level))).toBe(true)
})

test('opening a merge request in a turn nobody typed asks at the push level and passes at the merge request level for a listed target', () => {
  for (const command of ['gh pr create --base test --title x', 'glab mr create --target-branch=test', 'forge open --into test']) {
    expect(asks(command, at('push', 'plugin'))).toBe(true)
    expect(asks(command, at('mr', 'plugin'))).toBe(false)
  }
  for (const command of ['gh pr create --base main', 'gh pr create --title x', 'glab mr create -b master']) expect(asks(command, at('mr', 'plugin'))).toBe(true)
})

test('the configured commands ask only in a turn the user did not start', () => {
  expect(asks('crm post hello', at('push', 'task-notification'))).toBe(true)
  expect(asks('crm post hello', at('push', 'plugin'))).toBe(true)
  expect(asks('crm post hello', at('push', 'composer'))).toBe(false)
  expect(asks('crm read', at('push', 'plugin'))).toBe(false)
})

test('right after the level is lowered, commits, pushes and merge requests ask until the user writes again', () => {
  const lowered = withLevel(at('mr'), 'ask')
  for (const command of ['git commit -m a', 'git push -u origin feat/x', 'gh pr create --base test', 'forge open --into test']) {
    expect(asks(command, lowered)).toBe(true)
    expect(asks(command, withOrigin(lowered, 'composer'))).toBe(false)
  }
  expect(asks('git status', lowered)).toBe(false)
})

test('a pattern that is no regular expression is reported, not ignored', () => {
  expect(readGateRules({ askPattern: '(' }).problem).toContain('askPattern')
  expect(readGateRules({}).problem).toBe('')
  expect(readGateRules({}).targets).toEqual(['test'])
})
