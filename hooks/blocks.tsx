import type { EngineInterface, RenderElement } from 'claude-code'

import type { Level, Repo, SessionRow } from '../types'
import { LEVEL_GAP, levelLabels } from './autonomy'
import type { FlowAct, FlowLine } from './flow'
import type { NextTarget } from './next'
import { SIDE_PADDING } from './constants'
import { deskLine, deskSession, isDeskUi } from './deskview'
import { LENS_ROWS } from './lens'
import type { Card } from './lens'
import { repoLine, repoName } from './repos'
import type { SessionLine } from './sessiongroups'
import type { MapRow } from './territorymap'
import { COLORS, FILLS, GAP, ruleBetween } from './style'
import type { PaneLine, Segment, Tone } from './style'

/** Cells before and between the buttons of an open task. */
const BUTTON_GAP = 2

/** The elements of the surface the pane is drawn on. */
type Ui = ReturnType<EngineInterface['ui']['resolve']>

/** The repositories, one row each, and how many more there are. */
export function repoLines(ui: Ui, repos: { shown: readonly Repo[]; more: number }, inner: number) {
  const { Text } = ui
  const rows = repos.shown.flatMap(repo => {
    if (repo.status === undefined) return []
    const parts = repoLine(repoName(repo.root), repo.status, inner)

    return [<Text color={COLORS.muted} wrap="truncate-end">{`${parts.left}${parts.middle}${parts.right}`}</Text>]
  })

  return repos.more > 0 ? [...rows, <Text color={COLORS.dim}>và {repos.more} repo khác</Text>] : rows
}

/** Rows of coloured pieces, as the session groups and the quota section have them. */
export function segmentLines(ui: Ui, rows: ReadonlyArray<readonly Segment[]>) {
  return rows.map(row => segmentLine(ui, row))
}

function segmentLine(ui: Ui, row: readonly Segment[]) {
  if (isDeskUi(ui)) return deskLine(ui, row)
  const { Text } = ui

  return (
    <Text wrap="truncate-end">
      {row.map(segment => (
        <Text bold={segment.isBold === true} color={COLORS[segment.tone]} {...(segment.fill === undefined ? {} : { backgroundColor: FILLS[segment.fill] })}>{segment.text}</Text>
      ))}
    </Text>
  )
}

/** The land map's rows: each piece in its own colours. */
export function mapLines(ui: Ui, rows: ReadonlyArray<MapRow>) {
  const { Box, Text } = ui
  const lines = rows.map(row => (
    <Text wrap="truncate-end">
      {row.map(s => (
        <Text bold={s.isBold === true} color={s.color} {...(s.background === undefined ? {} : { backgroundColor: s.background })}>{s.text}</Text>
      ))}
    </Text>
  ))
  if (!isDeskUi(ui)) return lines

  // its tiles are cells: they need a face in which every character is one
  return [
    <Box mono flexDirection="column">
      {lines}
    </Box>,
  ]
}

/** A row that shows the card of what it tells of while the pointer is on it: nothing is asked of the mod, the terminal does it. */
function lensed(ui: Ui, about: string, row: ReturnType<typeof segmentLine>) {
  const { Box } = ui

  return (
    <Box flexDirection="column" flexShrink={0} hover={{ scope: `lens-${about}` }}>
      {row}
    </Box>
  )
}

/** A card over the advice, under the painting; shown by its row's hover, or always when `isOpen`. */
export function lensCard(ui: Ui, about: string, card: Card, top: number, width: number, isOpen = false) {
  const { Box } = ui
  // the desktop app's card for what the pointer is on in the painting lies under it, the others over its foot
  const place = !isDeskUi(ui) ? { top, width, height: LENS_ROWS } : isOpen ? { top: 0, right: 0, paddingY: 'sm' as const } : { bottom: 0, right: 0, paddingY: 'sm' as const }
  const shown = isOpen ? {} : { display: 'none' as const, hover: { scope: `lens-${about}`, display: 'flex' as const } }

  return (
    <Box position="absolute" left={0} {...place} paddingX={SIDE_PADDING} flexDirection="column" backgroundColor={COLORS.lens} {...shown}>
      {segmentLines(ui, card)}
    </Box>
  )
}

/** The rows of a session group; the name of a waiting session is a button. */
export function sessionLines(ui: Ui, lines: readonly SessionLine[], onPress: (row: SessionRow) => unknown) {
  const { Button } = ui
  const rowOf = (cells: readonly Segment[]) => (isDeskUi(ui) ? deskSession(ui, cells) : segmentLine(ui, cells))

  return lines.map(({ cells, about, press }) =>
    lensed(
      ui,
      about,
      press === undefined ? (
        rowOf(cells)
      ) : (
        <Button key={`tell-${press.sessionId}`} plain label={press.name} onPress={() => onPress(press)}>
          {rowOf(cells)}
        </Button>
      ),
    ),
  )
}

/** The filled label of a button that acts, with a blank cell on each side where there is room (`isPadded`). */
export function chip(ui: Ui, label: string, isPadded = true) {
  const { Box, Text } = ui
  if (!isDeskUi(ui)) return <Text color={COLORS.text} backgroundColor={COLORS.track}>{isPadded ? ` ${label} ` : label}</Text>

  return (
    <Box backgroundColor={COLORS.track} paddingX="sm" paddingY="xs">
      <Text size="footnote" weight="medium" color={COLORS.text}>{label}</Text>
    </Box>
  )
}

const isSetIn = (cells?: readonly Segment[]): boolean => cells?.[0]?.text.startsWith(' ') === true

/** The rows of the board and of the opening screen: a task's rows open it, the open one's buttons stand in a row of their own. */
export function flowRows(ui: Ui, lines: readonly FlowLine[], onTask: (key: string) => unknown, onAct: (act: FlowAct, key: string) => unknown) {
  const { Box, Button } = ui

  return lines.map(({ cells, press, buttons }, index) => {
    if (buttons !== undefined) {
      return (
        <Box gap={BUTTON_GAP} paddingLeft={BUTTON_GAP} flexShrink={0}>
          {buttons.map(({ act, key, label }) => (
            <Button key={`${act}-${key}`} plain label={label} onPress={() => onAct(act, key)}>
              {chip(ui, label)}
            </Button>
          ))}
        </Box>
      )
    }
    // an item takes two rows, the second set in: a little air before the next one tells them apart
    const isNext = isDeskUi(ui) && !isSetIn(cells) && isSetIn(lines[index - 1]?.cells)
    const spaced = (row: RenderElement) => (isNext ? <Box flexDirection="column" marginTop="xs">{row}</Box> : row)
    if (press === undefined) return spaced(segmentLine(ui, cells))
    const isFirst = lines.findIndex(l => l.press === press) === index

    return spaced(lensed(
      ui,
      press,
      <Button key={isFirst ? `task-${press}` : `task-${press}-more`} plain label={cells[0]?.text.trim() ?? press} onPress={() => onTask(press)}>
        {segmentLine(ui, cells)}
      </Button>,
    ))
  })
}

/** The advice at the top with the blank row under it; what it names is a button. */
export function nextRows(ui: Ui, lines: ReadonlyArray<{ cells: readonly Segment[]; target?: NextTarget }>, onPress: (target: NextTarget) => unknown) {
  const { Box, Button } = ui

  return (
    <Box flexDirection="column" marginBottom={1} flexShrink={0}>
      {lines.map(({ cells, target }) =>
        target === undefined ? (
          segmentLine(ui, cells)
        ) : (
          <Button key="next" plain label={cells[0]?.text ?? ''} onPress={() => onPress(target)}>
            {segmentLine(ui, cells)}
          </Button>
        ),
      )}
    </Box>
  )
}

/** A titled part of the pane: its title with a rule to the edge (or to `right`), and its rows. */
export type Section = { title: string; right: string; rightTone: Tone; lines: ReturnType<typeof repoLines> }

/** `gap` blank rows and the section; nothing without rows. */
export function section(ui: Ui, { title, right, rightTone, lines }: Section, gap: number, inner: number) {
  const { Box, Text } = ui

  if (lines.length === 0) return null
  if (isDeskUi(ui)) {
    return (
      <Box flexDirection="column" marginTop="lg" rowGap="xs" flexShrink={0}>
        <Text size="footnote" tabular color={COLORS.muted}>
          <Text weight="medium">{title}</Text>
          {right !== '' && <Text color={rightTone === 'warn' ? COLORS.warn : COLORS.dim}>{`  ${right}`}</Text>}
        </Text>
        {lines}
      </Box>
    )
  }

  return (
    <Box flexDirection="column" marginTop={gap} flexShrink={0}>
      <Text wrap="truncate-end">
        <Text bold color={COLORS.text}>{`${title} `}</Text>
        <Text color={COLORS.track}>{ruleBetween(title, right, inner)}</Text>
        {right !== '' && <Text color={COLORS[rightTone]}>{` ${right}`}</Text>}
      </Text>
      {lines}
    </Box>
  )
}

/** The list's rows; a row that names a plan phase is a button that opens the phase. */
export function listLines(ui: Ui, lines: readonly PaneLine[], openPhase: (index: number) => unknown = () => undefined, onAct: (act: string) => unknown = () => undefined) {
  const { Button, Text } = ui

  return lines.map(line => {
    const { phase, act } = line
    const text = isDeskUi(ui) ? deskLine(ui, [line], 'body') : (
      <Text bold={line.isBold} color={COLORS[line.tone]} wrap="truncate-end">
        {line.text}
      </Text>
    )

    if (act !== undefined) {
      return (
        <Button key={`council-${act}`} plain label={line.text} onPress={() => onAct(act)}>
          {text}
        </Button>
      )
    }

    return phase === undefined ? (
      text
    ) : (
      <Button key={`phase-${phase}`} plain label={line.text} onPress={() => openPhase(phase)}>
        {text}
      </Button>
    )
  })
}

/** The automation levels side by side, the one in force lit; always drawn, so the user sees how far the session goes on its own. */
export function levelRow(ui: Ui, levels: readonly Level[], current: Level, inner: number, onPress: (level: Level) => unknown) {
  const { Box, Button, Text } = ui
  const { title, labels } = levelLabels(inner)

  return (
    <Box marginTop={1} gap={LEVEL_GAP} flexShrink={0}>
      {title !== '' && <Text color={COLORS.dim}>{title}</Text>}
      {levels.map((level, i) => (
        <Button key={`level-${level}`} plain label={labels[i] ?? level} onPress={() => onPress(level)}>
          <Text bold={level === current} color={level === current ? COLORS.lamp : COLORS.dim}>
            {labels[i] ?? level}
          </Text>
        </Button>
      ))}
    </Box>
  )
}

/** A line in the middle right under the painting: over the blank row there in a terminal, a row of its own in the desktop app. */
export function caption(ui: Ui, top: number, inner: number, children: RenderElement | RenderElement[]) {
  const { Box } = ui
  const place = isDeskUi(ui) ? { width: '100%', paddingBottom: 'sm' as const } : { position: 'absolute' as const, top, left: SIDE_PADDING, width: inner }

  return (
    <Box {...place} justifyContent="center" gap={GAP}>
      {children}
    </Box>
  )
}
