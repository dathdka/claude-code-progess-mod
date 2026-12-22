import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Item, PlanState, PlanView, TrackedPlan } from '../types'
import { applyDoneRecent, plansOf } from './plan'

const planAtom = atom({ plugin: 'task-progress', key: 'plan' } as const, null as PlanState | null)
const tasks = atom({ plugin: 'task-progress', key: 'tasks' } as const, [] as Item[])
const todos = atom({ plugin: 'task-progress', key: 'todos' } as const, [] as Item[])
const viewAtom = atom({ plugin: 'task-progress', key: 'planView' } as const, { view: 'todo', focus: null, pressedAt: 0 } as PlanView)

/** The tracked plans with the todo list's completed `Task N` entries applied to the one touched last (before any merge, see applyDoneRecent). */
export async function appliedPlans($: EngineInterface): Promise<TrackedPlan[]> {
  const items = [...(await read($, todos)), ...(await read($, tasks))]

  return applyDoneRecent(plansOf(await read($, planAtom)), items.filter(i => i.status === 'completed').map(i => i.label))
}

/** A tab: the pane shows that view. */
export async function showView($: EngineInterface, view: PlanView['view']): Promise<void> {
  try {
    await update($, viewAtom, (v): PlanView => ({ ...v, view }))
  } catch {
    // a button is a side effect: it must never throw into the pane
  }
}

/** A press on a phase opens it; the press is dated so the pane returns to the current phase later. */
export async function openPhase($: EngineInterface, focus: number): Promise<void> {
  try {
    const pressedAt = await $.clock.now()
    await update($, viewAtom, (v): PlanView => ({ ...v, focus, pressedAt }))
  } catch {
    // a button is a side effect: it must never throw into the pane
  }
}
