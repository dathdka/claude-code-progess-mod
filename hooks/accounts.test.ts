import { expect, test } from 'claude-code/testing'

import { DEFAULT_ACCOUNTS, labelOf, parseAccounts, signedInId, withOwnDir } from './accounts'

const HOME = '/home/me'

test('the default config gives the two accounts with ~ expanded', () => {
  expect(parseAccounts(DEFAULT_ACCOUNTS, HOME)).toEqual({
    accounts: [{ dir: '/home/me/.claude', label: 'A' }, { dir: '/home/me/.claude-b', label: 'B' }],
    skipped: [],
  })
})

test('spaces, a trailing slash and an empty entry are tolerated', () => {
  expect(parseAccounts(' /x/ = W , , ~/y=Z ', HOME).accounts).toEqual([{ dir: '/x', label: 'W' }, { dir: '/home/me/y', label: 'Z' }])
})

test('a malformed entry is skipped and named, the rest kept', () => {
  const parsed = parseAccounts('nolabel,relative=R,/ok=OK,/bad=toolong,/dup=D,/dup=E', HOME)
  expect(parsed.accounts).toEqual([{ dir: '/ok', label: 'OK' }, { dir: '/dup', label: 'D' }])
  expect(parsed.skipped).toEqual(['nolabel', 'relative=R', '/bad=toolong', '/dup=E'])
})

test('the own directory is added unlabelled when the config does not list it', () => {
  const accounts = [{ dir: '/home/me/.claude', label: 'A' }]
  expect(withOwnDir(accounts, '/cfg')).toEqual([...accounts, { dir: '/cfg', label: '' }])
  expect(withOwnDir(accounts, '/home/me/.claude/')).toEqual(accounts)
})

test('labelOf finds a directory with or without a trailing slash, else empty', () => {
  const accounts = [{ dir: '/home/me/.claude-b', label: 'B' }]
  expect(labelOf(accounts, '/home/me/.claude-b/')).toBe('B')
  expect(labelOf(accounts, '/elsewhere')).toBe('')
})

test('a configuration file tells the account it is signed in to', () => {
  expect(signedInId('{"oauthAccount":{"accountUuid":"u-1"},"x":1}')).toBe('u-1')
  for (const none of [undefined, '', '{', 'null', '{}', '{"oauthAccount":null}', '{"oauthAccount":{"accountUuid":7}}']) expect(signedInId(none)).toBeUndefined()
})
