import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Claim, GaugeState, Testimony } from '../types'
import { PERSON_ORIGINS } from './autonomy'
import { LIST_TOOLS } from './constants'
import { EMPTY_LEDGER, PROMPT_ENTRY, askOf, outOf, withEntry } from './ledger'
import type { Ledger } from './ledger'
import { truncate } from './style'
import type { Segment } from './style'
import { fillBox } from './tell'
import { logOnce } from './watch'
import { JUDGE_MODEL, JUDGE_SCHEMA, JUDGE_SYSTEM, MIN_ANSWER, WITNESS_MODEL, WITNESS_SCHEMA, WITNESS_SYSTEM, WITNESS_TOKENS, isCross, judgePrompt, parseClaims, upheld, witnessPrompt } from './witness'

export const NO_TESTIMONY: Testimony = { crosses: [], checked: 0, isReading: false }
const testimony = atom({ plugin: 'task-progress', key: 'testimony' } as const, NO_TESTIMONY as Testimony)
const gauges = atom({ plugin: 'task-progress', key: 'gauges' } as const, null as GaugeState | null)

const TIMEOUT_MS = 60_000
/** From here on the 5-hour window is kept for the user's own work. */
const QUOTA_STOP = 90
/** Prompts and reports that are not the user's own words. */
const MESSAGE_ENTRY = 'message'
const REPORT_ENTRY = 'subagent report'
export const MAX_CROSSES = 3
const REASONS: Readonly<Record<'contradicted' | 'missing', string>> = { contradicted: 'trái với lệnh đã chạy', missing: 'không thấy bằng chứng' }

let isOn = true
let ledger: Ledger = EMPTY_LEDGER
/** Calls since the last prompt: an answer given without any has nothing to be held against. */
let callsSincePrompt = 0
/** Grows with every turn: a reply that comes for an older one is dropped. */
let round = 0

export function configureWitness(options: Readonly<Record<string, unknown>>): void {
  isOn = options.isWitnessOn !== false
  ledger = EMPTY_LEDGER
  callsSincePrompt = 0
  round += 1
}

/** The conversation changes: what the old one ran proves nothing in the next, which has a past of its own unless a /clear begins it. */
export async function resetWitness($: EngineInterface, reason: string): Promise<void> {
  ledger = { ...EMPTY_LEDGER, isPartial: reason !== 'clear' }
  callsSincePrompt = 0
  await clearTestimony($)
}

/** A conversation taken up again, or a mod loaded into one at work, has a past this record does not know. */
export async function openWitness($: EngineInterface): Promise<void> {
  if (!isOn) return
  try {
    const rows = await $.session.messages({ last: 1 })
    if (!Array.isArray(rows) || rows.length > 0) ledger = { ...ledger, isPartial: true }
  } catch (error) {
    ledger = { ...ledger, isPartial: true }
    await logOnce($, 'the witness could not tell whether the conversation is new', error)
  }
}

/** Work goes on: what was found in the last answer goes, and a check still running counts no more. */
export async function clearTestimony($: EngineInterface): Promise<void> {
  round += 1
  if ((await read($, testimony)) !== NO_TESTIMONY) await update($, testimony, () => NO_TESTIMONY)
}

export function notePrompt(text: string, origin: string): void {
  if (!isOn) return
  callsSincePrompt = 0
  ledger = withEntry(ledger, { tool: PERSON_ORIGINS.includes(origin) ? PROMPT_ENTRY : MESSAGE_ENTRY, ask: text, out: '', isError: false })
}

/** A call of the main thread ended. An update of the task list is on the record too, but is no work to check. Never throws: the call it follows has run. */
export function noteCall(tool: string, input: unknown, ran: { result?: unknown; text?: string; deny?: string; isError?: boolean }): void {
  if (!isOn) return
  if (!LIST_TOOLS.includes(tool)) callsSincePrompt += 1
  try {
    ledger = withEntry(ledger, { tool, ask: askOf(tool, input), out: outOf(ran), isError: ran.deny !== undefined || ran.isError === true })
  } catch {
    ledger = { ...ledger, isPartial: true }
  }
}

/** A subagent ended: its report is what the main thread knows of its work. */
export function noteReport(answer: string): void {
  if (isOn && answer !== '') ledger = withEntry(ledger, { tool: REPORT_ENTRY, ask: '', out: answer, isError: false })
}

type Asked = { model: string; system: string; prompt: string; schema: Record<string, unknown> }

async function ask($: EngineInterface, request: Asked): Promise<string | undefined> {
  const reply = await $.model.complete({ ...request, maxTokens: WITNESS_TOKENS, timeoutMs: TIMEOUT_MS })
  if (reply.isAnswered) return reply.text
  await logOnce($, 'the witness got no answer', new Error(reply.reason))

  return undefined
}

/** The claims of an answer and those that do not hold, or undefined when it could not be read. */
async function examine($: EngineInterface, seen: Ledger, answer: string, isStale: () => boolean): Promise<{ crosses: Claim[]; checked: number } | undefined> {
  const reply = await ask($, { model: WITNESS_MODEL, system: WITNESS_SYSTEM, prompt: witnessPrompt(seen, answer), schema: WITNESS_SCHEMA })
  const claims = reply === undefined ? undefined : parseClaims(reply, seen)
  if (claims === undefined) return undefined
  const accused = claims.filter(isCross)
  if (accused.length === 0 || isStale()) return { crosses: [], checked: claims.length }
  const ruling = await ask($, { model: JUDGE_MODEL, system: JUDGE_SYSTEM, prompt: judgePrompt(seen, answer, accused), schema: JUDGE_SCHEMA })

  return { crosses: ruling === undefined ? [] : upheld(ruling, accused), checked: claims.length }
}

/** The main thread answered: its claims are held against what it ran. Not to be awaited by the turn. */
export async function testify($: EngineInterface, answer: string): Promise<void> {
  if (!isOn || answer.length < MIN_ANSWER || callsSincePrompt === 0) return
  const mine = round
  const seen = ledger
  try {
    const used = (await read($, gauges))?.readings.limits.find(l => l.kind === 'five_hour')?.percent ?? 0
    if (used >= QUOTA_STOP) return
    await update($, testimony, () => ({ ...NO_TESTIMONY, isReading: true }))
    const found = await examine($, seen, answer, () => mine !== round).catch((error: unknown) => logOnce($, 'the witness could not read the answer', error))
    // a prompt or a turn came while the models read: the rows would stand under another answer
    if (mine === round) await update($, testimony, () => (found === undefined ? NO_TESTIMONY : { ...found, isReading: false }))
  } catch (error) {
    await logOnce($, 'the witness could not read the answer', error)
  }
}

const reasonOf = (claim: Claim): string => REASONS[claim.verdict === 'contradicted' ? 'contradicted' : 'missing']

/** The rows of the claims that do not hold, each with why; none when all is well. */
export function witnessRows(crosses: readonly Claim[], width: number): Array<{ claim: Claim; cells: Segment[] }> {
  return crosses.slice(0, MAX_CROSSES).map(claim => {
    const reason = reasonOf(claim)
    const room = width - reason.length - 4
    const isRoomy = room >= reason.length
    const text = truncate(claim.text, Math.max(1, isRoomy ? room : width - 2))

    return {
      claim,
      cells: [
        { text: '✗ ', tone: 'warn', isBold: true },
        { text, tone: 'text' },
        ...(isRoomy ? [{ text: `  ${reason}`, tone: 'muted' as const }] : []),
      ],
    }
  })
}

/** What a press on a claim puts in the prompt box. */
export const provePrompt = (claim: Claim): string => `Câu "${claim.text}" ${reasonOf(claim)}. Chạy lệnh kiểm chứng và dẫn kết quả, hoặc rút lại câu đó.`

export async function askProof($: EngineInterface, claim: Claim): Promise<void> {
  await fillBox($, provePrompt(claim))
}

export async function readTestimony($: EngineInterface): Promise<Testimony> {
  return read($, testimony)
}
