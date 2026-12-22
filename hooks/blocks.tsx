import type { EngineInterface } from 'claude-code'

import type { Repo, SessionRow } from '../types'
import type { Segment } from './gauges'
import { describeRow, layoutRow } from './overview'
import { repoLine, repoName } from './repos'
import { COLORS } from './style'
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

/** The lines under the sessions, in order: one per repository, how many more there are, and the gauges. */
export function stripLines(ui: Ui, gauges: readonly Segment[] | undefined, repos: { shown: readonly Repo[]; more: number }, inner: number) {
  const { Text } = ui
  const repoLines = repos.shown.flatMap(repo => {
    if (repo.status === undefined) return []
    const parts = repoLine(repoName(repo.root), repo.status, inner)

    return [<Text color={COLORS.muted} wrap="truncate-end">{`${parts.left}${parts.middle}${parts.right}`}</Text>]
  })
  const moreLine = repos.more > 0 ? [<Text color={COLORS.dim}>và {repos.more} repo khác</Text>] : []
  const gaugeLine =
    gauges === undefined
      ? []
      : [
          <Text wrap="truncate-end">
            {gauges.map(segment => (
              <Text color={COLORS[segment.tone]}>{segment.text}</Text>
            ))}
          </Text>,
        ]

  return [...repoLines, ...moreLine, ...gaugeLine]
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
