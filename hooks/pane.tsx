import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { AccountQuota, Activity, Autonomy, GaugeState, Item, Plan, PlanView, Repo, SessionRow, Watch } from '../types'
import { EMPTY_ACTIVITY, agentsText } from './activity'
import { setLevel } from './auto'
import { LEVELS, NO_AUTONOMY } from './autonomy'
import { levelRow, listLines, repoLines, section, segmentLines, sessionLines } from './blocks'
import { DEFAULT_COLUMNS, SIDE_PADDING, STALE_CALLS } from './constants'
import { watchRows } from './follow'
import { quotaRows } from './gauges'
import { summarize } from './helpers'
import { CHROME_ROWS, DEFAULT_BODY_ROWS, MAX_SCENE_COLUMNS, litWindows, shareRows } from './layout'
import type { RowShares } from './layout'
import { currentPhase, mergePlans, phaseDoneCount } from './plan'
import { appliedPlans, openPhase, showView } from './planstate'
import { planLines, shownFocus } from './planview'
import { timingText } from './progress'
import { fitQuota, otherQuotaRows, ownLimits } from './quota'
import { visibleRepos } from './repos'
import { drawScene } from './scene'
import { sessionGroups } from './sessiongroups'
import type { GroupId, SessionGroup } from './sessiongroups'
import { COLORS, GAP, barParts, truncate } from './style'
import type { PaneLine } from './style'
import { taskListLines } from './tasklist'
import { fillTell } from './tell'
import { WINDOWS } from './world'

const activity = atom({ plugin: 'task-progress', key: 'activity' } as const, EMPTY_ACTIVITY as Activity)
const finishedAt = atom({ plugin: 'task-progress', key: 'finishedAt' } as const, 0)
const gauges = atom({ plugin: 'task-progress', key: 'gauges' } as const, null as GaugeState | null)
const idleCalls = atom({ plugin: 'task-progress', key: 'idleCalls' } as const, 0)
const quotas = atom({ plugin: 'task-progress', key: 'quotas' } as const, [] as AccountQuota[])
const repos = atom({ plugin: 'task-progress', key: 'repos' } as const, [] as Repo[])
const sessions = atom({ plugin: 'task-progress', key: 'sessions' } as const, [] as SessionRow[])
const startedAt = atom({ plugin: 'task-progress', key: 'startedAt' } as const, 0)
const tasks = atom({ plugin: 'task-progress', key: 'tasks' } as const, [] as Item[])
const todos = atom({ plugin: 'task-progress', key: 'todos' } as const, [] as Item[])
const autonomy = atom({ plugin: 'task-progress', key: 'autonomy' } as const, NO_AUTONOMY as Autonomy)
const watches = atom({ plugin: 'task-progress', key: 'watches' } as const, [] as Watch[])
const viewAtom = atom({ plugin: 'task-progress', key: 'planView' } as const, { view: 'todo', focus: null, pressedAt: 0 } as PlanView)

export const PANE = 'task-progress'
/** Cells between two tabs. */
const TAB_GAP = 3
const TAB_LABELS: Readonly<Record<PlanView['view'], string>> = { todo: 'Việc', plan: 'Plan' }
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
  const plan = mergePlans(await appliedPlans($))
  return [await taskView($, items, now, width), ...(plan === null ? [] : [planView(plan, await read($, viewAtom), now, width)])]
}

/** The open view's count and note, in at most `width` cells; the note is cut, never the count. */
function statusText(ui: Ui, open: View, width: number) {
  const { Text } = ui
  const count = open.total === 0 ? '' : `${open.done} / ${open.total}`
  const lead = count === '' ? '' : `${count}, `
  const note = open.note !== '' && width - lead.length > 1 ? truncate(open.note, width - lead.length) : ''

  return (
    <Text color={COLORS.muted} wrap="truncate-end">
      {note === '' ? count : lead}
      {note !== '' && <Text color={open.isWarning ? COLORS.warn : COLORS.muted}>{note}</Text>}
    </Text>
  )
}

/** The line above the bar: a tab per view (the name alone when there is one view), and the open view's status at the right edge. */
function headerRow($: EngineInterface, ui: Ui, views: readonly View[], open: View, width: number) {
  const { Box, Button, Text } = ui
  const tabsWidth = views.reduce((sum, v) => sum + TAB_LABELS[v.id].length + TAB_GAP, -TAB_GAP)
  const label = (v: View) => (
    <Text bold={v.id === open.id} color={v.id === open.id ? COLORS.lamp : COLORS.dim}>
      {TAB_LABELS[v.id]}
    </Text>
  )

  return (
    <Box width={width} justifyContent="space-between" flexShrink={0}>
      <Box gap={TAB_GAP} flexShrink={0}>
        {views.length === 1
          ? label(open)
          : views.map(v => (
              <Button key={`tab-${v.id}`} plain label={TAB_LABELS[v.id]} onPress={() => showView($, v.id)}>
                {label(v)}
              </Button>
            ))}
      </Box>
      {statusText(ui, open, width - tabsWidth - GAP)}
    </Box>
  )
}

/** The session's own figures and one line per other account; the own windows carry their account's label once another account is shown. */
async function quotaOf($: EngineInterface, now: number, inner: number) {
  const readings = (await read($, gauges))?.readings ?? { context: undefined, limits: [] }
  const known = await read($, quotas)
  const others = otherQuotaRows(known, now, inner)
  const label = others.length === 0 ? '' : (known.find(q => q.isOwn)?.account ?? '')

  return { own: quotaRows({ ...readings, limits: ownLimits(known, readings.limits) }, now, inner, label), others }
}

/** The titled parts around the list, as rows not yet cut to the pane's height: the other sessions in groups, what is under watch, the repositories, the quota. */
async function partsOf($: EngineInterface, ui: Ui, now: number, inner: number) {
  const rows = await read($, sessions)
  const groups = sessionGroups(rows, now, inner)
  const rowsOf = (id: GroupId): number => groups.find(g => g.id === id)?.lines.length ?? 0
  const repoRows = repoLines(ui, visibleRepos(await read($, repos)), inner)
  const quota = await quotaOf($, now, inner)
  const watched = watchRows(await read($, watches), now, inner)

  return { rows, groups, watched, repoRows, quota, wanted: { waiting: rowsOf('waiting'), busy: rowsOf('busy'), finished: rowsOf('finished'), watches: watched.length, repos: repoRows.length, quota: quota.own.length + quota.others.length } }
}

/** The groups of other sessions that got their rows, above the tabs: those that wait for the user first. */
function groupsBlock($: EngineInterface, ui: Ui, { rows, groups }: { rows: readonly SessionRow[]; groups: readonly SessionGroup[] }, share: RowShares, inner: number) {
  const { Box } = ui
  const shown = groups.filter(g => share[g.id] > 0)

  return shown.length === 0 ? null : (
    <Box flexDirection="column" marginBottom={share.gap} flexShrink={0}>
      {shown.map((g, i) => section(ui, { title: g.title, right: String(g.count), rightTone: g.id === 'waiting' ? 'lamp' : 'muted', lines: sessionLines(ui, g.lines, row => fillTell($, row, rows)) }, i === 0 ? 0 : 1, inner))}
    </Box>
  )
}

/** The pane's drawing: the scene, the other sessions in groups, the tabs over a thin bar, the open view's list, what is under watch, the repositories, the quota and the automation level. */
export async function renderPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const ui = $.ui.resolve(e)
  const { Box, Text } = ui
  const now = await $.clock.now()
  const items = [...(await read($, todos)), ...(await read($, tasks))]
  const available = Math.max(1, e.props.bodyColumns ?? DEFAULT_COLUMNS)
  const inner = Math.max(1, Math.min(MAX_SCENE_COLUMNS, available) - 2 * SIDE_PADDING)
  // the rows the pane shows, not the window's: a taller drawing would have its bottom cut off
  const height = e.props.scroll?.bodyRows
  const bodyRows = height ?? e.viewport?.rows ?? DEFAULT_BODY_ROWS

  const views = await viewsOf($, items, now, inner)
  const wantedView = (await read($, viewAtom)).view
  const open = views.find(v => v.id === wantedView) ?? (views[0] as View)
  const { done, total } = summarize(items)
  const scene = await drawScene($, e, available, bodyRows, litWindows(done, total, WINDOWS.length))
  const parts = await partsOf($, ui, now, inner)
  const share = shareRows(bodyRows - scene.rows - CHROME_ROWS, { ...parts.wanted, tasks: open.draw(Number.MAX_SAFE_INTEGER).length })
  const { filled, rest } = barParts(open.total === 0 ? 0 : (open.done / open.total) * 100, inner)

  return (
    <Box flexDirection="column" backgroundColor={COLORS.card} height={height}>
      {scene.node}
      <Box flexDirection="column" flexGrow={1} paddingX={SIDE_PADDING} paddingY={1}>
        {groupsBlock($, ui, parts, share, inner)}
        {headerRow($, ui, views, open, inner)}
        <Text>
          <Text color={COLORS.lamp}>{filled}</Text>
          <Text color={COLORS.track}>{rest}</Text>
        </Text>
        <Box flexDirection="column" flexGrow={1} marginTop={1}>
          {listLines(ui, open.draw(share.tasks), index => openPhase($, index))}
        </Box>
        {section(ui, { title: 'Đang theo dõi', right: '', rightTone: 'muted', lines: listLines(ui, parts.watched.slice(0, share.watches)) }, share.gap, inner)}
        {section(ui, { title: 'Repo', right: '', rightTone: 'muted', lines: parts.repoRows.slice(0, share.repos) }, share.gap, inner)}
        {section(ui, { title: 'Hạn mức', right: '', rightTone: 'muted', lines: segmentLines(ui, fitQuota(parts.quota.own, parts.quota.others, share.quota)) }, share.gap, inner)}
        {levelRow(ui, LEVELS.map(l => l.id), (await read($, autonomy)).level, inner, level => setLevel($, level))}
      </Box>
    </Box>
  )
}
