/**
 * Splits a shell line into its simple commands, enough to tell which program is started with which words and input.
 * Quotes are read, so a separator inside one does not split. It is no shell: what it cannot follow stays as written.
 */
export type Command = {
  words: string[]
  /** What the command reads: a heredoc or here-string, or a file it cannot be told from. */
  input: string | undefined
  hasFileInput: boolean
  /** The text of a file written earlier on the line, by its name as written. */
  written: (path: string) => string | undefined
  /** Whether it redirects output into a file, and the last one named. */
  hasFileOutput: boolean
  target: string | undefined
  isAppend: boolean
  /** The command whose output is piped into it. */
  piped: Command | undefined
}

/** What the line has set so far: variables, positional ones by number, and under `()` and `>` the functions and files it wrote. */
export type Vars = Map<string, string>

/** Stands for the output of `$(…)`: its text cannot be known. */
export const SUBSTITUTED = '$(…)'
const MAX_DEPTH = 4
const ASSIGNMENT = /^([A-Za-z_]\w*)=(.*)$/s
const VARIABLE = /^\$(?:([A-Za-z_]\w*|[1-9@*])|\{([A-Za-z_]\w*|[1-9@*])(?:\[[@*]\])?(?::?[-?=+][^}]*)?\})/
const FUNCTION_HEAD = /^\(\s*\)\s*\{/
/** Separates the words of `$@` in the variables. */
const EACH = '\u0000'

type Reader = {
  text: string
  at: number
  vars: Vars
  depth: number
  found: Command[]
  command: Command
  word: string | undefined
  /** Whether the redirection to a file appends. */
  isAppend: boolean
  /** What the next word is when it follows a redirection. */
  redirect: 'none' | 'in' | 'out' | 'string' | 'heredoc'
  heredocs: Array<{ command: Command; end: string }>
}

const blank = (vars: Vars, piped?: Command): Command => ({ words: [], input: undefined, hasFileInput: false, written: path => vars.get(`>${path}`), hasFileOutput: false, target: undefined, isAppend: false, piped })

function add(r: Reader, text: string): void {
  r.word = (r.word ?? '') + text
}

function endWord(r: Reader): void {
  const word = r.word
  r.word = undefined
  if (word === undefined) return
  const redirect = r.redirect
  r.redirect = 'none'
  if (redirect === 'none') r.command.words.push(word)
  else if (redirect === 'heredoc') r.heredocs.push({ command: r.command, end: word })
  else if (redirect === 'string') r.command.input = word
  else if (redirect === 'in') {
    r.command.input ??= r.command.written(word)
    r.command.hasFileInput = r.command.input === undefined && word !== '/dev/null'
  } else if (word !== '/dev/null' && !word.startsWith('&')) {
    r.command.hasFileOutput = true
    r.command.target = word
    r.command.isAppend = r.isAppend
  }
}

/** Programs that change a file they are given. */
const REWRITES = /^(tee|cp|mv|rm|truncate|dd|sed|patch|install|ln)$/

/** A file written by anything but `cat <<EOF` no longer holds the text kept for it. */
function forget(vars: Vars, command: Command, isHeredoc: boolean): void {
  if (command.target !== undefined && !isHeredoc) vars.delete(`>${command.target}`)
  if (REWRITES.test(command.words[0] ?? '')) for (const word of command.words) vars.delete(`>${word}`)
}

/** A line of assignments alone (or `export`, `local`…) sets variables for what follows; a `for` names the words its variable takes. */
function remember(vars: Vars, words: readonly string[]): void {
  if (words[0] === 'for' && words[2] === 'in') vars.set(words[1] ?? '', words.slice(3).join(' '))
  const isDeclared = /^(export|local|readonly|declare|typeset)$/.test(words[0] ?? '')
  const set = isDeclared ? words.slice(1).filter(w => !w.startsWith('-')) : words
  if (!set.every(w => ASSIGNMENT.test(w))) return
  for (const word of set) {
    const [, name, value] = ASSIGNMENT.exec(word) as RegExpExecArray
    vars.set(name as string, value as string)
  }
}

/** `vars` with `args` as `$1`… and `$@`: what a function or a script gets. */
export function withArgs(vars: Vars, args: readonly string[]): Vars {
  const set = new Map(vars)
  for (let i = 1; i <= 9; i += 1) set.set(String(i), args[i - 1] ?? '')

  return set.set('@', args.join(EACH)).set('*', args.join(' '))
}

/** A call of a function written on the line: the commands of its body, with the words of the call as `$1`… */
function callOf(r: Reader, command: Command): Command[] | undefined {
  const body = r.vars.get(`${command.words[0]}()`)
  if (body === undefined || r.depth >= MAX_DEPTH) return undefined

  return commandsOf(body, withArgs(r.vars, command.words.slice(1)), r.depth + 1)
}

function endCommand(r: Reader, isPipe = false): void {
  endWord(r)
  r.redirect = 'none'
  const done = r.command
  const isEmpty = done.words.length === 0 && !done.hasFileOutput && done.input === undefined
  if (!isEmpty) {
    r.found.push(...(callOf(r, done) ?? [done]))
    remember(r.vars, done.words)
    forget(r.vars, done, done.words[0] === 'cat' && r.heredocs.some(h => h.command === done))
  }
  r.command = blank(r.vars, isPipe ? (isEmpty ? done.piped : done) : undefined)
}

/** The index of the bracket that closes the one opened before `from`, skipping quoted text. */
function closing(text: string, from: number, opener = '(', closer = ')'): number {
  let open = 1
  let quote = ''
  for (let i = from; i < text.length; i += 1) {
    const c = text[i] as string
    if (c === '\\' && quote !== "'") i += 1
    else if (quote !== '') quote = c === quote ? '' : quote
    else if (c === "'" || c === '"') quote = c
    else if (c === opener) open += 1
    else if (c === closer && (open -= 1) === 0) return i
  }

  return text.length
}

/** A value put in: `$@` stays one word each, and an unquoted value splits at its blanks as in a shell. */
function insert(r: Reader, value: string, isQuoted: boolean): void {
  const parts = value.includes(EACH) ? value.split(EACH) : isQuoted || !/\s/.test(value) ? [value] : value.split(/\s+/).filter(p => p !== '')
  parts.forEach((part, i) => {
    if (i > 0) endWord(r)
    add(r, part)
  })
}

/** `$(…)`, backticks or a variable at the reader: the commands inside are found too, a known variable is put in. */
function expansion(r: Reader, isQuoted = false): void {
  const rest = r.text.slice(r.at)
  const isTick = rest[0] === '`'
  if (isTick || rest.startsWith('$(')) {
    const from = r.at + (isTick ? 1 : 2)
    const end = isTick ? r.text.indexOf('`', from) : closing(r.text, from)
    const stop = end < 0 ? r.text.length : end
    if (r.depth < MAX_DEPTH) r.found.push(...commandsOf(r.text.slice(from, stop), new Map(r.vars), r.depth + 1))
    add(r, SUBSTITUTED)
    r.at = stop + 1

    return
  }
  const match = VARIABLE.exec(rest.slice(0, 200))
  const value = match === null ? undefined : r.vars.get((match[1] ?? match[2]) as string)
  if (value === undefined) add(r, match?.[0] ?? '$')
  // an assignment keeps its value whole
  else insert(r, value, isQuoted || /^\w+=/.test(r.word ?? ''))
  r.at += match?.[0].length ?? 1
}

function doubleQuoted(r: Reader): void {
  add(r, '')
  r.at += 1
  while (r.at < r.text.length && r.text[r.at] !== '"') {
    const c = r.text[r.at] as string
    const after = r.text[r.at + 1] ?? ''
    if (c === '$' || c === '`') expansion(r, true)
    else if (c === '\\' && '"\\$`\n'.includes(after)) {
      if (after !== '\n') add(r, after)
      r.at += 2
    } else {
      add(r, c)
      r.at += 1
    }
  }
  r.at += 1
}

/** `cat > file <<EOF` keeps the text under the file's name; an append to a file this line did not write stays unknown. */
function keep(vars: Vars, path: string, text: string, isAppend: boolean): void {
  const before = vars.get(`>${path}`)
  if (!isAppend) vars.set(`>${path}`, text)
  else if (before !== undefined) vars.set(`>${path}`, `${before}\n${text}`)
}

/** The bodies of the heredocs named on the line that just ended. */
function heredocBodies(r: Reader): void {
  for (const { command, end } of r.heredocs) {
    const lines: string[] = []
    while (r.at < r.text.length) {
      const stop = r.text.indexOf('\n', r.at)
      const line = r.text.slice(r.at, stop < 0 ? r.text.length : stop)
      r.at = stop < 0 ? r.text.length : stop + 1
      if (line.trim() === end) break
      lines.push(line)
    }
    command.input = lines.join('\n')
    if (command.words[0] === 'cat' && command.target !== undefined) keep(r.vars, command.target, command.input, command.isAppend)
  }
  r.heredocs = []
}

function redirection(r: Reader): void {
  if (r.word !== undefined && /^\d*&?$/.test(r.word)) r.word = undefined
  endWord(r)
  const rest = r.text.slice(r.at, r.at + 3)
  const operator = /^(<<<|<<-|<<|<|>>|>\||>)/.exec(rest)?.[0] as string
  r.at += operator.length
  if (r.text[r.at] === '&') {
    add(r, '&')
    r.at += 1
  }
  if (r.text[r.at] === '(') return
  r.isAppend = operator === '>>'
  r.redirect = operator === '<<<' ? 'string' : operator.startsWith('<<') ? 'heredoc' : operator === '<' ? 'in' : 'out'
}

function quoted(r: Reader): void {
  const end = r.text.indexOf("'", r.at + 1)
  const stop = end < 0 ? r.text.length : end
  add(r, r.text.slice(r.at + 1, stop))
  r.at = stop + 1
}

/** `name() { … }` or `function name { … }`: the body, which starts at `from`, is kept under the name and read only where it is called. */
function defineFunction(r: Reader, from: number): void {
  endWord(r)
  const name = r.command.words.pop()
  if (r.command.words[0] === 'function') r.command.words = []
  const end = closing(r.text, from, '{', '}')
  if (name !== undefined) r.vars.set(`${name}()`, r.text.slice(from, end))
  r.at = end + 1
}

/** `name=( … )`: the words are kept apart, to stand one by one where `"${name[@]}"` is used; after `+=` nothing is known. */
function defineArray(r: Reader): void {
  const [, name = '', added] = /^(\w+?)(\+?)=$/.exec(r.word as string) as RegExpExecArray
  r.word = undefined
  const end = closing(r.text, r.at)
  const commands = commandsOf(r.text.slice(r.at, end), new Map(r.vars), r.depth + 1)
  // `ids=($(psql …))` runs psql here and now
  r.found.push(...commands)
  const words = commands.flatMap(c => c.words)
  if (added === '') r.vars.set(name, words.join(EACH))
  else r.vars.delete(name)
  r.at = end + 1
}

function step(r: Reader): void {
  const c = r.text[r.at] as string
  if (c === "'") return quoted(r)
  if (c === '"') return doubleQuoted(r)
  if (c === '$' || c === '`') return expansion(r)
  if (c === '<' || c === '>') return redirection(r)
  r.at += 1
  if (c === '\\') {
    const after = r.text[r.at] ?? ''
    r.at += 1
    if (after !== '\n') add(r, after)
  } else if (c === ' ' || c === '\t' || c === '\r') endWord(r)
  else if (c === '#' && r.word === undefined) {
    const stop = r.text.indexOf('\n', r.at)
    r.at = stop < 0 ? r.text.length : stop
  } else if (c === '\n') {
    endCommand(r)
    heredocBodies(r)
  } else if (c === '&' && r.text[r.at] === '>') return
  else if (c === '|' && r.text[r.at] !== '|') endCommand(r, true)
  else if (c === '(' && /^\w+\+?=$/.test(r.word ?? '') && r.depth < MAX_DEPTH) defineArray(r)
  else if (c === '(' && FUNCTION_HEAD.test(r.text.slice(r.at - 1, r.at + 20))) defineFunction(r, r.text.indexOf('{', r.at) + 1)
  else if (c === '{' && r.word === undefined && r.command.words[0] === 'function' && r.command.words.length === 2) defineFunction(r, r.at)
  else if (c === ';' || c === '&' || c === '|' || c === '(' || c === ')') endCommand(r)
  else add(r, c)
}

/** The simple commands of `text`, those inside `$(…)` included, in the order they are written. */
export function commandsOf(text: string, vars: Vars = new Map(), depth = 0): Command[] {
  const r: Reader = { text, at: 0, vars, depth, found: [], command: blank(vars), word: undefined, isAppend: false, redirect: 'none', heredocs: [] }
  while (r.at < text.length) step(r)
  endCommand(r)

  return r.found
}

const KEYWORDS = /^(do|then|else|elif|if|while|until|!|time|\{|\}|fi|done)$/
/** Programs that start another: their own options, and which of them take a value. */
const WRAPPERS: Readonly<Record<string, RegExp>> = {
  sudo: /^(-[AbEHiKklnPSsVv]*[ugCprtUDhT]|--(user|group|prompt|chdir|host|role|type|other-user))$/,
  sshpass: /^-[pfdP]$/,
  env: /^-[uC]$/,
  timeout: /^(-[ks]|--(kill-after|signal))$/,
  nice: /^-n$/,
  ionice: /^-[cnp]$/,
  nohup: /^$/,
  setsid: /^$/,
  stdbuf: /^-[ioe]$/,
  exec: /^-a$/,
  command: /^$/,
  xargs: /^-[IndPLsEa]$/,
  flock: /^-[wE]$/,
  watch: /^-n$/,
  unbuffer: /^$/,
}
/** Wrappers whose first plain word is their own: a duration or a lock file. */
const HAS_OPERAND = /^(timeout|flock)$/
/** The options of `docker run` and `docker exec` that take the next word. */
const CONTAINER_TAKES = /^(-[a-z]*[evwupmhl]|--(env|env-file|volume|workdir|user|name|network|publish|entrypoint|hostname|label|platform|memory|mount|cpus|file|project-name|profile|restart|add-host|pull|gpus|shm-size|link|cap-add|ulimit|dns))$/

export type Started = { name: string; args: string[]; prefix: string[]; container?: 'run' | 'exec' }

export const basename = (word: string): string => word.slice(word.lastIndexOf('/') + 1)

/** Where the program's own word is, past keywords, assignments and wrappers; the assignments go into `prefix`. */
function programAt(words: readonly string[], prefix: string[]): number {
  let at = 0
  while (at < words.length) {
    const word = words[at] as string
    const takes = WRAPPERS[basename(word)]
    if (ASSIGNMENT.test(word)) prefix.push(word)
    else if (!KEYWORDS.test(word) && takes === undefined) break
    at += 1
    if (takes === undefined) continue
    // `command -v x` only asks where x is
    if (word === 'command' && /^-[vV]$/.test(words[at] ?? '')) return words.length
    while ((words[at] ?? '').startsWith('-')) at += takes.test(words[at] as string) ? 2 : 1
    if (HAS_OPERAND.test(basename(word))) at += 1
  }

  return at
}

/** The clients and the shells: what a container may run that needs reading. */
const KNOWN_PROGRAM = /^(curl|wget|https?|psql|pg_dump|pg_dumpall|pg_restore|createdb|dropdb|mysql|mariadb|mysqladmin|mysqldump|mongo|mongosh|mongodump|mongoexport|mongorestore|mongoimport|redis-cli|kubectl|helm|ssh|scp|sftp|rsync|kcat|kafkacat|kafka-[\w-]+(\.sh)?|bash|sh|zsh|dash)$/
/** The program a word names, also as an image: `bitnami/kubectl:1.30`. */
const programOf = (word: string): string => basename(word).replace(/[:@].*$/, '')

/** The words a container runs for `docker run|exec`, and the variables it is given; undefined for any other docker command. */
function inContainer(args: readonly string[]): { words: string[]; env: string[]; verbAt: number } | undefined {
  const verb = args.findIndex(a => a === 'run' || a === 'exec')
  if (verb < 0) return undefined
  const env: string[] = []
  let at = verb + 1
  for (; (args[at] ?? '').startsWith('-'); at += 1) {
    const arg = args[at] as string
    const value = /^(-e|--env)$/.test(arg) ? args[at + 1] : /^(?:--env=|-e)(\w+=.*)$/s.exec(arg)?.[1]
    if (value !== undefined && ASSIGNMENT.test(value)) env.push(value)
    if (CONTAINER_TAKES.test(arg)) at += 1
  }

  // the word here names the container or the image
  return { words: args.slice(at + 1), env, verbAt: verb }
}

/** The program a command starts, past keywords, assignments, wrappers and a container. */
export function startedBy(words: readonly string[]): Started {
  const prefix: string[] = []
  const at = programAt(words, prefix)
  const name = basename(words[at] ?? '')
  const args = words.slice(at + 1)
  const inner = /^(docker|podman|docker-compose)$/.test(name) ? inContainer(args) : undefined
  if (inner === undefined) return { name, args, prefix }
  const own = startedBy(inner.words)
  // the image may be the client itself, or an option not known here may have shifted the words: then the first name that counts is taken
  const from = KNOWN_PROGRAM.test(own.name) ? -1 : args.findIndex((a, i) => i > inner.verbAt && KNOWN_PROGRAM.test(programOf(a)))
  const started = from < 0 ? own : { name: programOf(args[from] as string), args: args.slice(from + 1), prefix: [] }

  return { ...started, prefix: [...prefix, ...inner.env, ...started.prefix], container: args[inner.verbAt] as 'run' | 'exec' }
}
