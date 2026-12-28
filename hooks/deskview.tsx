import type { EngineInterface, RenderElement } from 'claude-code'

import type { AccountQuota, Level, Limit } from '../types'
import { LEVELS } from './autonomy'
import { barSvg, deskRow, inkOf, stepGap } from './deskrows'
import type { Column, Mark, Words } from './deskrows'
import { WARN_PERCENT, columnName, resetText } from './gauges'
import type { NextUp } from './next'
import { formatDuration } from './progress'
import { COLORS } from './style'
import type { Segment } from './style'

type Resolved = ReturnType<EngineInterface['ui']['resolve']>
/** The elements of the desktop pane, with the cells its rows are made for: rows drawn with them are set in the app's own face. */
export type DeskUi = Resolved & { deskCells: number }

/** Characters of the app's face that take as much room as one cell, measured on Vietnamese text. */
export const DESK_CHARS = 1.25
/** Wider than any fact of the return card, which the app wraps itself. */
export const FACT_CELLS = 400

export const isDeskUi = (ui: Resolved): ui is DeskUi => 'deskCells' in ui

const ICON_PX = 16
const BAR_PX = 4
const THIN_PX = 3
/** Pixels a step of a task's track takes. */
const STEP_PX = 18
/** A bar that fills less than this share of the row keeps its own width. */
const FULL_SHARE = 0.9
const CELL_PX = 7
/** More tasks than this make segments too thin to tell apart. */
const MAX_SEGMENTS = 30
/** A figure read longer ago than this says so. */
const OLD_MS = 60 * 60_000

const svg = (body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" width="${ICON_PX}" height="${ICON_PX}" viewBox="0 0 16 16">${body}</svg>`
const ICONS: Readonly<Record<Mark, { source: string; alt: string }>> = {
  done: { alt: 'xong', source: svg(`<path d="M3.5 8.4l3 3 6-6.6" fill="none" stroke="${COLORS.dim}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`) },
  now: { alt: 'đang làm', source: svg(`<circle cx="8" cy="8" r="6" fill="${COLORS.lamp}" opacity=".22"/><circle cx="8" cy="8" r="3.2" fill="${COLORS.lamp}"/>`) },
  todo: { alt: 'chưa làm', source: svg(`<circle cx="8" cy="8" r="4.2" fill="none" stroke="#5a687d" stroke-width="1.4"/>`) },
}

function svgOf(ui: Resolved, props: { source: string; alt: string; width?: number; height: number }) {
  if (!('Svg' in ui)) return null
  const { Svg } = ui

  return <Svg {...props} />
}

type Size = 'footnote' | 'body'

function wordsOf(ui: Resolved, words: readonly Words[], size: Size, isTitle = false, isWrapped = false) {
  const { Text } = ui

  return (
    <Text size={size} tabular {...(isWrapped ? { wrap: 'wrap', maxLines: 2 } : { wrap: 'truncate-end' })}>
      {words.map(w => (
        <Text weight={isTitle ? 'medium' : w.isBold ? 'semibold' : 'regular'} color={COLORS[isTitle && w.tone === 'text' ? 'muted' : inkOf(w)]}>{w.text}</Text>
      ))}
    </Text>
  )
}

function columnNode(ui: Resolved, column: Column, cells: number, size: Size, isTitle: boolean, isWrapped: boolean) {
  const { Box } = ui
  const { bar, mark, words } = column
  if (bar !== undefined) {
    const share = bar.parts.reduce((sum, p) => sum + p.share, 0)
    const source = barSvg(bar.parts.map(p => ({ share: p.share, color: COLORS[p.tone] })), bar.isStepped ? 60 / bar.parts.length : 0)
    const width = bar.isStepped ? bar.parts.length * STEP_PX : share >= cells * FULL_SHARE ? undefined : share * CELL_PX

    return svgOf(ui, { source, alt: ' ', height: THIN_PX, ...(width === undefined ? {} : { width }) })
  }
  if (mark === undefined) return wordsOf(ui, words, size, isTitle, isWrapped)

  return (
    <Box alignItems="center" gap={1} minWidth={0}>
      <Box flexShrink={0}>{svgOf(ui, { ...ICONS[mark], width: ICON_PX, height: ICON_PX })}</Box>
      <Box flexShrink={1} minWidth={0}>
        {wordsOf(ui, words, size)}
      </Box>
    </Box>
  )
}

/** A row that was made for a terminal, in the app's own face: columns keep their places, the last one its edge, rules go. With `isWrapped` a long text goes on in a second row. */
export function deskLine(ui: DeskUi, row: readonly Segment[], size?: Size, isWrapped = false): RenderElement {
  const { Box, Text } = ui
  const { indent, columns, isFlush, isTitle } = deskRow(row, ui.deskCells)
  if (columns.length === 0) return <Text size="caption"> </Text>
  // a row with nothing in it that stands out is a note to the one above
  const isNote = columns.every(c => c.bar === undefined && c.words.every(w => w.tone !== 'text' && w.tone !== 'lamp'))
  const textSize = size ?? (isTitle || isNote ? 'footnote' : 'body')
  const last = columns.length - 1

  return (
    <Box width="100%" alignItems={isWrapped ? 'flex-start' : 'center'}>
      {indent > 0 && <Box width={indent} flexShrink={0} />}
      {columns.map((column, i) => {
        const isEdge = i === last && isFlush
        const isWide = i === (isFlush ? last - 1 : last)
        const cells = (columns[i + 1]?.at ?? 0) - column.at

        return (
          <Box {...(isWide ? { flexGrow: 1, flexShrink: 1, minWidth: 0 } : { flexShrink: 0 })} {...(isWide || isEdge || column.bar !== undefined ? {} : { width: cells })} {...(isEdge || (i > 0 && columns[i - 1]?.bar !== undefined) ? { paddingLeft: 2 } : {})}>
            {columnNode(ui, column, ui.deskCells, isEdge && !isTitle ? 'footnote' : textSize, isTitle, isWrapped && isWide)}
          </Box>
        )
      })}
    </Box>
  )
}

/** A bar across the pane: one segment per task while they can be told apart. */
export function tasksBar(ui: Resolved, done: number, total: number, isRunning: boolean) {
  const isSegmented = total > 0 && total <= MAX_SEGMENTS
  const segments = Array.from({ length: total }, (_, i) => ({ share: 1, color: i < done ? COLORS.lamp : i === done && isRunning ? RUNNING : COLORS.track }))
  const plain = [{ share: done, color: COLORS.lamp }, { share: Math.max(total, 1) - done, color: COLORS.track }]

  return svgOf(ui, { source: isSegmented ? barSvg(segments, stepGap(total)) : barSvg(plain, 0), alt: total === 0 ? ' ' : `${done} / ${total} việc xong`, height: BAR_PX })
}
/** The segment of the task at work: the lamp's yellow, half lit. */
const RUNNING = '#97885a'

/** The header's height with the large count in it, so that the tabs stay where they are in a view without one. */
const HEADER_ROWS = 1.6

export type DeskTab = { id: string; label: string; isOpen: boolean; onPress: () => unknown }

/** The tabs, and at the right how far the open one is, the count larger than anything else in the pane. */
export function deskHeader(ui: Resolved, tabs: readonly DeskTab[], status: { done: number; total: number; note: string; isWarning: boolean }) {
  const { Box, Button, Text } = ui
  const { done, total, note, isWarning } = status

  return (
    <Box width="100%" minHeight={HEADER_ROWS} justifyContent="space-between" alignItems="center" flexWrap="wrap" columnGap={2}>
      <Box gap={2} flexShrink={0}>
        {tabs.map(t => {
          const label = (
            <Text weight={t.isOpen ? 'semibold' : 'regular'} color={t.isOpen ? COLORS.text : COLORS.muted}>
              {t.label}
            </Text>
          )

          return tabs.length === 1 ? label : <Button key={`tab-${t.id}`} plain label={t.label} onPress={t.onPress}>{label}</Button>
        })}
      </Box>
      <Box alignItems="flex-end" gap={1} flexShrink={1} minWidth={0}>
        {total > 0 && (
          <Text tabular color={COLORS.muted}>
            <Text size="heading" weight="semibold" color={COLORS.lamp}>{String(done)}</Text>
            {` / ${total}`}
          </Text>
        )}
        {note !== '' && <Text size="footnote" tabular wrap="truncate-end" color={isWarning ? COLORS.warn : COLORS.muted}>{note}</Text>}
      </Box>
    </Box>
  )
}

/** What, why or for what in small beside it, and a figure at the edge. */
function namedRow(ui: Resolved, name: Words, about: string, end: Words) {
  const { Box, Text } = ui

  return (
    <Box width="100%" alignItems="center" gap={2}>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text wrap="truncate-end">
          <Text weight={name.isBold ? 'semibold' : 'regular'} color={COLORS[name.tone]}>{name.text}</Text>
          {about !== '' && <Text size="footnote" color={COLORS.muted}>{`   ${about}`}</Text>}
        </Text>
      </Box>
      {end.text !== '' && (
        <Box flexShrink={0}>
          <Text size="footnote" tabular color={COLORS[end.tone]}>{end.text}</Text>
        </Box>
      )}
    </Box>
  )
}

/** Another session's row, from its three cells. */
export function deskSession(ui: Resolved, [name, about, end]: readonly Segment[]): RenderElement {
  return namedRow(ui, { text: name?.text ?? '', tone: name?.tone ?? 'text', isBold: false }, about?.text ?? '', { text: end?.text ?? '', tone: end?.tone ?? 'muted', isBold: false })
}

/** The one thing to do now: what, why, and for how long it has waited. */
export function deskAdvice(ui: Resolved, next: NextUp, onPress: () => unknown) {
  const { Box, Button } = ui

  return (
    <Box flexDirection="column" marginBottom="lg" flexShrink={0}>
      <Button key="next" plain label={next.title} onPress={onPress}>
        {namedRow(ui, { text: next.title, tone: 'text', isBold: true }, next.why, { text: next.age, tone: 'lamp', isBold: false })}
      </Button>
    </Box>
  )
}

/** One window of an account as `5 giờ 52%`; a hot one says when it resets. */
function windowText(ui: Resolved, limit: Limit, now: number) {
  const { Text } = ui
  const isOver = limit.resetsAt !== undefined && Date.parse(limit.resetsAt) <= now
  const isHot = !isOver && limit.percent >= WARN_PERCENT
  const left = isHot ? resetText(limit.resetsAt, now) : undefined
  const figure = isOver ? 'đã reset' : `${limit.percent}%${left === undefined ? '' : `, reset sau ${left}`}`

  return (
    <Text>
      {`   ${columnName(limit.kind)} `}
      <Text color={isHot ? COLORS.warn : isOver ? COLORS.dim : COLORS.text}>{figure}</Text>
    </Text>
  )
}

/** The accounts in one row while they fit; the label of the session's own stands out, and figures read long ago say so. */
function deskQuota(ui: Resolved, accounts: readonly AccountQuota[], now: number) {
  const { Box, Text } = ui

  return (
    <Box width="100%" flexWrap="wrap" justifyContent="space-between" columnGap={2}>
      {accounts.map(q => (
        <Text key={`quota-${q.account}`} size="footnote" tabular color={COLORS.muted}>
          <Text weight={q.isOwn ? 'semibold' : 'medium'} color={q.isOwn ? COLORS.text : COLORS.dim}>{q.account}</Text>
          {q.limits.map(l => windowText(ui, l, now))}
          {now - q.at >= OLD_MS && <Text color={COLORS.dim}>{`   ${formatDuration(now - q.at)} trước`}</Text>}
        </Text>
      ))}
    </Box>
  )
}

/** The mono rows the foot takes besides the levels: the accounts. */
export const DESK_FOOT_ROWS = 1
/** The mono rows one row of the list takes, with what the sections' gaps add. */
export const DESK_ROW = 1.35

/** What holds for every view: the accounts' quotas and the automation level. */
export function deskFoot(ui: Resolved, accounts: readonly AccountQuota[], current: Level, now: number, onPress: (level: Level) => unknown) {
  const { Box } = ui

  return (
    <Box flexDirection="column" flexShrink={0} marginTop="lg" rowGap="xs">
      {accounts.length > 0 && deskQuota(ui, accounts, now)}
      {deskLevels(ui, current, onPress)}
    </Box>
  )
}

/** The automation levels at the right of their name, the one in force lit. */
function deskLevels(ui: Resolved, current: Level, onPress: (level: Level) => unknown) {
  const { Box, Button, Text } = ui

  return (
    <Box width="100%" justifyContent="space-between" alignItems="center" flexWrap="wrap" columnGap={2}>
      <Text size="footnote" color={COLORS.muted}>Tự động</Text>
      <Box gap={2} flexShrink={0}>
        {LEVELS.map(({ id, label }) => (
          <Button key={`level-${id}`} plain label={label} onPress={() => onPress(id)}>
            <Text size="footnote" weight={id === current ? 'semibold' : 'regular'} color={id === current ? COLORS.lamp : COLORS.muted}>{label}</Text>
          </Button>
        ))}
      </Box>
    </Box>
  )
}
