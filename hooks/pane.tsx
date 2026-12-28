import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { AccountQuota, Activity, Autonomy, Board, Council, GaugeState, Item, Knight, OwnEdit, Plan, PlanView, ProdRun, Repo, SessionRow, Watch } from '../types'
import { EMPTY_ACTIVITY, agentsText } from './activity'
import { setLevel } from './auto'
import { LEVELS, NO_AUTONOMY } from './autonomy'
import { replayNow } from './chronicle'
import { CHRONICLE_ROWS, chronicleButtons, chronicleCaption, hasButtonRoom } from './chronicleview'
import { pressCouncil } from './council'
import { withCouncil } from './councilview'
import { caption, flowRows, lensCard, levelRow, mapLines, nextRows, listLines, repoLines, section, segmentLines, sessionLines } from './blocks'
import { noteDrawn, returnCard } from './away'
import { DEFAULT_COLUMNS, PANE, SIDE_PADDING, STALE_CALLS } from './constants'
import { desktopFrame, desktopRows, paneUi } from './desktop'
import { DESK_CHARS, DESK_FOOT_ROWS, DESK_ROW, FACT_CELLS, deskAdvice, deskFoot, deskHeader, deskLine, isDeskUi, tasksBar } from './deskview'
import { flowLines, flowNote, openingLines } from './flow'
import type { FlowLine } from './flow'
import { foeCount } from './foe'
import { hasFlow, pressAct, pressTask } from './flowstate'
import { watchRows } from './follow'
import { quotaRow, resetNote } from './gauges'
import { summarize } from './helpers'
import { ALERT_ROWS, BOARD_ROWS_KEPT, CHROME_ROWS, DEFAULT_BODY_ROWS, MAX_SCENE_COLUMNS, MIN_LIST_ROWS, alertRoom, litWindows, shareRows } from './layout'
import type { PartRows, RowShares } from './layout'
import { NEXT_ROWS, nextLines, nextUp } from './next'
import type { NextTarget, NextUp } from './next'
import { nightBlock } from './nightview'
import { currentPhase, mergePlans, phaseDoneCount } from './plan'
import { appliedPlans, openPhase, showView } from './planstate'
import { planLines, shownFocus } from './planview'
import { prodText } from './prodgate'
import { timingText } from './progress'
import { QUOTA_FRAME_ROWS, freshQuotas, otherQuotaRows, ownLimits, quotaRowsFor } from './quota'
import { visibleRepos } from './repos'
import { knightBody, knightRowsNow } from './knightpane'
import { knightCard, knightLine } from './knightview'
import type { KnightRow } from './knightview'
import { pictureCard, sessionCard, taskCard, tasksNamed } from './lens'
import { pointedAt } from './living'
import { drawScene } from './scene'
import { KNIGHT_ID } from './stage'
import { besideSidebar, sessionGroups } from './sessiongroups'
import type { GroupId, SessionGroup } from './sessiongroups'
import { COLORS, GAP, barParts, truncate } from './style'
import type { PaneLine } from './style'
import { taskListLines } from './tasklist'
import { fillTell } from './tell'
import { alarmLine, sharedClashes } from './territory'
import { mapRows } from './territorymap'
import type { MapRow } from './territorymap'
import { askProof, readTestimony, witnessRows } from './testify'
import { WINDOWS } from './world'

const activity = atom({ plugin: 'task-progress', key: 'activity' } as const, EMPTY_ACTIVITY as Activity)
const finishedAt = atom({ plugin: 'task-progress', key: 'finishedAt' } as const, 0)
const gauges = atom({ plugin: 'task-progress', key: 'gauges' } as const, null as GaugeState | null)
const idleCalls = atom({ plugin: 'task-progress', key: 'idleCalls' } as const, 0)
const prod = atom({ plugin: 'task-progress', key: 'prod' } as const, [] as ProdRun[])
const quotas = atom({ plugin: 'task-progress', key: 'quotas' } as const, [] as AccountQuota[])
const repos = atom({ plugin: 'task-progress', key: 'repos' } as const, [] as Repo[])
const sessions = atom({ plugin: 'task-progress', key: 'sessions' } as const, [] as SessionRow[])
const startedAt = atom({ plugin: 'task-progress', key: 'startedAt' } as const, 0)
const tasks = atom({ plugin: 'task-progress', key: 'tasks' } as const, [] as Item[])
const todos = atom({ plugin: 'task-progress', key: 'todos' } as const, [] as Item[])
const autonomy = atom({ plugin: 'task-progress', key: 'autonomy' } as const, NO_AUTONOMY as Autonomy)
const watches = atom({ plugin: 'task-progress', key: 'watches' } as const, [] as Watch[])
const councilAtom = atom({ plugin: 'task-progress', key: 'council' } as const, null as Council | null)
const boardAtom = atom({ plugin: 'task-progress', key: 'board' } as const, null as Board | null)
const openTask = atom({ plugin: 'task-progress', key: 'openTask' } as const, '')
const editsAtom = atom({ plugin: 'task-progress', key: 'edits' } as const, [] as OwnEdit[])
const knightAtom = atom({ plugin: 'task-progress', key: 'knight' } as const, null as Knight | null)
const knightProblem = atom({ plugin: 'task-progress', key: 'knightProblem' } as const, '')
const viewAtom = atom({ plugin: 'task-progress', key: 'planView' } as const, { view: 'todo', focus: null, pressedAt: 0 } as PlanView)

/** Cells between two tabs. */
const TAB_GAP = 3
const TAB_LABELS: Readonly<Record<PlanView['view'], string>> = { todo: 'Việc', flow: 'Luồng', plan: 'Plan', land: 'Đất', knight: 'Hiệp sĩ' }
/** Below this width four tabs stand one cell apart, so the status keeps some room; five stand closer in any pane but a wide one. */
const NARROW_TABS = 40
const WIDE_TABS = 70
const CLOSE_GAP = 2
/** Five tabs narrower than this call the knight by a short name, and so do fewer that would leave the count no room. */
const SHORT_TABS = 44
const SHORT_KNIGHT = 'HS'
const NO_TASKS: readonly PaneLine[] = [
  { text: 'Chưa có việc nào.', tone: 'text', isBold: false },
  { text: 'Claude lập kế hoạch thì việc hiện ở đây.', tone: 'dim', isBold: false },
]

type Ui = ReturnType<EngineInterface['ui']['resolve']>
/** One view's content: the header's count and note, and its rows for a number of them: plain lines, or the board's with tasks and buttons to press. */
type View = { id: PlanView['view']; done: number; total: number; note: string; isWarning: boolean } & ({ kind: 'list'; draw: (rows: number) => PaneLine[]; kept?: number } | { kind: 'flow'; lines: FlowLine[] } | { kind: 'map'; draw: (rows: number) => MapRow[] } | { kind: 'knight'; rows: KnightRow[] })

/** What a session shows before its first task: the news and the stuck tasks, or a line that says what will stand here. */
function emptyView(board: Board | null, now: number, width: number, isDesktop: boolean): View {
  const view = { id: 'todo' as const, done: 0, total: 0, isWarning: false }
  const lines = openingLines(board, now, width)
  if (lines.length > 0) return { ...view, note: board?.newsSince ?? '', kind: 'flow', lines }

  return { ...view, note: '', kind: 'list', draw: rows => NO_TASKS.slice(0, isDesktop ? 1 : rows).map(l => ({ ...l, text: truncate(l.text, width) })) }
}

/** The task list's view; the note is the estimate and the subagents at work, or a warning when the list looks forgotten. */
async function taskView($: EngineInterface, items: readonly Item[], now: number, width: number, isDesktop: boolean): Promise<View> {
  const { done, total } = summarize([...items])
  const agents = agentsText(await read($, activity), now)
  if (total === 0) {
    const empty = emptyView(hasFlow() ? await read($, boardAtom) : null, now, width, isDesktop)

    return agents === '' ? empty : { ...empty, note: agents }
  }
  const started = await read($, startedAt)
  const finished = await read($, finishedAt)
  const idle = await read($, idleCalls)
  const isWarning = idle >= STALE_CALLS && items.some(i => i.status === 'in_progress')
  const timing = timingText(started === 0 ? 0 : (finished || now) - started, done, total, finished !== 0)
  const note = isWarning ? `${idle} lệnh chưa cập nhật` : [timing, agents].filter(t => t !== '').join(', ')

  return { id: 'todo', done, total, note, isWarning, kind: 'list', draw: rows => taskListLines(items, rows, width, isDesktop) }
}

/** The board of every session's tasks. */
async function flowView($: EngineInterface, now: number, width: number): Promise<View> {
  const board = await read($, boardAtom)
  const open = await read($, openTask)
  const { text, isWarning } = flowNote(board, now)

  return { id: 'flow', done: 0, total: 0, note: text, isWarning, kind: 'flow', lines: flowLines(board, open, now, width) }
}

/** The followed plan with the council under it; without one, the last council alone, so a plan given by path has a place to answer. */
function planView(plan: Plan | null, council: Council | null, followed: readonly string[], view: PlanView, now: number, width: number): View {
  const head = { id: 'plan' as const, isWarning: false, kind: 'list' as const }
  if (plan === null) return { ...head, done: 0, total: 0, note: council?.path.split('/').at(-1) ?? '', kept: BOARD_ROWS_KEPT, draw: withCouncil(() => [], council, false, width) }
  const current = currentPhase(plan)
  const focus = shownFocus(view.focus, view.pressedAt, now, current, plan.phases.length)

  return {
    ...head,
    done: plan.phases.reduce((sum, p) => sum + phaseDoneCount(p), 0),
    total: plan.phases.reduce((sum, p) => sum + p.tasks.length, 0),
    note: plan.title,
    kept: council === null ? undefined : BOARD_ROWS_KEPT,
    draw: withCouncil(rows => planLines(plan, focus, current, rows, width), council, council !== null && !followed.includes(council.path), width),
  }
}

/** The map of what this session edited; there is none before the first edit. */
async function landViews($: EngineInterface, now: number, width: number): Promise<View[]> {
  const edits = await read($, editsAtom)
  if (edits.length === 0) return []
  const input = { edits, repos: (await read($, repos)).map(r => r.root), clashes: sharedClashes(edits, await read($, sessions), now), now }
  const note = `${edits.length} tệp đã sửa`

  return [{ id: 'land', done: 0, total: 0, note, isWarning: false, kind: 'map', draw: rows => mapRows(input, rows, width) }]
}

/** The knight, or what is wrong with its file; none before that was read. */
async function knightViews($: EngineInterface, width: number): Promise<View[]> {
  if ((await read($, knightAtom)) === null && (await read($, knightProblem)) === '') return []

  return [{ id: 'knight', done: 0, total: 0, note: '', isWarning: false, kind: 'knight', rows: await knightRowsNow($, width) }]
}

/** The views there are, the task list always first: rows of `width` characters, those that need whole cells of `cells`. */
async function viewsOf($: EngineInterface, items: readonly Item[], now: number, width: number, cells: number, isDesktop: boolean): Promise<View[]> {
  const tracked = await appliedPlans($)
  const plan = mergePlans(tracked)
  const council = await read($, councilAtom)
  const flow = hasFlow() ? [await flowView($, now, width)] : []
  const shown = plan === null && council === null ? [] : [planView(plan, council, tracked.map(t => t.path), await read($, viewAtom), now, width)]

  return [await taskView($, items, now, width, isDesktop), ...flow, ...shown, ...(await landViews($, now, cells)), ...(await knightViews($, cells))]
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
  const countWidth = open.total === 0 ? 0 : `${open.done} / ${open.total}`.length + GAP
  const fullWidth = views.reduce((sum, v) => sum + TAB_LABELS[v.id].length + 1, -1)
  const isShort = (views.length > 4 && width < SHORT_TABS) || fullWidth + countWidth > width
  const nameOf = (v: View): string => (v.id === 'knight' && isShort ? SHORT_KNIGHT : TAB_LABELS[v.id])
  const widthWith = (between: number): number => views.reduce((sum, v) => sum + nameOf(v).length + between, -between)
  const widest = views.length > 3 && width < NARROW_TABS ? 1 : views.length > 4 && width < WIDE_TABS ? CLOSE_GAP : TAB_GAP
  // the tabs move together before the count is cut
  const gap = [TAB_GAP, CLOSE_GAP].find(g => g <= widest && widthWith(g) + countWidth <= width) ?? 1
  const tabsWidth = widthWith(gap)
  const label = (v: View) => (
    <Text bold={v.id === open.id} color={v.id === open.id ? COLORS.lamp : COLORS.dim}>
      {nameOf(v)}
    </Text>
  )

  return (
    <Box width={width} justifyContent="space-between" flexShrink={0}>
      <Box gap={gap} flexShrink={0}>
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
async function partsOf($: EngineInterface, ui: Ui, now: number, inner: number, advised: NextTarget | undefined, isDesktop: boolean) {
  const rows = await read($, sessions)
  const listed = isDesktop ? besideSidebar(rows) : rows
  // the session named at the top is not told twice
  const named = advised?.kind === 'session' ? advised.row.sessionId : ''
  const groups = sessionGroups(listed.filter(r => r.sessionId !== named), now, inner, isDesktop).map(g => (g.id === 'waiting' && named !== '' ? { ...g, title: 'Cũng chờ bạn' } : g))
  const rowsOf = (id: GroupId): number => groups.find(g => g.id === id)?.lines.length ?? 0
  const repoRows = isDesktop ? [] : repoLines(ui, visibleRepos(await read($, repos)), inner)
  const watched = watchRows(await read($, watches), now, inner)

  return { rows, listed, groups, watched, repoRows, wanted: { waiting: rowsOf('waiting'), busy: rowsOf('busy'), finished: rowsOf('finished'), watches: watched.length, repos: repoRows.length } }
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

/** The cards of all the rows that name a session or a task, hidden until the pointer is on the row, and that of what it is on in the painting. They lie over the advice: without it (`isAdvised`) there is room for the painting's alone, over the tabs while the pointer is up there. */
async function lensCards($: EngineInterface, ui: Ui, isAdvised: boolean, open: View, { rows, listed }: { rows: readonly SessionRow[]; listed: readonly SessionRow[] }, scene: Awaited<ReturnType<typeof drawScene>>, now: number, inner: number) {
  const width = inner + 2 * SIDE_PADDING
  const board = hasFlow() ? await read($, boardAtom) : null
  const named = open.kind === 'flow' ? tasksNamed(board, open.lines.map(l => l.press)) : []
  const at = await pointedAt($)
  const pointed = scene.living === undefined ? undefined : at === KNIGHT_ID ? knightCard(await read($, knightAtom), inner) : pictureCard(at, rows, scene.living.stage.houses, now, inner)
  const top = scene.rows
  const picture = pointed === undefined ? [] : [lensCard(ui, 'picture', pointed, top, width, true)]
  // in the desktop app the cards of the rows lie over the painting, elsewhere over the advice
  if (isDeskUi(ui) ? scene.rows === 0 : !isAdvised) return { rows: [], picture }
  const cards = [
    ...named.map(t => lensCard(ui, t.key, taskCard(t, now, inner), top, width)),
    ...(open.id === 'flow' ? [] : listed.map(r => lensCard(ui, r.sessionId, sessionCard(r, now, inner), top, width))),
  ]

  return { rows: cards, picture }
}

/** The foe's name and what is left of it, in the blank row under the painting that holds its bar: no row moves. Without a foe the knight's name and level stand there. */
function foeRow(ui: Ui, scene: Awaited<ReturnType<typeof drawScene>>, knight: Knight | null, inner: number) {
  const { Text } = ui
  const foe = scene.living?.stage.foe ?? null
  if (foe === null) {
    return scene.living === undefined || knight === null ? null : caption(ui, scene.rows, inner, <Text color={COLORS.muted}>{truncate(knightLine(knight), inner)}</Text>)
  }
  const count = foeCount(foe)
  const name = truncate(foe.name, Math.max(1, inner - count.length - GAP))

  return caption(ui, scene.rows, inner, [<Text color={COLORS.text}>{name}</Text>, <Text color={COLORS.muted}>{count}</Text>])
}

/** The production warning, in the same blank row: it wins over the foe's name, and stands also when there is no painting. */
function prodRow(ui: Ui, text: string | undefined, top: number, inner: number) {
  if (text === undefined) return null
  const { Text } = ui

  return caption(ui, top, inner, <Text bold color={COLORS.warn} wrap="truncate-end">{truncate(text, inner)}</Text>)
}

/** A press on the advice: the session's message goes into the prompt box, the task opens on the board. Nothing is sent. */
async function openAdvice($: EngineInterface, target: NextTarget, rows: readonly SessionRow[]): Promise<void> {
  if (target.kind === 'session') return fillTell($, target.row, rows)
  if ((await read($, openTask)) === target.key) return showView($, 'flow')
  await pressTask($, target.key, false, PANE)
}

/** The rows of each part. The board scrolls, so what stands around it must not depend on how many rows it has: opening a task would move it. The opening screen opens nothing in place and keeps no more rows than it has. */
function shareFor(open: View, room: number, wanted: PartRows): RowShares {
  if (open.kind === 'list') return shareRows(room, { ...wanted, tasks: open.draw(Number.MAX_SAFE_INTEGER).length }, open.kept)
  if (open.kind === 'map') {
    const rows = open.draw(Number.MAX_SAFE_INTEGER).length

    return shareRows(room, { ...wanted, tasks: rows }, rows)
  }
  const kept = open.kind === 'knight' || open.id === 'flow' ? BOARD_ROWS_KEPT : Math.min(BOARD_ROWS_KEPT, open.lines.length)

  return shareRows(room, { ...wanted, tasks: kept }, kept)
}

/** What needs a look before the list: a file of this session that another one edited too, and claims of the last answer that nothing bears out. */
async function alertRows($: EngineInterface, ui: Ui, now: number, width: number) {
  const { Button } = ui
  const line = alarmLine(sharedClashes(await read($, editsAtom), await read($, sessions), now), now, width)
  const crosses = witnessRows((await readTestimony($)).crosses, width).map(({ claim, cells }, i) => (
    <Button key={`claim-${i}`} plain label={claim.text} onPress={() => askProof($, claim)}>
      {segmentLines(ui, [cells])}
    </Button>
  ))

  return [...(line === undefined ? [] : listLines(ui, [line])), ...crosses]
}

/** The open view's rows in the `rows` it got. */
async function viewBody($: EngineInterface, ui: Ui, open: View, rows: number, width: number, surface: RenderInput<'Pane'>['surface']) {
  const { Box } = ui
  if (open.kind === 'knight') {
    const cells = isDeskUi(ui) ? { ...ui, deskCells: width } : ui

    return knightBody($, cells, open.rows, width, surface)
  }
  // in the desktop app what comes after the list follows it, and the foot takes the rows left over
  const place = isDeskUi(ui) ? { marginTop: 'md' as const, rowGap: 'xs' as const, flexShrink: 0 } : { flexGrow: 1, marginTop: 1 }
  if (open.kind === 'flow') {
    return (
      <Box flexDirection="column" {...place} overflowY="scroll">
        {flowRows(ui, open.lines, key => pressTask($, key, open.id === 'flow', PANE), (act, key) => pressAct($, act, key, surface))}
      </Box>
    )
  }

  return (
    <Box flexDirection="column" {...place}>
      {open.kind === 'list' ? listLines(ui, open.draw(rows), index => openPhase($, index), act => pressCouncil($, act)) : mapLines(ui, open.draw(rows))}
    </Box>
  )
}

/** The pane's drawing: the scene, what to do next, the tabs over a thin bar, the return card, the open view's list, the other sessions in groups, what is under watch, the repositories, the quota and the automation level. */
export async function renderPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const plainUi = paneUi($, e)
  const now = await $.clock.now()
  const items = [...(await read($, todos)), ...(await read($, tasks))]
  const available = Math.max(1, e.props.bodyColumns ?? DEFAULT_COLUMNS)
  const isDesktop = e.surface === 'desktop'
  // the app's pane is as wide as the user drags it, and its text with it
  const inner = Math.max(1, (isDesktop ? available : Math.min(MAX_SCENE_COLUMNS, available)) - 2 * SIDE_PADDING)
  // the rows the pane shows, not the window's: a taller drawing would have its bottom cut off
  const height = e.props.scroll?.bodyRows
  // the app's own face is narrower than a cell: rows are made longer, and the app cuts what still does not fit
  const chars = isDesktop ? Math.floor(inner * DESK_CHARS) : inner
  const ui = isDesktop ? { ...plainUi, deskCells: chars } : plainUi
  const { Box, Text } = ui
  const bodyRows = isDesktop ? await desktopRows($, e) : (height ?? e.viewport?.rows ?? DEFAULT_BODY_ROWS)

  const views = await viewsOf($, items, now, chars, inner, isDesktop)
  const wantedView = (await read($, viewAtom)).view
  const open = views.find(v => v.id === wantedView) ?? (views[0] as View)
  const { done, total } = summarize(items)
  const accounts = isDesktop ? freshQuotas(await read($, quotas), now) : []
  const quota = isDesktop ? { lines: [], note: '', rows: accounts.length > 1 ? DESK_FOOT_ROWS : 0 } : await quotaOf($, now, inner, bodyRows)
  const restRows = bodyRows - quota.rows
  const replay = await replayNow($, now)
  const scene = await drawScene($, e, available, restRows, replay.step?.lit ?? litWindows(done, total, WINDOWS.length), now)
  // a row of the app's own face is taller than one of the cells the painting is counted in
  const freeRows = Math.floor((restRows - scene.rows) / (isDesktop ? DESK_ROW : 1)) - CHROME_ROWS
  const waiting = open.id === 'todo' ? await alertRows($, ui, now, chars) : []
  // an alert, and the button that stops a replay, come before the advice and the night shift
  const keptRows = (waiting.length > 0 ? ALERT_ROWS : 0) + (replay.state === 'idle' ? 0 : CHRONICLE_ROWS)
  const found = await adviceOf($, now, freeRows - keptRows)
  // nothing to do is nothing to say, where no row has to hold its place
  const advice = isDesktop && found?.target === undefined ? undefined : found
  const parts = await partsOf($, ui, now, chars, advice?.target, isDesktop)
  const adviceRows = advice === undefined ? 0 : NEXT_ROWS + 1
  const card = open.id === 'todo' ? await returnCard($, now, isDesktop ? FACT_CELLS : inner) : []
  const night = open.id === 'todo' ? await nightBlock($, ui, now, chars, freeRows - adviceRows - keptRows) : { node: null, rows: 0 }
  const cardRows = card.length > 0 && freeRows - adviceRows - night.rows - keptRows - card.length - 1 >= MIN_LIST_ROWS ? card.length + 1 : 0
  if (cardRows > 0) noteDrawn(now)
  const alerts = waiting.slice(0, alertRoom(freeRows - adviceRows - night.rows - cardRows - (replay.state === 'idle' ? 0 : CHRONICLE_ROWS)))
  const alarmRows = alerts.length === 0 ? 0 : alerts.length + 1
  // the board has every session's task on it, and the map wants its room: the sessions beside them would only take rows
  const wanted = open.id === 'flow' || open.id === 'land' || open.id === 'knight' ? { ...parts.wanted, waiting: 0, busy: 0, finished: 0 } : parts.wanted
  const room = freeRows - adviceRows - night.rows - cardRows - alarmRows
  // the replay buttons: under the map, where the list is empty, and anywhere while a replay runs, so that it can be stopped
  const isReplayView = replay.state !== 'idle' || open.id === 'land' || (open.id === 'todo' && items.length === 0)
  const isReplayRow = isReplayView && hasButtonRoom(replay, r => shareFor(open, r, wanted), room)
  const share = shareFor(open, room - (isReplayRow ? CHRONICLE_ROWS : 0), wanted)
  const { level } = await read($, autonomy)
  const under = prodRow(ui, prodText(await read($, prod), now), scene.rows, inner) ?? (replay.state !== 'idle' ? chronicleCaption(ui, replay, scene.rows, inner) : isDesktop ? null : foeRow(ui, scene, await read($, knightAtom), inner))
  const lens = await lensCards($, ui, advice !== undefined, open, parts, scene, now, chars)
  // outside the painting's cells the app draws a row of space thinner than a row of text
  const above = isDesktop ? 'md' : 1
  const blocks = [
    alarmRows > 0 && (
      <Box flexDirection="column" marginTop={above} flexShrink={0}>
        {alerts}
      </Box>
    ),
    cardRows > 0 && (
      <Box flexDirection="column" marginTop={above} flexShrink={0}>
        {isDeskUi(ui) ? card.map(row => deskLine({ ...ui, deskCells: FACT_CELLS }, row, undefined, true)) : segmentLines(ui, card)}
      </Box>
    ),
    night.node,
    await viewBody($, ui, open, share.tasks, inner, e.surface),
    isReplayRow && chronicleButtons($, ui, replay),
    groupsBlock($, ui, parts, share, inner),
    section(ui, { title: 'Đang theo dõi', right: '', rightTone: 'muted', lines: listLines(ui, parts.watched.slice(0, share.watches)) }, share.gap, inner),
    section(ui, { title: 'Repo', right: '', rightTone: 'muted', lines: parts.repoRows.slice(0, share.repos) }, share.gap, inner),
  ]
  if (isDeskUi(ui)) {
    const target = advice?.target

    return desktopFrame($, e, scene.rows === 0 ? null : scene.node, lens.rows, (
      <Box flexDirection="column" flexGrow={1} paddingX={SIDE_PADDING} paddingTop="md" paddingBottom="md">
        {under}
        {advice !== undefined && target !== undefined && deskAdvice(ui, advice, () => openAdvice($, target, parts.rows))}
        {deskHeader(ui, views.map(v => ({ id: v.id, label: TAB_LABELS[v.id], isOpen: v.id === open.id, onPress: () => showView($, v.id) })), open)}
        {open.total > 0 && <Box marginTop="xs">{tasksBar(ui, open.done, open.total, open.id === 'todo' && items.some(t => t.status === 'in_progress'))}</Box>}
        {blocks}
        <Box flexGrow={1} />
        {deskFoot(ui, accounts.length > 1 ? accounts : [], level, now, next => setLevel($, next))}
        {lens.picture}
      </Box>
    ))
  }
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
        {blocks}
        {section(ui, { title: QUOTA_TITLE, right: quota.note, rightTone: 'warn', lines: segmentLines(ui, quota.lines) }, 1, inner)}
        {levelRow(ui, LEVELS.map(l => l.id), level, inner, next => setLevel($, next))}
      </Box>
      {under}
      {lens.rows}
      {lens.picture}
    </Box>
  )
}
