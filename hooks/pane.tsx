import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { Activity, GaugeState, Item, Plan, PlanView, Repo, RoadmapPhase, SessionRow } from '../types'
import { EMPTY_ACTIVITY, agentsText } from './activity'
import { listLines, sessionLines, stripLines } from './blocks'
import { DEFAULT_COLUMNS, SIDE_PADDING, STALE_CALLS } from './constants'
import { formatGauges } from './gauges'
import { summarize } from './helpers'
import { CHROME_ROWS, DEFAULT_BODY_ROWS, MAX_SCENE_COLUMNS, litWindows, shareRows } from './layout'
import { visibleRows } from './overview'
import { currentPhase, mergePlans, phaseDoneCount } from './plan'
import { appliedPlans, openPhase, showView } from './planstate'
import { planLines, shownFocus } from './planview'
import { timingText } from './progress'
import { replyBlock } from './reply'
import { visibleRepos } from './repos'
import { roadmapPhasesOf, roadmapProgress, roadmapRows } from './roadmap'
import { drawScene } from './scene'
import { COLORS, GAP, barParts, truncate } from './style'
import type { PaneLine } from './style'
import { taskListLines } from './tasklist'
import { WINDOWS } from './world'

const activity = atom({ plugin: 'task-progress', key: 'activity' } as const, EMPTY_ACTIVITY as Activity)
const finishedAt = atom({ plugin: 'task-progress', key: 'finishedAt' } as const, 0)
const gauges = atom({ plugin: 'task-progress', key: 'gauges' } as const, null as GaugeState | null)
const idleCalls = atom({ plugin: 'task-progress', key: 'idleCalls' } as const, 0)
const repos = atom({ plugin: 'task-progress', key: 'repos' } as const, [] as Repo[])
const roadmapAtom = atom({ plugin: 'task-progress', key: 'roadmap' } as const, [] as RoadmapPhase[])
const sessions = atom({ plugin: 'task-progress', key: 'sessions' } as const, [] as SessionRow[])
const startedAt = atom({ plugin: 'task-progress', key: 'startedAt' } as const, 0)
const tasks = atom({ plugin: 'task-progress', key: 'tasks' } as const, [] as Item[])
const todos = atom({ plugin: 'task-progress', key: 'todos' } as const, [] as Item[])
const viewAtom = atom({ plugin: 'task-progress', key: 'planView' } as const, { view: 'todo', focus: null, pressedAt: 0 } as PlanView)

export const PANE = 'task-progress'
const TAB_LABELS: Readonly<Record<PlanView['view'], string>> = { todo: 'Việc', plan: 'Plan', roadmap: 'Roadmap' }
const NO_TASKS: readonly PaneLine[] = [
  { text: 'Chưa có việc nào.', tone: 'text', isBold: false },
  { text: 'Claude lập kế hoạch thì việc hiện ở đây.', tone: 'dim', isBold: false },
]

type Ui = ReturnType<EngineInterface['ui']['resolve']>
/** One view's content: the header's count and note, and its list for a number of rows. */
type View = { id: PlanView['view']; done: number; total: number; note: string; isWarning: boolean; draw: (rows: number) => PaneLine[] }

/** The task list's view; the note is the estimate and the subagents at work, or a warning when the list looks forgotten. */
async function taskView($: EngineInterface, items: readonly Item[], now: number, width: number): Promise<View> {
  const { done, total } = summarize([...items])
  const started = await read($, startedAt)
  const finished = await read($, finishedAt)
  const idle = await read($, idleCalls)
  const isWarning = idle >= STALE_CALLS && items.some(i => i.status === 'in_progress')
  const timing = timingText(started === 0 ? 0 : (finished || now) - started, done, total, finished !== 0)
  const note = isWarning ? `${idle} lệnh chưa cập nhật` : [timing, agentsText(await read($, activity), now)].filter(t => t !== '').join(', ')

  return { id: 'todo', done, total, note, isWarning, draw: rows => (total === 0 ? NO_TASKS.slice(0, rows).map(l => ({ ...l, text: truncate(l.text, width) })) : taskListLines(items, rows, width)) }
}

function planView(plan: Plan, view: PlanView, now: number, width: number): View {
  const current = currentPhase(plan)
  const focus = shownFocus(view.focus, view.pressedAt, now, current, plan.phases.length)

  return {
    id: 'plan',
    done: plan.phases.reduce((sum, p) => sum + phaseDoneCount(p), 0),
    total: plan.phases.reduce((sum, p) => sum + p.tasks.length, 0),
    note: plan.title,
    isWarning: false,
    draw: rows => planLines(plan, focus, current, rows, width),
  }
}

/** The views there are, the task list always first. */
async function viewsOf($: EngineInterface, items: readonly Item[], now: number, width: number): Promise<View[]> {
  const applied = await appliedPlans($)
  const plan = mergePlans(applied)
  const roadmap = roadmapPhasesOf(await read($, roadmapAtom))
  const roadmapView: View = {
    id: 'roadmap',
    done: roadmap.filter(p => p.status === 'done').length,
    total: roadmap.length,
    note: '',
    isWarning: false,
    draw: rows => roadmapRows(roadmap, roadmapProgress(roadmap, applied), rows, width),
  }

  return [await taskView($, items, now, width), ...(plan === null ? [] : [planView(plan, await read($, viewAtom), now, width)]), ...(roadmap.length === 0 ? [] : [roadmapView])]
}

/** The line under the bar: the open view's count and note, and the tabs at the right edge when there is more than one view. */
function headerRow($: EngineInterface, ui: Ui, views: readonly View[], open: View, width: number) {
  const { Box, Button, Text } = ui
  const tabs = views.length < 2 ? [] : views
  const tabsWidth = tabs.reduce((sum, v) => sum + TAB_LABELS[v.id].length + GAP, 0)
  const count = open.total === 0 ? '' : `${open.done} / ${open.total}`
  const noteRoom = width - count.length - GAP - tabsWidth

  return (
    <Box width={width} justifyContent="space-between" marginY={1} flexShrink={0}>
      <Text wrap="truncate-end">
        <Text bold color={COLORS.text}>
          {count}
        </Text>
        {open.note !== '' && noteRoom > 1 && <Text color={open.isWarning ? COLORS.warn : COLORS.muted}>{`${' '.repeat(GAP)}${truncate(open.note, noteRoom)}`}</Text>}
      </Text>
      {tabs.length > 0 && (
        <Box gap={GAP} flexShrink={0}>
          {tabs.map(v => (
            <Button key={`tab-${v.id}`} plain label={TAB_LABELS[v.id]} onPress={() => showView($, v.id)}>
              <Text bold={v.id === open.id} color={v.id === open.id ? COLORS.lamp : COLORS.dim}>
                {TAB_LABELS[v.id]}
              </Text>
            </Button>
          ))}
        </Box>
      )}
    </Box>
  )
}

/** Lines at the pane's bottom with a blank row above them; nothing when there are none. */
function bottomBlock(ui: Ui, lines: ReturnType<typeof stripLines>) {
  const { Box } = ui

  return lines.length === 0 ? null : (
    <Box flexDirection="column" marginTop={1} flexShrink={0}>
      {lines}
    </Box>
  )
}

/** The pane's drawing: the scene, a thin bar, one header line, the open view's list, and at the bottom the sessions, repositories, gauges and reply field. */
export async function renderPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const ui = $.ui.resolve(e)
  const { Box, Text } = ui
  const now = await $.clock.now()
  const items = [...(await read($, todos)), ...(await read($, tasks))]
  const available = Math.max(1, e.props.bodyColumns ?? DEFAULT_COLUMNS)
  const inner = Math.max(1, Math.min(MAX_SCENE_COLUMNS, available) - 2 * SIDE_PADDING)
  const bodyRows = e.props.scroll?.bodyRows ?? e.viewport?.rows ?? DEFAULT_BODY_ROWS

  const views = await viewsOf($, items, now, inner)
  const wantedView = (await read($, viewAtom)).view
  const open = views.find(v => v.id === wantedView) ?? (views[0] as View)
  const { done, total } = summarize(items)
  const scene = await drawScene($, e, available, bodyRows, litWindows(done, total, WINDOWS.length))
  // without a scene a blank row keeps the bar off the pane's edge
  const topRows = scene.rows === 0 ? 1 : 0

  const gaugeState = await read($, gauges)
  const { shown, more } = visibleRows(await read($, sessions))
  const sessionRows = sessionLines(ui, shown, more, now, inner)
  const strip = stripLines(ui, gaugeState === null ? undefined : formatGauges(gaugeState.readings, now, inner), visibleRepos(await read($, repos)), inner)
  const share = shareRows(bodyRows - scene.rows - topRows - CHROME_ROWS, { tasks: open.draw(Number.MAX_SAFE_INTEGER).length, sessions: sessionRows.length, strip: strip.length })
  const { filled, rest } = barParts(open.total === 0 ? 0 : (open.done / open.total) * 100, inner)
  // the rows the pane shows, not the window's: a taller drawing would have its bottom cut off
  const height = e.props.scroll?.bodyRows

  return (
    <Box flexDirection="column" backgroundColor={COLORS.card} height={height}>
      {scene.node}
      <Box flexDirection="column" flexGrow={1} paddingX={SIDE_PADDING} paddingTop={topRows} paddingBottom={1}>
        <Text>
          <Text color={COLORS.lamp}>{filled}</Text>
          <Text color={COLORS.track}>{rest}</Text>
        </Text>
        {headerRow($, ui, views, open, inner)}
        {/* the reply field grows while a long reply is typed: the list then loses its last rows, never one in the middle */}
        <Box flexDirection="column" flexGrow={1} flexShrink={1} overflow="hidden">
          <Box flexDirection="column" flexShrink={0}>
            {listLines(ui, open.draw(share.tasks), index => openPhase($, index))}
          </Box>
        </Box>
        {bottomBlock(ui, sessionRows.slice(0, share.sessions))}
        {bottomBlock(ui, strip.slice(0, share.strip))}
        {await replyBlock($, ui, share.reply, inner)}
      </Box>
    </Box>
  )
}
