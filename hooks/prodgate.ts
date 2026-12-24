/**
 * The production gate: a shell command that changes something on a host named by `prodPattern` needs the user's click at
 * every automation level, and the pane says PROD while one runs and for a minute after.
 */
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { ProdRun } from '../types'
import { classify } from './prodread'
import type { Found } from './prodread'
import { logOnce } from './watch'

const prod = atom({ plugin: 'task-progress', key: 'prod' } as const, [] as ProdRun[])

/** How long the row stays after a production command ended. */
export const PROD_HOLD_MS = 60_000
const ACTIONS: Readonly<Record<Found['action'], string>> = { write: 'ghi', unknown: 'chưa rõ', read: 'đọc' }
/** The tools that run a shell command. */
const SHELL_TOOLS: readonly string[] = ['Bash', 'Monitor']
const BAD_PATTERN = 'prodPattern is not a regular expression'

let pattern: RegExp | undefined
let problem = ''

export function configureProd(options: Readonly<Record<string, unknown>>): void {
  const text = options.prodPattern
  pattern = undefined
  problem = ''
  if (typeof text !== 'string' || text === '') return
  try {
    pattern = new RegExp(text)
  } catch {
    problem = BAD_PATTERN
  }
}

/** The option that could not be read, '' when it is fine or empty. */
export const prodProblem = (): string => problem

/** A new session starts with no row, and an unreadable pattern is told to the debug channel once. */
export async function startProd($: EngineInterface): Promise<void> {
  if (problem !== '') await logOnce($, 'prodPattern option', new Error(problem))
  await update($, prod, () => [])
}

function foundBy(input: unknown): Found | undefined {
  const command = (input as { command?: unknown } | null)?.command

  return pattern === undefined || typeof command !== 'string' ? undefined : classify(command, pattern)
}

const actionText = ({ action, client, verb }: Found): string => `${ACTIONS[action]}: ${client}${verb === '' ? '' : ` ${verb}`}`

/** The verdict for a command that changes production, or may: a question to the user, or a refusal in a turn of the night shift, which nobody is there to answer. */
export async function prodVerdict($: EngineInterface, input: unknown, isNight: boolean): Promise<{ decision: 'ask' | 'deny'; reason: string } | undefined> {
  const found = foundBy(input)
  if (found === undefined || found.action === 'read') return undefined
  const why = `task-progress: PROD ${actionText(found)}`

  return isNight ? { decision: 'deny', reason: `${why}. Ca đêm không được chạm PROD, hãy để lại việc này và ghi vào báo cáo.` } : { decision: 'ask', reason: why }
}

const isShown = (run: ProdRun, now: number): boolean => run.endedAt === 0 || now - run.endedAt < PROD_HOLD_MS

/** A command starts: it goes on the row when it reaches production. */
export async function beginProd($: EngineInterface, e: { tool: string; tool_use_id?: string }, id: string): Promise<void> {
  try {
    const found = SHELL_TOOLS.includes(e.tool) ? foundBy(e) : undefined
    if (found === undefined) return
    const now = await $.clock.now()
    const run: ProdRun = { id, use: e.tool_use_id ?? '', action: found.action, client: found.client, verb: found.verb, startedAt: now, endedAt: 0, hasRun: false }
    await update($, prod, list => [...list.filter(r => isShown(r, now)), run])
  } catch (error) {
    await logOnce($, 'could not show the production row', error)
  }
}

/** The call passed the permission check and runs: from here on, a failure is a command that ran. */
export async function markProdRun($: EngineInterface, use: string | undefined): Promise<void> {
  try {
    if (use === undefined || !(await read($, prod)).some(r => r.use === use && !r.hasRun)) return
    await update($, prod, list => list.map(r => (r.use === use ? { ...r, hasRun: true } : r)))
  } catch (error) {
    await logOnce($, 'could not mark a production run', error)
  }
}

async function dropExpired($: EngineInterface): Promise<void> {
  try {
    const now = await $.clock.now()
    await update($, prod, list => list.filter(r => isShown(r, now)))
  } catch (error) {
    await logOnce($, 'could not clear the production row', error)
  }
}

/** A call ended. One that was refused (by a hook, or an error before it ever ran) leaves the row at once. */
export async function endProd($: EngineInterface, id: string, ran: { deny?: string; isError?: boolean } | undefined): Promise<void> {
  try {
    const run = (await read($, prod)).find(r => r.id === id)
    if (run === undefined) return
    // once the command ran, a deny only withholds its result
    const isRefused = !run.hasRun && ran !== undefined && (ran.deny !== undefined || ran.isError === true)
    const now = await $.clock.now()
    await update($, prod, list => (isRefused ? list.filter(r => r.id !== id) : list.map(r => (r.id === id ? { ...r, endedAt: now } : r))))
    if (!isRefused) $.clock.after(PROD_HOLD_MS, () => void dropExpired($))
  } catch (error) {
    await logOnce($, 'could not end the production row', error)
  }
}

const URGENCY: Readonly<Record<ProdRun['action'], number>> = { read: 0, unknown: 1, write: 2 }

/** What the red row says: the most urgent command running, else the last one that ended within the minute; undefined for no row. */
export function prodText(list: readonly ProdRun[], now: number): string | undefined {
  if (problem !== '') return 'prodPattern không đọc được, cổng PROD đang TẮT'
  const running = list.filter(r => r.endedAt === 0)
  const shown = running.length > 0 ? running : list.filter(r => isShown(r, now))
  const top = [...shown].sort((a, b) => URGENCY[b.action] - URGENCY[a.action] || b.startedAt - a.startedAt)[0]

  return top === undefined ? undefined : `PROD  ${actionText(top)}`
}
