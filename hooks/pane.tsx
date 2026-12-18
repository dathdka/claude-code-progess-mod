import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { Activity, GaugeState, Item, PlanView, Repo, RoadmapPhase, SessionRow } from '../types'
import { sessionBlock, stripLines } from './blocks'
import { sceneCells } from './compositor'
import { mark, present, summarize } from './helpers'
import { EMPTY_ACTIVITY, describeDoing } from './activity'
import { CARD_PADDING, DEFAULT_COLUMNS, STALE_CALLS } from './constants'
import { formatGauges } from './gauges'
import { CHROME_ROWS, DEFAULT_BODY_ROWS, MAX_SCENE_COLUMNS, litWindows, sceneLayout, stripRoom } from './layout'
import { visibleRows } from './overview'
import { currentPhase, mergePlans, phaseDoneCount } from './plan'
import { MAX_LIST_ROWS, phaseLines, phaseNumber, shownFocus, taskLines, toneColor } from './planview'
import type { PlanLine } from './planview'
import { roadmapLine, roadmapPhasesOf, roadmapProgress, roadmapRows } from './roadmap'
import { timingText } from './progress'
import { visibleRepos } from './repos'
import { COLORS, barParts, truncate } from './style'
import { WINDOWS } from './world'
import { appliedPlans, moveFocus, toggleView } from './planstate'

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
/** The focus header row besides the phase number and name: a space, a space, `[ ‹ ]`, a space and `[ › ]`. */
const FOCUS_ROW_FIXED = 1 + 1 + 5 + 1 + 5

/** The pane's drawing. */
export async function renderPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const ui = $.ui.resolve(e)
  const { Box, Button, Text } = ui
  const items = [...(await read($, todos)), ...(await read($, tasks))]
  const { done, total, percent } = summarize(items)
  const now = await $.clock.now()
  const started = await read($, startedAt)
  const finished = await read($, finishedAt)
  const elapsed = started === 0 ? 0 : (finished || now) - started
  const timing = timingText(elapsed, done, total, finished !== 0)
  const idle = await read($, idleCalls)
  const isStale = idle >= STALE_CALLS && items.some(i => i.status === 'in_progress')
  const { shown, more } = visibleRows(await read($, sessions))
  const blockRows = shown.length + (more > 0 ? 1 : 0)

  const doing = describeDoing(await read($, activity), now)
  const shownRepos = visibleRepos(await read($, repos))
  const gaugeState = await read($, gauges)
  const applied = await appliedPlans($)
  const plan = mergePlans(applied)
  const view = await read($, viewAtom)
  const isPlanView = plan !== null && view.view === 'plan'
  const planTasks = plan === null ? 0 : plan.phases.reduce((sum, p) => sum + p.tasks.length, 0)
  const planDone = plan === null ? 0 : plan.phases.reduce((sum, p) => sum + phaseDoneCount(p), 0)
  const planPercent = planTasks === 0 ? 0 : Math.round((planDone / planTasks) * 100)
  const roadmap = roadmapPhasesOf(await read($, roadmapAtom))
  const roadmapCount = roadmap.length === 0 ? 0 : 1
  const isRoadmapView = roadmapCount === 1 && view.view === 'roadmap'
  const roadmapPercent = roadmapCount === 0 ? 0 : Math.round((roadmap.filter(p => p.status === 'done').length / roadmap.length) * 100)
  const toggleCount = plan !== null || roadmapCount === 1 ? 1 : 0

  const available = Math.max(1, (e.props.bodyColumns ?? DEFAULT_COLUMNS + 2 * CARD_PADDING) - 2 * CARD_PADDING)
  const inner = Math.min(MAX_SCENE_COLUMNS, available)
  const gaugeSegments = gaugeState === null ? undefined : formatGauges(gaugeState.readings, now, inner)
  const bodyRows = e.props.scroll?.bodyRows ?? e.viewport?.rows ?? DEFAULT_BODY_ROWS
  const Raster = e.surface === 'terminal' && 'Raster' in ui ? ui.Raster : undefined
  const layout = Raster === undefined ? undefined : sceneLayout(available, bodyRows)
  const scene =
    Raster === undefined || layout === undefined ? null : (
      <Raster
        key="scene"
        columns={layout.columns}
        rows={layout.rows}
        cells={sceneCells(layout.columns, layout.firstRow, layout.rows, litWindows(done, total, WINDOWS.length))}
      />
    )

  const sessions_ = sessionBlock(ui, shown, more, now, inner)
  const wanted = present(stripLines(ui, gaugeSegments, doing, shownRepos, inner))
  const strip = wanted.slice(0, stripRoom(bodyRows, layout?.rows ?? 0, blockRows + toggleCount + roadmapCount, wanted.length))
  const stripBlock = <Box flexDirection="column">{strip}</Box>
  const room = Math.max(1, bodyRows - CHROME_ROWS - (layout?.rows ?? 0) - blockRows - strip.length - toggleCount - roadmapCount)
  const shownItems = [
    ...items.filter(i => i.status === 'in_progress'),
    ...items.filter(i => i.status !== 'in_progress'),
  ].slice(0, room)
  const barPercent = isRoadmapView ? roadmapPercent : isPlanView ? planPercent : percent
  const { filled, rest } = barParts(barPercent, inner)
  const barAccent = barPercent === 100 ? COLORS.success : COLORS.accent
  const accent = percent === 100 ? COLORS.success : COLORS.accent
  const height = e.viewport?.rows === undefined ? undefined : Math.max(1, e.viewport.rows - 1)

  const drawLine = (line: PlanLine) => (
    <Text bold={line.isBold} color={toneColor(line.tone)}>
      {line.text}
    </Text>
  )
  const roadmapShown = roadmapCount === 0 ? undefined : roadmapLine(roadmap, inner)
  const roadmapRow = roadmapShown === undefined ? null : <Text color={roadmapShown.isDone ? COLORS.success : COLORS.accent}>{roadmapShown.text}</Text>
  const toggleRow =
    toggleCount === 0 ? null : (
      <Box>
        {plan !== null && <Button key="plan-toggle" label={isPlanView ? 'Todo' : 'Plan'} onPress={() => toggleView($, 'plan')} />}
        {plan !== null && roadmapCount === 1 && <Text> </Text>}
        {roadmapCount === 1 && <Button key="roadmap-toggle" label={isRoadmapView ? 'Todo' : 'Roadmap'} onPress={() => toggleView($, 'roadmap')} />}
      </Box>
    )
  // drawn besides the rows: padding (2) + bar (1) + roadmap line (1) + buttons (1) + scene + strip + sessions
  const roadmapBlock = !isRoadmapView ? null : (
    <Box flexDirection="column">
      {stripBlock}
      {sessions_}
      {roadmapRows(roadmap, roadmapProgress(roadmap, applied), Math.max(1, bodyRows - 5 - (layout?.rows ?? 0) - blockRows - strip.length), inner).map(drawLine)}
    </Box>
  )
  const current = plan === null ? 0 : currentPhase(plan)
  const focus = plan === null ? 0 : shownFocus(view.focus, view.pressedAt, now, current, plan.phases.length)
  // drawn: padding (2) + bar (1) + toggle row (1) + scene + sessions + strip; the header and the focus header are taken from this room
  const planRoom = Math.max(1, bodyRows - 4 - (layout?.rows ?? 0) - blockRows - strip.length - roadmapCount)
  const listRows = plan === null ? 0 : Math.max(1, Math.min(MAX_LIST_ROWS, plan.phases.length, planRoom - 5))
  const headerPrefix = `${planPercent}%  ${planDone}/${planTasks} · `
  // one phase named like the plan: the header and the phase row show the name already
  const isTitlePhase = plan !== null && plan.phases.length === 1 && plan.phases[0]?.name === plan.title
  const planBlock =
    plan === null ? null : (
      <Box flexDirection="column">
        <Text>
          <Text bold color={barAccent}>
            {planPercent}%
          </Text>
          <Text color={COLORS.muted}>
            {'  '}
            {planDone}/{planTasks} · {truncate(plan.title, Math.max(1, inner - headerPrefix.length))}
          </Text>
        </Text>
        {stripBlock}
        {sessions_}
        {phaseLines(plan, focus, current, listRows, inner).map(drawLine)}
        <Box>
          <Text color={COLORS.accent}>
            {phaseNumber(focus)}
            {isTitlePhase ? '' : ` ${truncate(plan.phases[focus]?.name ?? '', Math.max(1, inner - phaseNumber(focus).length - FOCUS_ROW_FIXED))}`}{' '}
          </Text>
          <Button key="plan-prev" label="‹" onPress={() => moveFocus($, -1)} />
          <Text> </Text>
          <Button key="plan-next" label="›" onPress={() => moveFocus($, 1)} />
        </Box>
        {taskLines(plan, focus, Math.max(1, planRoom - 2 - listRows), inner).map(drawLine)}
      </Box>
    )

  return (
    <Box
      flexDirection="column"
      paddingX={CARD_PADDING}
      paddingY={CARD_PADDING}
      backgroundColor={COLORS.card}
      height={height}
    >
      {scene}
      <Text>
        <Text color={barAccent}>{filled}</Text>
        <Text color={COLORS.track}>{rest}</Text>
      </Text>
      {roadmapRow}
      {toggleRow}
      {isRoadmapView ? roadmapBlock : isPlanView ? planBlock : total === 0 ? (
        <Box flexDirection="column">
          <Text color={COLORS.muted}>No tasks yet. They appear when Claude plans work.</Text>
          {stripBlock}
          {sessions_}
        </Box>
      ) : (
        <Box flexDirection="column">
          <Text>
            <Text bold color={accent}>
              {percent}%
            </Text>
            <Text color={COLORS.muted}>
              {'  '}
              {done}/{total} tasks
            </Text>
          </Text>
          {timing !== '' && <Text color={COLORS.muted}>{timing}</Text>}
          {isStale && <Text color={COLORS.warn}>⚠ no update for {idle} tool calls</Text>}
          {stripBlock}
          {sessions_}
          <Text> </Text>
          {shownItems.map(i => (
            <Text>
              <Text color={i.status === 'completed' ? COLORS.success : COLORS.muted}>
                {mark(i.status)}{' '}
              </Text>
              <Text
                bold={i.status === 'in_progress'}
                color={
                  i.status === 'in_progress'
                    ? COLORS.active
                    : i.status === 'completed'
                      ? COLORS.doneText
                      : COLORS.text
                }
              >
                {truncate(i.label, inner - 2)}
              </Text>
            </Text>
          ))}
          {items.length > shownItems.length && (
            <Text color={COLORS.muted}>… +{items.length - shownItems.length} more</Text>
          )}
        </Box>
      )}
    </Box>
  )
}
