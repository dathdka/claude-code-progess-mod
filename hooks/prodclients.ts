/** What each network or database client does with the words and input it is started with. */
import { SUBSTITUTED, basename, commandsOf, startedBy } from './prodshell'
import type { Command } from './prodshell'
import { READ, UNKNOWN, mongoEffect, sqlEffect, worst, write } from './prodsql'
import type { Effect } from './prodsql'

/** A word whose value only the shell knows. */
const isHidden = (word: string): boolean => word === SUBSTITUTED || /^\$(@|\*|\{?\w+(\[[@*]\])?\}?)$/.test(word)

/**
 * Letters of options that take no value, so one of them may stand before the letter looked for. Any other letter
 * starts a value: the `ureader` of `-Ureader` is no bundle of flags.
 */
const FLAGS = 'aAbBeEHIklnNqsSgGivLrtxXzwW01#46'

/**
 * The values an option got: `--name v`, `--name=v`, `-n v`, `-nv` and, at the end of a bundle of letters, `-abn v`.
 * `long` is its long name, `letter` the short one ('' for none), `flags` the program's letters without a value.
 */
export function valuesOf(args: readonly string[], letter: string, long: string, flags = FLAGS): string[] {
  const bundle = letter === '' ? undefined : new RegExp(`^-[${flags}]*?${letter}(.*)$`, 's')

  return args.flatMap((arg, i) => {
    const next = args[i + 1] ?? ''
    if (arg === `--${long}`) return [next]
    if (long !== '' && arg.startsWith(`--${long}=`)) return [arg.slice(long.length + 3)]
    const attached = arg.startsWith('--') ? undefined : bundle?.exec(arg)?.[1]

    return attached === undefined ? [] : [attached === '' ? next : attached.replace(/^=/, '')]
  })
}

/** The first word that is no option, skipping the values of the options in `takes`. */
export function firstPlain(args: readonly string[], takes: RegExp): number {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as string
    if (!arg.startsWith('-')) return i
    if (takes.test(arg)) i += 1
  }

  return -1
}

/** The words that are neither an option nor the value of one in `takes`. */
export function operands(args: readonly string[], takes: RegExp): string[] {
  const found: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as string
    if (!arg.startsWith('-')) found.push(arg)
    else if (takes.test(arg)) i += 1
  }

  return found
}

const SCP_TAKES = /^-[346ABCOpqrTv]*[cDFiJloPSX]$/
const RSYNC_TAKES = /^(-[a-zA-Z]*[efTBM]|--(rsh|exclude|include|filter|exclude-from|include-from|files-from|rsync-path|log-file|bwlimit|chown|chmod|port|password-file|timeout|compare-dest|copy-dest|link-dest|backup-dir|suffix|max-size|min-size|temp-dir|partial-dir|max-delete|out-format))$/
const KUBE_TAKES = /^(-n|--namespace|--context|--kubeconfig|--cluster|-s|--server|--user|--token|-l|--selector|-o|--output|--as|-c|--container)$/

/** Where a copy lands: its last word that is no option and no option's value. */
export const copiesTo = (name: string, args: readonly string[]): string => operands(args, name === 'scp' ? SCP_TAKES : RSYNC_TAKES).pop() ?? ''

/** The text a command reads: its heredoc, or what an `echo` or `printf` pipes in; undefined when there is input nobody can read here. */
function inputText(command: Command): { text: string | undefined; isUnread: boolean } {
  if (command.input !== undefined) return { text: command.input, isUnread: false }
  if (command.hasFileInput) return { text: undefined, isUnread: true }
  const from = command.piped
  if (from === undefined) return { text: undefined, isUnread: false }
  if (from.input !== undefined && basename(from.words[0] ?? '') === 'cat') return { text: from.input, isUnread: false }
  const [name, ...args] = from.words
  if (name !== 'echo' && name !== 'printf') return { text: undefined, isUnread: true }

  return { text: args.filter(a => !/^(-[neE]+|%s(\\n)?)$/.test(a)).join(' '), isUnread: false }
}

function scriptEffect(scripts: readonly string[], command: Command, readIt: (script: string) => Effect): Effect {
  if (scripts.length > 0) return worst(scripts.map(s => (isHidden(s.trim()) ? UNKNOWN : readIt(s))))
  const { text, isUnread } = inputText(command)

  return text === undefined || isUnread ? UNKNOWN : readIt(text)
}

function psql(args: readonly string[], command: Command): Effect {
  if (args.some(a => a === '--list' || /^-[aAbeEHnqsStwWxXz01]*l$/.test(a) || a === '--version' || a === '--help')) return READ
  const scripts = valuesOf(args, 'c', 'command')
  const files = valuesOf(args, 'f', 'file').filter(f => f !== '-')
  const texts = files.map(command.written)
  if (texts.includes(undefined)) return UNKNOWN

  return scriptEffect([...scripts, ...(texts as string[])], command, sqlEffect)
}

const mysql = (args: readonly string[], command: Command): Effect => scriptEffect(valuesOf(args, 'e', 'execute'), command, sqlEffect)

function mongo(args: readonly string[], command: Command): Effect {
  const hasFile = args.some(a => /\.js$/.test(a)) || valuesOf(args, 'f', 'file').length > 0

  return hasFile ? UNKNOWN : scriptEffect(valuesOf(args, '', 'eval'), command, mongoEffect)
}

const ES_READ = /\/(_search|_count|_msearch|_mget|_field_caps|_validate\/query|_analyze)(\/|\?|$)/
const ES_WRITE = /\/(_bulk|_delete_by_query|_update_by_query|_reindex)(\/|\?|$)/

/** curl's letters without a value, and the options whose next word is their value. */
const CURL_FLAGS = '012346aBfgGiIjJklLMnNOpqRsSvVZ#:'
const CURL_TAKES = /^(-[012346aBfgGiIjJklLMnNOpqRsSvVZ#:]*[AbcCdDeEFhHKmoPQrtTuUwxXyYz]|--(header|data|data-raw|data-binary|data-urlencode|data-ascii|json|form|form-string|output|user|user-agent|referer|cookie|cookie-jar|write-out|max-time|request|upload-file|config|proxy|cert|key|cacert|connect-timeout|retry|retry-delay|resolve|connect-to|limit-rate|dump-header|range))$/

function curlMethod(args: readonly string[]): string {
  const named = valuesOf(args, 'X', 'request', CURL_FLAGS).pop()
  if (named !== undefined) return named.toUpperCase()
  const has = (letters: string, longs: RegExp): boolean => args.some(a => (a.startsWith('--') ? longs.test(a) : new RegExp(`^-[${CURL_FLAGS}]*[${letters}]`).test(a)))
  if (has('I', /^--head$/)) return 'HEAD'
  if (has('T', /^--upload-file/)) return 'PUT'
  if (has('G', /^--get$/)) return 'GET'

  return has('dF', /^--(data|data-raw|data-binary|data-urlencode|data-ascii|json|form|form-string)(=|$)/) ? 'POST' : 'GET'
}

function httpEffect(method: string, urls: readonly string[]): Effect {
  if (!/^[A-Z]+$/.test(method)) return UNKNOWN
  if (urls.some(u => ES_WRITE.test(u))) return write('bulk')
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return READ
  if (method === 'POST' && urls.some(u => ES_READ.test(u))) return READ
  const known = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)

  return write(known ? method : 'HTTP')
}

function curl(args: readonly string[]): Effect {
  const urls = [...operands(args, CURL_TAKES), ...valuesOf(args, '', 'url')]
  // a whole word only the shell knows may be `-X DELETE`
  return worst([httpEffect(curlMethod(args), urls), urls.some(isHidden) ? UNKNOWN : READ])
}

function wget(args: readonly string[]): Effect {
  const posts = args.some(a => /^--(post-data|post-file|body-data|body-file)/.test(a))

  return httpEffect((valuesOf(args, '', 'method').pop() ?? (posts ? 'POST' : 'GET')).toUpperCase(), args)
}

const HTTPIE_TAKES = /^(-a|-A|-o|--auth|--auth-type|--output|--timeout|--session|--verify|--proxy|--cert)$/

function httpie(args: readonly string[]): Effect {
  const plain = operands(args, HTTPIE_TAKES)
  const named = plain.length > 1 ? /^(get|head|options|post|put|patch|delete)$/i.exec(plain[0] ?? '')?.[1] : undefined

  return httpEffect(named?.toUpperCase() ?? (plain.slice(1).some(a => /^[\w.-]+:?=/.test(a)) ? 'POST' : 'GET'), plain)
}

const REDIS_READ = /^(get|mget|getrange|strlen|keys|scan|[hsz]scan|hget|hgetall|hmget|hkeys|hvals|hlen|hexists|lrange|llen|lindex|smembers|sismember|scard|zrange|zrevrange|zrangebyscore|zcard|zcount|zscore|zrank|ttl|pttl|type|exists|info|ping|dbsize|memory|object|xlen|xrange|xinfo|slowlog|time|role)$/
const REDIS_WRITE = /^(set|setex|setnx|mset|del|unlink|expire|pexpire|expireat|persist|rename|incr\w*|decr\w*|append|hset|hmset|hdel|lpush|rpush|lpop|rpop|lrem|ltrim|lset|sadd|srem|spop|zadd|zrem|xadd|xdel|xtrim|flushall|flushdb|shutdown|publish|eval|evalsha|restore|migrate|move|copy|swapdb|replicaof|slaveof|failover)$/

function redis(args: readonly string[]): Effect {
  if (args.some(a => a === '--scan' || a === '--bigkeys' || a === '--stat' || a === '--version')) return READ
  const at = firstPlain(args, /^-(h|p|a|n|u|s|r|i|-user|-pass)$/)
  const name = (args[at] ?? '').toLowerCase()
  if (name === 'config' || name === 'client' || name === 'script') return /^(get|list|info|exists)$/i.test(args[at + 1] ?? '') ? READ : write(name)
  if (REDIS_READ.test(name)) return READ

  return REDIS_WRITE.test(name) ? write(name.toUpperCase()) : UNKNOWN
}

const KUBE_READ = /^(get|describe|logs|top|explain|version|api-resources|api-versions|auth|diff|events|wait|cluster-info|port-forward|config|completion|help)$/
const KUBE_WRITE = /^(apply|create|delete|patch|scale|edit|replace|set|label|annotate|cordon|uncordon|drain|taint|autoscale|expose|run)$/
function kubectl(args: readonly string[], command: Command): Effect {
  if (args.some(a => /^--dry-run(=(client|server))?$/.test(a))) return READ
  const at = firstPlain(args, KUBE_TAKES)
  const verb = args[at] ?? ''
  const after = args[at + 1] ?? ''
  if (verb === 'exec') {
    const dash = args.indexOf('--')

    // the words go to the container as they are: joining them again would lose their quotes. A `>` behind them writes here, not there
    return dash < 0 ? UNKNOWN : commandEffect({ ...command, words: args.slice(dash + 1), hasFileOutput: false }, 0)
  }
  if (verb === 'cp') return (operands(args, KUBE_TAKES).pop() ?? '').includes(':') ? write('cp') : READ
  if (verb === 'rollout') return /^(status|history)$/.test(after) ? READ : write('rollout')
  // the next calls go to that cluster without naming it
  if (verb === 'config' && after === 'use-context') return UNKNOWN
  if (KUBE_READ.test(verb)) return READ

  return KUBE_WRITE.test(verb) ? write(verb) : UNKNOWN
}

function helm(args: readonly string[]): Effect {
  const verb = args[firstPlain(args, /^(-n|--namespace|--kube-context|--kubeconfig)$/)] ?? ''
  if (args.includes('--dry-run') || /^(list|ls|status|get|history|show|template|lint|search|repo|version|diff|env)$/.test(verb)) return READ

  return /^(install|upgrade|uninstall|delete|rollback)$/.test(verb) ? write(verb) : UNKNOWN
}

const LOOKS = /^(cat|ls|ll|grep|egrep|zgrep|zcat|rg|tail|head|less|df|du|ps|free|uptime|wc|sort|uniq|awk|cut|tr|jq|find|journalctl|date|hostname|whoami|id|echo|printf|cd|pwd|true|test|\[|stat|file|which|netstat|ss|nslookup|dig|ping|column|md5sum|sha256sum|printenv|top|sed)$/
const CHANGES = /^(rm|mv|cp|tee|kill|pkill|killall|reboot|shutdown|chmod|chown|mkdir|rmdir|touch|truncate|dd|ln|apt|apt-get|yum|pip|npm|crontab)$/

/** One command of a shell on another machine, when it is no client of its own. */
function shellEffect(name: string, args: readonly string[]): Effect {
  if (name === 'sed' && args.some(a => /^(-[nErsuz]*i|--in-place)/.test(a))) return write('sed -i')
  if (name === 'find' && args.some(a => /^-(delete|exec)/.test(a))) return UNKNOWN
  if (name === 'systemctl' || name === 'service') {
    const verb = args.find(a => /^(start|stop|restart|reload|enable|disable|status|is-active|is-enabled|list-units|show|cat)$/.test(a))

    return verb === undefined ? UNKNOWN : /^(start|stop|restart|reload|enable|disable)$/.test(verb) ? write(verb) : READ
  }
  if (name === 'docker') return /^(ps|logs|inspect|stats|images)$/.test(args[0] ?? '') ? READ : /^(restart|stop|start|rm|kill|run)$/.test(args[0] ?? '') ? write('docker') : UNKNOWN
  if (CHANGES.test(name)) return write(name)

  return name === '' || LOOKS.test(name) ? READ : UNKNOWN
}

const MAX_INNER = 3

/** One command of a shell elsewhere: a client, another shell, or a plain program. */
function commandEffect(command: Command, depth: number): Effect {
  if (command.hasFileOutput) return write('file')
  const { name, args, container } = startedBy(command.words)
  // starting a container changes the machine, whatever runs inside
  if (container === 'run') return write('docker')
  if (container === 'exec' && name === '') return UNKNOWN
  const script = /^(bash|sh|zsh|dash)$/.test(name) ? args[args.findIndex(a => /^-[a-z]*c$/.test(a)) + 1] : undefined
  if (script !== undefined && depth < MAX_INNER) return worst(commandsOf(script).map(c => commandEffect(c, depth + 1)))
  const client = clientOf(name)

  return client === undefined ? shellEffect(name, args) : client(args, command)
}

/** What a shell elsewhere (ssh, kubectl exec) does with the text it is given. */
function remoteEffect(script: string, command: Command): Effect {
  const { text, isUnread } = inputText(command)
  if (isUnread) return UNKNOWN
  const lines = [script, text ?? ''].join('\n').trim()
  if (lines === '' || isHidden(lines)) return UNKNOWN

  return worst(commandsOf(lines).map(c => commandEffect(c, 0)))
}

const SSH_TAKES = /^-[1246AaCfGgKkMNnqsTtVvXxYy]*[bcDEeFIiJLlmOoPpQRSWw]$/

function ssh(args: readonly string[], command: Command): Effect {
  const at = firstPlain(args, SSH_TAKES)
  const script = args.slice(at + 1).join(' ')
  const isTunnel = args.slice(0, at).some(a => /^-[fnqT]*N/.test(a))
  if (script === '' && command.input === undefined && command.piped === undefined && isTunnel) return READ

  return remoteEffect(script, command)
}

/** kcat produces when told to, or when it is fed and not told to consume or list. */
function kcat(args: readonly string[], command: Command): Effect {
  if (args.some(a => /^-[eqvuZ]*P/.test(a))) return write('produce')
  const isFed = command.input !== undefined || command.hasFileInput || command.piped !== undefined

  return isFed && !args.some(a => /^-[eqvuZ]*[CLQG]/.test(a)) ? write('produce') : READ
}

const kafka = (name: string) => (args: readonly string[]): Effect => {
  const has = (flags: RegExp): boolean => args.some(a => flags.test(a))
  if (name.includes('console-producer')) return write('produce')
  if (name.includes('console-consumer')) return READ
  if (has(/^--(create|delete|alter|reset-offsets|execute)$/)) return has(/^--dry-run$/) ? READ : write('admin')

  return has(/^--(list|describe|version)$/) ? READ : UNKNOWN
}

/** mysqladmin takes commands as words: a few only look. */
function mysqladmin(args: readonly string[]): Effect {
  const words = operands(args, /^-[hPuS]$/)
  if (words.length === 0) return UNKNOWN

  return words.every(w => /^(ping|status|processlist|extended-status|variables|version)$/.test(w)) ? READ : write('admin')
}

type Client = (args: readonly string[], command: Command) => Effect

const reads: Client = () => READ
const CLIENTS: Readonly<Record<string, Client>> = {
  curl,
  wget,
  http: httpie,
  https: httpie,
  psql,
  pg_dump: reads,
  pg_dumpall: reads,
  pg_restore: args => (valuesOf(args, 'd', 'dbname').length > 0 ? write('restore') : READ),
  createdb: () => write('createdb'),
  dropdb: () => write('dropdb'),
  mysql,
  mariadb: mysql,
  mysqladmin,
  mysqldump: reads,
  mongosh: mongo,
  mongo,
  mongodump: reads,
  mongoexport: reads,
  mongorestore: () => write('restore'),
  mongoimport: () => write('import'),
  'redis-cli': redis,
  kubectl,
  helm,
  ssh,
  kcat,
  kafkacat: kcat,
  sftp: () => UNKNOWN,
  // the copy's direction is judged by the caller, which knows the host
  scp: () => write('copy'),
  rsync: args => (args.some(a => a === '--dry-run' || /^-[A-Za-z]*n/.test(a)) ? READ : write('copy')),
}

/** How the program of this name is read, or undefined when it is no client. */
export function clientOf(name: string): Client | undefined {
  if (/^kafka-[\w-]+(\.sh)?$/.test(name)) return kafka(name)

  return Object.hasOwn(CLIENTS, name) ? CLIENTS[name] : undefined
}
