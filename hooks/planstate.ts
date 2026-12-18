import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Item, PlanState, PlanView, TrackedPlan } from '../types'
import { applyDoneRecent, currentPhase, mergePlans, plansOf } from './plan'
import { shownFocus } from './planview'

const planAtom = atom({ plugin: 'task-progress', key: 'plan' } as const, null as PlanState | null)
const tasks = atom({ plugin: 'task-progress', key: 'tasks' } as const, [] as Item[])
const todos = atom({ plugin: 'task-progress', key: 'todos' } as const, [] as Item[])
const viewAtom = atom({ plugin: 'task-progress', key: 'planView' } as const, { view: 'todo', focus: null, pressedAt: 0 } as PlanView)

/** The tracked plans with the todo list's completed `Task N` entries applied to the one touched last (before any merge, see applyDoneRecent). */
export async function appliedPlans($: EngineInterface): Promise<TrackedPlan[]> {
  const items = [...(await read($, todos)), ...(await read($, tasks))]

  return applyDoneRecent(plansOf(await read($, planAtom)), items.filter(i => i.status === 'completed').map(i => i.label))
}

/** The Plan and Roadmap buttons: the pane shows that view, or the todo list when it already does. */
export async function toggleView($: EngineInterface, target: 'plan' | 'roadmap'): Promise<void> {
  try {
    await update($, viewAtom, (v): PlanView => ({ ...v, view: v.view === target ? 'todo' : target }))
  } catch {
    // a button is a side effect: it must never throw into the pane
  }
}

/** The ‹ › buttons: the focus moves one phase (inside the update, so quick presses add up), and the move is dated so it returns to the current phase later. */
export async function moveFocus($: EngineInterface, step: number): Promise<void> {
  try {
    const plan = mergePlans(await appliedPlans($))
    if (plan === null) return
    const now = await $.clock.now()
    const count = plan.phases.length
    const current = currentPhase(plan)
    await update($, viewAtom, (v): PlanView => {
      const from = shownFocus(v.focus, v.pressedAt, now, current, count)

      return { ...v, focus: Math.min(count - 1, Math.max(0, from + step)), pressedAt: now }
    })
  } catch {
    // a button is a side effect: it must never throw into the pane
  }
}
