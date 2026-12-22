import type { EngineInterface } from 'claude-code'

import type { Level, Repo, SessionRow } from '../types'
import { LEVEL_GAP, levelLabels } from './autonomy'
import { repoLine, repoName } from './repos'
import type { SessionLine } from './sessiongroups'
import { COLORS, ruleBetween } from './style'
import type { PaneLine, Segment, Tone } from './style'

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
  const { Text } = ui

  return (
    <Text wrap="truncate-end">
      {row.map(segment => (
        <Text bold={segment.isBold === true} color={COLORS[segment.tone]}>{segment.text}</Text>
      ))}
    </Text>
  )
}

/** The rows of a session group; the name of a waiting session is a button. */
export function sessionLines(ui: Ui, lines: readonly SessionLine[], onPress: (row: SessionRow) => unknown) {
  const { Button } = ui

  return lines.map(({ cells, press }) =>
    press === undefined ? (
      segmentLine(ui, cells)
    ) : (
      <Button key={`tell-${press.sessionId}`} plain label={press.name} onPress={() => onPress(press)}>
        {segmentLine(ui, cells)}
      </Button>
    ),
  )
}

/** A titled part of the pane: its title with a rule to the edge (or to `right`), and its rows. */
export type Section = { title: string; right: string; rightTone: Tone; lines: ReturnType<typeof repoLines> }

/** `gap` blank rows and the section; nothing without rows. */
export function section(ui: Ui, { title, right, rightTone, lines }: Section, gap: number, inner: number) {
  const { Box, Text } = ui

  return lines.length === 0 ? null : (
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
export function listLines(ui: Ui, lines: readonly PaneLine[], openPhase: (index: number) => unknown = () => undefined) {
  const { Button, Text } = ui

  return lines.map(line => {
    const { phase } = line
    const text = (
      <Text bold={line.isBold} color={COLORS[line.tone]} wrap="truncate-end">
        {line.text}
      </Text>
    )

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
