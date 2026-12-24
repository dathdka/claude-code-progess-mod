/**
 * Whether a shell command reaches production, and what it does there. It reads the command's text, so it is a net for
 * the common forms and not a security boundary. The answer names a client and a verb from fixed lists, never a word of
 * the command, so no password or host can leave through it.
 */
import { clientOf, copiesTo } from './prodclients'
import { commandsOf, startedBy, withArgs } from './prodshell'
import type { Command, Started, Vars } from './prodshell'
import { UNKNOWN, worst } from './prodsql'
import type { Effect } from './prodsql'

export type Found = { action: Effect['action']; client: string; verb: string }

/** A line without one of these starts no client: the cheap test made before the line is read letter by letter. */
const MAY_START_CLIENT = /\b(curl|wget|https?|psql|pg_\w+|createdb|dropdb|mysql(dump|admin)?|mariadb|mongo\w*|redis-cli|kubectl|helm|ssh|scp|sftp|rsync|kafka[\w.-]*|kcat|kafkacat)\b/
const SHELLS = /^(bash|sh|zsh|dash)$/
const MAX_NESTED = 3

/** The variables that tell a client where to go, by client. */
const OWN_VARIABLES: ReadonlyArray<[RegExp, RegExp]> = [
  [/^(psql|pg_\w+|createdb|dropdb)$/, /^PG/],
  [/^(mysql|mariadb)/, /^MYSQL/],
  [/^redis-cli$/, /^REDIS/],
  [/^mongo/, /^MONGO/],
  [/^(kubectl|helm)$/, /^KUBE/],
]

/** The words that say where the client goes: not the data it sends, which may quote any host. */
function addressText(name: string, { args, prefix }: Started, command: Command, vars: Vars): string {
  const own = OWN_VARIABLES.find(([client]) => client.test(name))?.[1]
  const env = [...vars].filter(([key]) => own?.test(key) === true).map(([key, value]) => `${key}=${value}`)
  const isData = (i: number): boolean => name === 'curl' && /^(-[A-Za-z0-9#]*d|--data[\w-]*|--json|-F|--form[\w-]*)$/.test(args[i - 1] ?? '')
  const words = args.filter((_, i) => !isData(i))

  return [...prefix, ...env, ...words, ...(name === 'ssh' ? [command.input ?? ''] : [])].join(' ')
}

/** A copy is production's business where it lands: with the host in a source only, it is a read. */
function isDownload({ name, args }: Started, pattern: RegExp): boolean {
  if (name !== 'scp' && name !== 'rsync') return false
  const last = copiesTo(name, args)

  return !(last.includes(':') && pattern.test(last))
}

type Nested = { script: string | undefined; args: string[] }

/** The shell text a command hands to another shell of this machine, and the words that text gets; undefined when it hands none. */
function nestedScript({ name, args }: Started, command: Command): Nested | undefined {
  if (name === 'eval') return { script: args.join(' '), args: [] }
  // a script the same line wrote, run by its path
  if (!SHELLS.test(name)) {
    const own = command.written(command.words[0] ?? '')

    return own === undefined ? undefined : { script: own, args: command.words.slice(1) }
  }
  const at = args.findIndex(a => /^-[a-z]*c$/.test(a))
  if (at >= 0) return { script: args[at + 1], args: args.slice(at + 3) }
  const file = args.findIndex(a => !a.startsWith('-'))

  return { script: command.input ?? command.written(args[file] ?? ''), args: args.slice(file + 1) }
}

/** What one command does on production; `context` is the cluster an earlier `use-context` chose. */
function foundBy(command: Command, started: Started, pattern: RegExp, vars: Vars, context: string): Found[] {
  const read = clientOf(started.name)
  if (read === undefined) return []
  const chosen = /^(kubectl|helm)$/.test(started.name) ? ` ${context}` : ''
  if (!pattern.test(`${addressText(started.name, started, command, vars)}${chosen}`)) return []
  const effect = isDownload(started, pattern) ? { action: 'read' as const, verb: '' } : read(started.args, command)

  return [{ action: effect.action, client: started.name, verb: effect.verb }]
}

function foundIn(script: string, pattern: RegExp, vars: Vars, depth: number): Found[] {
  let context = ''

  return commandsOf(script, vars).flatMap(command => {
    const started = startedBy(command.words)
    const nested = nestedScript(started, command)
    if (nested?.script !== undefined) {
      // a variable set for the shell, or for its container, holds inside it
      const inside = new Map([...vars, ...started.prefix.map(p => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)] as const)])

      return depth < MAX_NESTED ? foundIn(nested.script, pattern, withArgs(inside, nested.args), depth + 1) : []
    }
    const chosen = started.name === 'kubectl' ? started.args.indexOf('use-context') : -1
    if (chosen >= 0) context = started.args[chosen + 1] ?? ''

    return foundBy(command, started, pattern, vars, context)
  })
}

/** What the line does on production, the worst of its commands; undefined when none of them reaches it. */
export function classify(command: string, pattern: RegExp): Found | undefined {
  if (!MAY_START_CLIENT.test(command)) return undefined
  try {
    const found = foundIn(command, pattern, new Map(), 0)
    const top = worst(found.map(f => ({ action: f.action, verb: f.verb })))

    return found.find(f => f.action === top.action)
  } catch {
    // a line this cannot read, which names production, is one nobody can vouch for
    return pattern.test(command) ? { action: UNKNOWN.action, client: 'shell', verb: '' } : undefined
  }
}
