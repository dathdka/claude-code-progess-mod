/** What the session has seen, for the witness: the user's prompts, the calls with what came back, and subagents' reports. */
export type Entry = { n: number; tool: string; ask: string; out: string; isError: boolean; isCut: boolean }
/** `dropped` = older entries left the ledger for room; `next` = the number of the next one; `isPartial` = the conversation began before the ledger did. */
export type Ledger = { entries: readonly Entry[]; next: number; dropped: number; isPartial: boolean }

export const EMPTY_LEDGER: Ledger = { entries: [], next: 1, dropped: 0, isPartial: false }
/** The entry of the user's own words: what they stated needs no other evidence. */
export const PROMPT_ENTRY = 'user'

/** The start and the end of what was asked: a long script ends with what it runs. */
const ASK_HEAD_MAX = 700
const ASK_TAIL_MAX = 300
/** The start and the end of an output are kept: a listing opens with what it lists, a run ends with its verdict. */
const HEAD_MAX = 700
const TAIL_MAX = 900
const PROMPT_MAX = 2000
const LEDGER_MAX = 60_000
/** Characters an entry takes beside its texts, about. */
const ENTRY_OVERHEAD = 24
const CUT = '\n[… cut …]\n'
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

const clean = (text: string): string => text.replace(ANSI, '').replace(CONTROL, ' ')
const sizeOf = (e: Entry): number => e.ask.length + e.out.length + ENTRY_OVERHEAD

export function clip(text: string, head: number, tail: number): { text: string; isCut: boolean } {
  return text.length <= head + tail ? { text, isCut: false } : { text: `${text.slice(0, head)}${CUT}${text.slice(text.length - tail)}`, isCut: true }
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** What a call was asked, in one readable text: the command, or the path with what was written there. */
export function askOf(tool: string, input: unknown): string {
  const o = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const path = textOf(o.file_path) || textOf(o.notebook_path)
  if (tool === 'Bash') return textOf(o.command)
  if (path !== '') return [path, textOf(o.new_string) || textOf(o.content) || textOf(o.new_source)].filter(t => t !== '').join('\n')
  try {
    return JSON.stringify(o)
  } catch {
    return ''
  }
}

/** What a call gave back, as text: the text the model read where there is one, else the streams of a command or the plain result. */
export function outOf(ran: { result?: unknown; text?: string; deny?: string }): string {
  if (ran.deny !== undefined) return `denied: ${ran.deny}`
  if (typeof ran.text === 'string') return ran.text
  if (typeof ran.result === 'string') return ran.result
  const { stdout, stderr } = (typeof ran.result === 'object' && ran.result !== null ? ran.result : {}) as { stdout?: unknown; stderr?: unknown }
  if (typeof stdout === 'string' || typeof stderr === 'string') return [stdout, stderr].filter(t => typeof t === 'string' && t !== '').join('\n')
  try {
    return JSON.stringify(ran.result) ?? ''
  } catch {
    return ''
  }
}

/** The ledger with one more entry; the oldest go when it grows past its size. */
export function withEntry(ledger: Ledger, seen: { tool: string; ask: string; out: string; isError: boolean }): Ledger {
  const isPrompt = seen.tool === PROMPT_ENTRY
  const ask = isPrompt ? clip(clean(seen.ask), PROMPT_MAX, 0) : clip(clean(seen.ask), ASK_HEAD_MAX, ASK_TAIL_MAX)
  const out = clip(clean(seen.out), HEAD_MAX, TAIL_MAX)
  const entries = [...ledger.entries, { n: ledger.next, tool: seen.tool, ask: ask.text, out: out.text, isError: seen.isError, isCut: ask.isCut || out.isCut }]
  let size = entries.reduce((sum, e) => sum + sizeOf(e), 0)
  let first = 0
  while (size > LEDGER_MAX && first < entries.length - 1) {
    size -= sizeOf(entries[first] as Entry)
    first += 1
  }

  return { ...ledger, entries: entries.slice(first), next: ledger.next + 1, dropped: ledger.dropped + first }
}

/** The ledger as the model reads it. */
export function ledgerText({ entries, dropped, isPartial }: Ledger): string {
  const head = isPartial ? ['(older entries are not shown: the conversation began before this record)'] : dropped === 0 ? [] : [`(${dropped} older entries are not shown)`]

  return [...head, ...entries.map(e => (e.tool === PROMPT_ENTRY ? `#${e.n} the user wrote: ${e.ask}` : `#${e.n} ${e.tool}${e.isError ? ' FAILED' : ''}: ${e.ask}\n-> ${e.out === '' ? '(no output)' : e.out}`))].join('\n\n')
}
