import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { AccountQuota, Activity, Autonomy, Board, GaugeState, Item, Plan, PlanView, Repo, SessionRow, Watch } from '../types'
import { EMPTY_ACTIVITY, agentsText } from './activity'
import { setLevel } from './auto'
import { LEVELS, NO_AUTONOMY } from './autonomy'
import { flowRows, lensCard, levelRow, nextRows, listLines, repoLines, section, segmentLines, sessionLines } from './blocks'
import { noteDrawn, returnCard } from './away'
import { DEFAULT_COLUMNS, PANE, SIDE_PADDING, STALE_CALLS } from './constants'
import { flowLines, flowNote, openingLines } from './flow'
import type { FlowLine } from './flow'
import { foeCount } from './foe'
import { hasFlow, pressAct, pressTask } from './flowstate'
import { watchRows } from './follow'
import { quotaRow, resetNote } from './gauges'
import { summarize } from './helpers'
import { BOARD_ROWS_KEPT, CHROME_ROWS, DEFAULT_BODY_ROWS, MAX_SCENE_COLUMNS, MIN_LIST_ROWS, litWindows, shareRows } from './layout'
import type { PartRows, RowShares } from './layout'
import { NEXT_ROWS, nextLines, nextUp } from './next'
import type { NextTarget, NextUp } from './next'
import { currentPhase, mergePlans, phaseDoneCount } from './plan'
import { appliedPlans, openPhase, showView } from './planstate'
import { planLines, shownFocus } from './planview'
import { timingText } from './progress'
import { QUOTA_FRAME_ROWS, otherQuotaRows, ownLimits, quotaRowsFor } from './quota'
import { visibleRepos } from './repos'
import { pictureCard, sessionCard, taskCard, tasksNamed } from './lens'
import { pointedAt } from './living'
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
const boardAtom = atom({ plugin: 'task-progress', key: 'board' } as const, null as Board | null)
const openTask = atom({ plugin: 'task-progress', key: 'openTask' } as const, '')
const viewAtom = atom({ plugin: 'task-progress', key: 'planView' } as const, { view: 'todo', focus: null, pressedAt: 0 } as PlanView)

/** Cells between two tabs. */
const TAB_GAP = 3
const TAB_LABELS: Readonly<Record<PlanView['view'], string>> = { todo: 'Việc', flow: 'Luồng', plan: 'Plan' }
const NO_TASKS: readonly PaneLine[] = [
  { text: 'Chưa có việc nào.', tone: 'text', isBold: false },
  { text: 'Claude lập kế hoạch thì việc hiện ở đây.', tone: 'dim', isBold: false },
]

type Ui = ReturnType<EngineInterface['ui']['resolve']>
/** One view's content: the header's count and note, and its rows for a number of them: plain lines, or the board's with tasks and buttons to press. */
type View = { id: PlanView['view']; done: number; total: number; note: string; isWarning: boolean } & ({ kind: 'list'; draw: (rows: number) => PaneLine[] } | { kind: 'flow'; lines: FlowLine[] })

/** What a session shows before its first task: the news and the stuck tasks, or a line that says what will stand here. */
function emptyView(board: Board | null, now: number, width: number): View {
  const view = { id: 'todo' as const, done: 0, total: 0, isWarning: false }
  const lines = openingLines(board, now, width)
  if (lines.length > 0) return { ...view, note: board?.newsSince ?? '', kind: 'flow', lines }

  return { ...view, note: '', kind: 'list', draw: rows => NO_TASKS.slice(0, rows).map(l => ({ ...l, text: truncate(l.text, width) })) }
}

/** The task list's view; the note is the estimate and the subagents at work, or a warning when the list looks forgotten. */
async function taskView($: EngineInterface, items: readonly Item[], now: number, width: number): Promise<View> {
  const { done, total } = summarize([...items])
  const agents = agentsText(await read($, activity), now)
  if (total === 0) {
    const empty = emptyView(hasFlow() ? await read($, boardAtom) : null, now, width)

    return agents === '' ? empty : { ...empty, note: agents }
  }
  const started = await read($, startedAt)
  const finished = await read($, finishedAt)
  const idle = await read($, idleCalls)
  const isWarning = idle >= STALE_CALLS && items.some(i => i.status === 'in_progress')
  const timing = timingText(started === 0 ? 0 : (finished || now) - started, done, total, finished !== 0)
  const note = isWarning ? `${idle} lệnh chưa cập nhật` : [timing, agents].filter(t => t !== '').join(', ')

  return { id: 'todo', done, total, note, isWarning, kind: 'list', draw: rows => taskListLines(items, rows, width) }
}

/** The board of every session's tasks. */
async function flowView($: EngineInterface, now: number, width: number): Promise<View> {
  const board = await read($, boardAtom)
  const open = await read($, openTask)
  const { text, isWarning } = flowNote(board, now)

  return { id: 'flow', done: 0, total: 0, note: text, isWarning, kind: 'flow', lines: flowLines(board, open, now, width) }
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
    kind: 'list',
    draw: rows => planLines(plan, focus, current, rows, width),
  }
}

/** The views there are, the task list always first. */
async function viewsOf($: EngineInterface, items: readonly Item[], now: number, width: number): Promise<View[]> {
  const plan = mergePlans(await appliedPlans($))
  const flow = hasFlow() ? [await flowView($, now, width)] : []

  return [await taskView($, items, now, width), ...flow, ...(plan === null ? [] : [planView(plan, await read($, viewAtom), now, width)])]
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

const QUOTA_TITLE = 'Hạn mức'

/** The quota section: the session's own figures and one line per other account, and the rows it takes from the pane before anything else gets some. The own windows carry their account's label once another account is shown. */
async function quotaOf($: EngineInterface, now: number, inner: number, bodyRows: number) {
  const readings = (await read($, gauges))?.readings ?? { context: undefined, limits: [] }
  const known = await read($, quotas)
  const others = otherQuotaRows(known, now, inner)
  const label = others.length === 0 ? '' : (known.find(q => q.isOwn)?.account ?? '')

  const limits = ownLimits(known, readings.limits)
  const own = quotaRow({ ...readings, limits }, inner, label)
  const lines = quotaRowsFor([...(own.length === 0 ? [] : [own]), ...others], bodyRows)
  // the title keeps a blank cell on each side of a rule at least one cell long
  const note = resetNote(limits, now, inner - QUOTA_TITLE.length - 3, label)

  return { lines, note, rows: lines.length === 0 ? 0 : lines.length + QUOTA_FRAME_ROWS }
}

/** The titled parts around the list, as rows not yet cut to the pane's height: the other sessions in groups, what is under watch, the repositories. */
async function partsOf($: EngineInterface, ui: Ui, now: number, inner: number, advised: NextTarget | undefined) {
  const rows = await read($, sessions)
  // the session named at the top is not told twice
  const named = advised?.kind === 'session' ? advised.row.sessionId : ''
  const groups = sessionGroups(rows.filter(r => r.sessionId !== named), now, inner).map(g => (g.id === 'waiting' && named !== '' ? { ...g, title: 'Cũng chờ bạn' } : g))
  const rowsOf = (id: GroupId): number => groups.find(g => g.id === id)?.lines.length ?? 0
  const repoRows = repoLines(ui, visibleRepos(await read($, repos)), inner)
  const watched = watchRows(await read($, watches), now, inner)

  return { rows, groups, watched, repoRows, wanted: { waiting: rowsOf('waiting'), busy: rowsOf('busy'), finished: rowsOf('finished'), watches: watched.length, repos: repoRows.length } }
}

/** The groups of other sessions that got their rows, under the list: those that wait for the user first. */
function groupsBlock($: EngineInterface, ui: Ui, { rows, groups }: { rows: readonly SessionRow[]; groups: readonly SessionGroup[] }, share: RowShares, inner: number) {
  const { Box } = ui
  const shown = groups.filter(g => share[g.id] > 0)

  return shown.length === 0 ? null : (
    <Box flexDirection="column" marginTop={share.gap} flexShrink={0}>
      {shown.map((g, i) => section(ui, { title: g.title, right: String(g.count), rightTone: g.id === 'waiting' ? 'lamp' : 'muted', lines: sessionLines(ui, g.lines, row => fillTell($, row, rows)) }, i === 0 ? 0 : 1, inner))}
    </Box>
  )
}

/** What to do next, when there are other sessions or a board to choose from and rows to say it in; the same in every view, so the tabs stay in place. */
async function adviceOf($: EngineInterface, now: number, freeRows: number): Promise<NextUp | undefined> {
  const rows = await read($, sessions)
  if (freeRows - NEXT_ROWS - 1 < MIN_LIST_ROWS || (rows.length === 0 && !hasFlow())) return undefined

  return nextUp(rows, hasFlow() ? await read($, boardAtom) : null, now)
}

/** The cards of all the rows that name a session or a task, hidden until the pointer is on the row, and that of what it is on in the painting. They lie over the advice: without it there is no room for them. */
async function lensCards($: EngineInterface, ui: Ui, open: View, rows: readonly SessionRow[], scene: Awaited<ReturnType<typeof drawScene>>, now: number, inner: number) {
  const width = inner + 2 * SIDE_PADDING
  const board = hasFlow() ? await read($, boardAtom) : null
  const named = open.kind === 'flow' ? tasksNamed(board, open.lines.map(l => l.press)) : []
  const pointed = scene.living === undefined ? undefined : pictureCard(await pointedAt($), rows, scene.living.stage.houses, now, inner)

  return [
    ...named.map(t => lensCard(ui, t.key, taskCard(t, now, inner), scene.rows, width)),
    ...(open.id === 'flow' ? [] : rows.map(r => lensCard(ui, r.sessionId, sessionCard(r, now, inner), scene.rows, width))),
    ...(pointed === undefined ? [] : [lensCard(ui, 'picture', pointed, scene.rows, width, true)]),
  ]
}

/** The foe's name and what is left of it, in the blank row under the painting that holds its bar: no row moves. */
function foeRow(ui: Ui, scene: Awaited<ReturnType<typeof drawScene>>, inner: number) {
  const foe = scene.living?.stage.foe ?? null
  if (foe === null) return null
  const { Box, Text } = ui
  const count = foeCount(foe)
  const name = truncate(foe.name, Math.max(1, inner - count.length - GAP))

  return (
    <Box position="absolute" top={scene.rows} left={SIDE_PADDING} width={inner} justifyContent="center" gap={GAP}>
      <Text color={COLORS.text}>{name}</Text>
      <Text color={COLORS.muted}>{count}</Text>
    </Box>
  )
}

/** A press on the advice: the session's message goes into the prompt box, the task opens on the board. Nothing is sent. */
async function openAdvice($: EngineInterface, target: NextTarget, rows: readonly SessionRow[]): Promise<void> {
  if (target.kind === 'session') return fillTell($, target.row, rows)
  if ((await read($, openTask)) === target.key) return showView($, 'flow')
  await pressTask($, target.key, false, PANE)
}

/** The rows of each part. The board scrolls, so what stands around it must not depend on how many rows it has: opening a task would move it. The opening screen opens nothing in place and keeps no more rows than it has. */
function shareFor(open: View, room: number, wanted: PartRows): RowShares {
  if (open.kind === 'list') return shareRows(room, { ...wanted, tasks: open.draw(Number.MAX_SAFE_INTEGER).length })
  const kept = open.id === 'flow' ? BOARD_ROWS_KEPT : Math.min(BOARD_ROWS_KEPT, open.lines.length)

  return shareRows(room, { ...wanted, tasks: kept }, kept)
}

/** The pane's drawing: the scene, what to do next, the tabs over a thin bar, the return card, the open view's list, the other sessions in groups, what is under watch, the repositories, the quota and the automation level. */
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
  const quota = await quotaOf($, now, inner, bodyRows)
  const restRows = bodyRows - quota.rows
  const scene = await drawScene($, e, available, restRows, litWindows(done, total, WINDOWS.length), now)
  const freeRows = restRows - scene.rows - CHROME_ROWS
  const advice = await adviceOf($, now, freeRows)
  const parts = await partsOf($, ui, now, inner, advice?.target)
  const adviceRows = advice === undefined ? 0 : NEXT_ROWS + 1
  const card = open.id === 'todo' ? await returnCard($, now, inner) : []
  const cardRows = card.length > 0 && freeRows - adviceRows - card.length - 1 >= MIN_LIST_ROWS ? card.length + 1 : 0
  if (cardRows > 0) noteDrawn(now)
  // the board has every session's task on it: the sessions beside it would only take its rows
  const wanted = open.id === 'flow' ? { ...parts.wanted, waiting: 0, busy: 0, finished: 0 } : parts.wanted
  const room = freeRows - adviceRows - cardRows
  const share = shareFor(open, room, wanted)
  const { filled, rest } = barParts(open.total === 0 ? 0 : (open.done / open.total) * 100, inner)

  return (
    <Box flexDirection="column" backgroundColor={COLORS.card} height={height}>
      {scene.node}
      <Box flexDirection="column" flexGrow={1} paddingX={SIDE_PADDING} paddingY={1}>
        {advice !== undefined && nextRows(ui, nextLines(advice, inner), target => openAdvice($, target, parts.rows))}
        {headerRow($, ui, views, open, inner)}
        <Text>
          <Text color={COLORS.lamp}>{filled}</Text>
          <Text color={COLORS.track}>{rest}</Text>
        </Text>
        {cardRows > 0 && (
          <Box flexDirection="column" marginTop={1} flexShrink={0}>
            {segmentLines(ui, card)}
          </Box>
        )}
        {open.kind === 'list' ? (
          <Box flexDirection="column" flexGrow={1} marginTop={1}>
            {listLines(ui, open.draw(share.tasks), index => openPhase($, index))}
          </Box>
        ) : (
          <Box flexDirection="column" flexGrow={1} marginTop={1} overflowY="scroll">
            {flowRows(ui, open.lines, key => pressTask($, key, open.id === 'flow', PANE), (act, key) => pressAct($, act, key, e.surface))}
          </Box>
        )}
        {groupsBlock($, ui, parts, share, inner)}
        {section(ui, { title: 'Đang theo dõi', right: '', rightTone: 'muted', lines: listLines(ui, parts.watched.slice(0, share.watches)) }, share.gap, inner)}
        {section(ui, { title: 'Repo', right: '', rightTone: 'muted', lines: parts.repoRows.slice(0, share.repos) }, share.gap, inner)}
        {section(ui, { title: QUOTA_TITLE, right: quota.note, rightTone: 'warn', lines: segmentLines(ui, quota.lines) }, 1, inner)}
        {levelRow(ui, LEVELS.map(l => l.id), (await read($, autonomy)).level, inner, level => setLevel($, level))}
      </Box>
      {foeRow(ui, scene, inner)}
      {advice !== undefined && (await lensCards($, ui, open, parts.rows, scene, now, inner))}
    </Box>
  )
}
