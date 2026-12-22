import type { EngineInterface } from 'claude-code'

import type { Repo, SessionRow } from '../types'
import type { Segment } from './gauges'
import { describeRow, layoutRow } from './overview'
import { repoLine, repoName } from './repos'
import { COLORS, ruleBetween } from './style'
import type { PaneLine } from './style'

/** The elements of the surface the pane is drawn on. */
type Ui = ReturnType<EngineInterface['ui']['resolve']>

/** The other sessions, one row each (one that waits for the user stands out), and how many more there are. */
export function sessionLines(ui: Ui, shown: readonly SessionRow[], more: number, now: number, inner: number) {
  const { Text } = ui
  const rows = shown.map(row => {
    const parts = layoutRow(describeRow(row, now), inner)

    return (
      <Text color={COLORS.muted} wrap="truncate-end">
        <Text color={row.state === 'waiting' ? COLORS.lamp : COLORS.muted}>{`${parts.left}${parts.middle}`}</Text>
        {parts.right}
      </Text>
    )
  })

  return more > 0 ? [...rows, <Text color={COLORS.dim}>và {more} phiên khác</Text>] : rows
}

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

/** Rows of coloured pieces, as the quota section has them. */
export function segmentLines(ui: Ui, rows: ReadonlyArray<readonly Segment[]>) {
  const { Text } = ui

  return rows.map(row => (
    <Text wrap="truncate-end">
      {row.map(segment => (
        <Text color={COLORS[segment.tone]}>{segment.text}</Text>
      ))}
    </Text>
  ))
}

/** A titled part of the pane's lower half: `gap` blank rows, the title with a rule to the edge (or to `right`), and its rows; nothing without rows. */
export function section(ui: Ui, title: string, right: string, lines: ReturnType<typeof repoLines>, gap: number, inner: number) {
  const { Box, Text } = ui

  return lines.length === 0 ? null : (
    <Box flexDirection="column" marginTop={gap} flexShrink={0}>
      <Text wrap="truncate-end">
        <Text bold color={COLORS.text}>{`${title} `}</Text>
        <Text color={COLORS.track}>{ruleBetween(title, right, inner)}</Text>
        {right !== '' && <Text color={COLORS.lamp}>{` ${right}`}</Text>}
      </Text>
      {lines}
    </Box>
  )
}

/** The list's rows; a row that names a plan phase is a button that opens the phase. */
export function listLines(ui: Ui, lines: readonly PaneLine[], openPhase: (index: number) => Promise<void>) {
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
