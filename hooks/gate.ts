import type { Autonomy } from '../types'

/**
 * Which shell commands open a permission dialog while the session is above the asking level. It reads the command's text, so it is
 * a net for the common forms and not a security boundary: a respelled command gets past it. It only ever asks, it never allows.
 */
export type GateRules = { targets: readonly string[]; ask: RegExp | undefined; opensPr: RegExp | undefined; problem: string }

const DEFAULT_TARGETS = ['test']
const PROTECTED = /^(master|main|test|dev|develop|development|staging|stage|qa|uat|prod|production|stable)$|^(release|hotfix-release)([/-]|$)|^v?\d+(\.\d+)+/i
const PLAIN_BRANCH = /^[A-Za-z0-9_][\w./-]*$/
const PLAIN_REMOTE = /^[A-Za-z0-9_][\w.-]*$/
const PUSH_FLAGS: readonly string[] = ['-u', '--set-upstream', '-q', '--quiet', '-v', '--verbose', '--progress', '--no-progress', '--porcelain', '-n', '--dry-run']
/** `git`, its own options, then the subcommand. */
const GIT = String.raw`\bgit(?:\s+(?:-C\s+\S+|-c\s+\S+|--?[A-Za-z][\w-]*(?:=\S+)?))*\s+`
const PUSH = new RegExp(`${GIT}push(?![\\w-])(.*)$`)
const COMMIT = new RegExp(`${GIT}commit(?![\\w-])`)
const MERGES = [/\bgh\s+pr\s+merge\b/, /\bglab\s+mr\s+(merge|accept)\b/, /\/(merge_requests|pulls)\/\d+\/merge\b/]
const GH_CREATE = /\bgh\s+pr\s+create\b/
const GLAB_CREATE = /\bglab\s+mr\s+create\b/
const GH_BASE = /(?:--base|-B)[=\s]+["']?([\w./-]+)/
const GLAB_BASE = /(?:--target-branch|-b)[=\s]+["']?([\w./-]+)/

/** An option as a pattern; a text that is no regular expression lands in `problem`. */
function pattern(options: Readonly<Record<string, unknown>>, name: string): { regex: RegExp | undefined; problem: string } {
  const text = options[name]
  if (typeof text !== 'string' || text === '') return { regex: undefined, problem: '' }
  try {
    return { regex: new RegExp(text), problem: '' }
  } catch {
    return { regex: undefined, problem: `${name} is not a regular expression` }
  }
}

export function readGateRules(options: Readonly<Record<string, unknown>>): GateRules {
  const ask = pattern(options, 'askPattern')
  const opensPr = pattern(options, 'prPattern')
  const listed = typeof options.prTargets === 'string' ? options.prTargets.split(',').map(t => t.trim()).filter(t => PLAIN_BRANCH.test(t)) : []

  return { targets: listed.length > 0 ? listed : DEFAULT_TARGETS, ask: ask.regex, opensPr: opensPr.regex, problem: [ask.problem, opensPr.problem].filter(p => p !== '').join('; ') }
}

/** The simple commands of a shell line; quotes are not parsed, so a separator inside one splits too. */
const segmentsOf = (command: string): string[] => command.replace(/\\\r?\n/g, ' ').split(/&&|\|\|?|;|\n/)

/** Whether the words after `git push` name a remote and only feature branches, with harmless flags. */
function isPlainPush(rest: string): boolean {
  const words = rest
    .replace(/\d*>{1,2}\s*(&\d|\S+)/g, ' ')
    .replace(/["'()`{}]/g, ' ')
    .split(/\s+/)
    .filter(w => w !== '' && w !== '&')
  const flags = words.filter(w => w.startsWith('-'))
  const [remote, ...branches] = words.filter(w => !w.startsWith('-'))
  if (remote === undefined || !PLAIN_REMOTE.test(remote) || branches.length === 0) return false

  return flags.every(f => PUSH_FLAGS.includes(f)) && branches.every(b => PLAIN_BRANCH.test(b) && b !== 'HEAD' && !b.startsWith('refs/') && !PROTECTED.test(b))
}

/** The target of a pull request the segment opens: a branch, '' when it names none, undefined when it opens none. */
function prTarget(segment: string): string | undefined {
  if (GH_CREATE.test(segment)) return GH_BASE.exec(segment)?.[1] ?? ''
  if (GLAB_CREATE.test(segment)) return GLAB_BASE.exec(segment)?.[1] ?? ''

  return undefined
}

/** Why the command needs the user's own click, in the pane's language; undefined lets the engine's verdict stand. */
export function gateReason(command: string, state: Autonomy, rules: GateRules): string | undefined {
  if (state.level === 'ask' && !state.isLowered) return undefined
  const segments = segmentsOf(command)
  const pushes = segments.flatMap(s => PUSH.exec(s)?.[1] ?? [])
  const targets = segments.map(prTarget).filter(t => t !== undefined)
  const opensPr = targets.length > 0 || rules.opensPr?.test(command) === true
  if (state.level === 'ask') return pushes.length > 0 || opensPr || segments.some(s => COMMIT.test(s)) ? 'mức tự động vừa hạ về Hỏi từng bước' : undefined
  if (MERGES.some(m => m.test(command))) return 'merge luôn cần bạn bấm'
  if (!pushes.every(isPlainPush)) return 'push này không phải dạng "git push origin <branch riêng>"'
  if (state.isPersonTurn) return undefined
  if (opensPr && state.level !== 'mr') return 'mức Tới push không gồm mở MR'
  if (targets.some(t => !rules.targets.includes(t))) return `MR này không vào ${rules.targets.join(', ')}`
  if (rules.ask?.test(command) === true) return 'lệnh này không thuộc mức tự động, và lượt này không do bạn gõ'

  return undefined
}
