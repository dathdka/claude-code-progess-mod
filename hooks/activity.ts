import type { Activity } from '../types'

/** A subagent counts for this long after its last call. */
export const AGENT_WINDOW_MS = 15_000
/** A call still "running" after this long is a leftover (an interrupt or a reload lost its end) and is ignored. */
export const STALE_RUNNING_MS = 10 * 60 * 1000
const EDIT_TOOLS: readonly string[] = ['Edit', 'Write', 'NotebookEdit', 'MultiEdit']
const HAS_CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

export const EMPTY_ACTIVITY: Activity = { running: [], agents: {} }

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

const pruneAgents = (agents: Record<string, number>, now: number): Record<string, number> =>
  Object.fromEntries(Object.entries(agents).filter(([, seen]) => now - seen <= AGENT_WINDOW_MS))

/** A call starts: it is in flight, and a subagent's call also marks that subagent as seen. */
export function begin(state: Activity, call: { id: string; agentId: string | undefined }, now: number): Activity {
  const agents = call.agentId === undefined ? state.agents : { ...pruneAgents(state.agents, now), [call.agentId]: now }

  return { ...state, running: [...state.running, { ...call, startedAt: now }], agents }
}

/** A call ends; a subagent's marks the subagent as seen again. */
export function end(state: Activity, id: string, now: number): Activity {
  const call = state.running.find(r => r.id === id)
  if (call === undefined) return state
  const running = state.running.filter(r => r.id !== id)
  if (call.agentId === undefined) return { ...state, running }

  return { ...state, running, agents: { ...pruneAgents(state.agents, now), [call.agentId]: now } }
}

/** Distinct subagents seen in the last 15 seconds or with a call still running. */
export function agentCount(state: Activity, now: number): number {
  const ids = new Set(Object.keys(pruneAgents(state.agents, now)))
  for (const call of state.running) if (call.agentId !== undefined && now - call.startedAt <= STALE_RUNNING_MS) ids.add(call.agentId)

  return ids.size
}

/** `2 agent` while subagents work, empty when none does. */
export function agentsText(state: Activity, now: number): string {
  const count = agentCount(state, now)

  return count === 0 ? '' : `${count} agent`
}

/** The directory of the file an Edit, Write, NotebookEdit or MultiEdit works on; undefined for any other call or a path that is not absolute and clean. */
export function touchedDirectory(tool: string, input: Record<string, unknown>): string | undefined {
  if (!EDIT_TOOLS.includes(tool)) return undefined
  const path = text(input.file_path) ?? text(input.notebook_path)
  if (path === undefined || !path.startsWith('/') || HAS_CONTROL_CHARS.test(path)) return undefined
  const slash = path.lastIndexOf('/')

  return slash <= 0 ? '/' : path.slice(0, slash)
}
