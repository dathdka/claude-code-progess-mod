import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { Resume, SessionRow } from '../types'
import { isDrawnLately } from './away'
import { cardLines, waitingLine } from './resume'
import { EMPTY_RESUME } from './share'
import { COLORS } from './style'

const sessions = atom({ plugin: 'task-progress', key: 'sessions' } as const, [] as SessionRow[])
const resumeAtom = atom({ plugin: 'task-progress', key: 'resume' } as const, EMPTY_RESUME as Resume)

type Ui = ReturnType<EngineInterface['ui']['resolve']>

/** The band: the waiting line (lamp) over this session's resume card (muted, its first line plain). */
export function bandTree(ui: Ui, waiting: string, card: readonly string[]) {
  const { Box, Text } = ui

  return (
    <Box flexDirection="column">
      {waiting !== '' && (
        <Text color={COLORS.lamp} wrap="truncate-end">
          {waiting}
        </Text>
      )}
      {card.map((line, i) => (
        <Text key={`card-${i}`} color={i === 0 ? COLORS.text : COLORS.muted} wrap="truncate-end">
          {line}
        </Text>
      ))}
    </Box>
  )
}

/** The band's content now, or undefined when there is nothing to show (the engine's own band then). */
export async function renderBand($: EngineInterface, e: RenderInput<'AbovePrompt'>, resumeAfterMs: number) {
  const now = await $.clock.now()
  const width = e.props.bodyColumns
  // in the desktop app the pane beside the chat lists the same sessions
  const waiting = e.surface === 'desktop' ? '' : waitingLine(await read($, sessions), now, width)
  // a turn can start without a prompt (a background task, a wake-up): the card is for an idle session only
  // the pane's card tells more: this one stands in while the pane does not show it
  const card = e.props.isWorking || isDrawnLately(now) ? [] : cardLines(await read($, resumeAtom), now, width, resumeAfterMs)
  if (waiting === '' && card.length === 0) return undefined

  return bandTree($.ui.resolve(e), waiting, card)
}
