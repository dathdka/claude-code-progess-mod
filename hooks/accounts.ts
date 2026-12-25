/** One Claude Code configuration directory whose sessions the pane shows, and the short label its rows carry. */
export type Account = { dir: string; label: string }

export const DEFAULT_ACCOUNTS = '~/.claude=A,~/.claude-b=B'
export const LABEL = /^[A-Za-z0-9]{1,3}$/

const clean = (dir: string): string => (dir.length > 1 ? dir.replace(/\/+$/, '') : dir)

function expand(dir: string, home: string): string {
  if (dir === '~') return home
  if (dir.startsWith('~/')) return `${home}/${dir.slice(2)}`

  return dir
}

/** `dir=label` pairs separated by commas; a pair that is not an absolute dir and a 1–3 character label, or repeats a dir, is skipped. */
export function parseAccounts(config: string, home: string): { accounts: Account[]; skipped: string[] } {
  const accounts: Account[] = []
  const skipped: string[] = []
  for (const raw of config.split(',')) {
    const entry = raw.trim()
    if (entry === '') continue
    const at = entry.lastIndexOf('=')
    const dir = at < 0 ? '' : clean(expand(entry.slice(0, at).trim(), home))
    const label = at < 0 ? '' : entry.slice(at + 1).trim()
    if (!dir.startsWith('/') || !LABEL.test(label) || accounts.some(a => a.dir === dir)) {
      skipped.push(entry)
      continue
    }
    accounts.push({ dir, label })
  }

  return { accounts, skipped }
}

/** The session's own directory is always read, unlabelled when the config does not list it. */
export function withOwnDir(accounts: readonly Account[], own: string): Account[] {
  const dir = clean(own)

  return accounts.some(a => a.dir === dir) ? [...accounts] : [...accounts, { dir, label: '' }]
}

/** The account a Claude Code configuration file (`.claude.json`) is signed in to; undefined for a file without one. */
export function signedInId(raw: string | undefined): string | undefined {
  try {
    const id = (JSON.parse(raw ?? '') as { oauthAccount?: { accountUuid?: unknown } } | null)?.oauthAccount?.accountUuid

    return typeof id === 'string' && id !== '' ? id : undefined
  } catch {
    return undefined
  }
}

export function labelOf(accounts: readonly Account[], dir: string): string {
  const wanted = clean(dir)

  return accounts.find(a => a.dir === wanted)?.label ?? ''
}
