import { atom, read } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { NightRun } from '../types'
import { segmentLines } from './blocks'
import { nightRoom } from './layout'
import { ownQueue, pressNight } from './night'
import type { NightButton } from './nightlines'
import { isPadded, nightLines } from './nightlines'
import { NO_RUN } from './nightqueue'
import { COLORS, GAP } from './style'

const runAtom = atom({ plugin: 'task-progress', key: 'nightRun' } as const, NO_RUN as NightRun)

type Ui = ReturnType<EngineInterface['ui']['resolve']>

function buttonRow($: EngineInterface, ui: Ui, buttons: readonly NightButton[], inner: number) {
  const { Box, Button, Text } = ui
  const pad = isPadded(buttons, inner) ? ' ' : ''

  return (
    <Box gap={GAP} flexShrink={0}>
      {buttons.map(({ act, label }) => (
        <Button key={`night-${act}`} plain label={label} onPress={() => pressNight($, act)}>
          <Text color={COLORS.text} backgroundColor={COLORS.track}>{`${pad}${label}${pad}`}</Text>
        </Button>
      ))}
    </Box>
  )
}

/** The night shift's rows out of `room`, and how many of the pane's rows they take with the blank row above them; 0 when there is nothing to show. */
export async function nightBlock($: EngineInterface, ui: Ui, now: number, inner: number, room: number) {
  const run = await read($, runAtom)
  const lines = nightLines(await ownQueue($), run, now, inner, nightRoom(room))
  if (lines.length === 0) return { node: null, rows: 0 }
  const { Box } = ui
  const node = (
    <Box flexDirection="column" marginTop={1} flexShrink={0}>
      {lines.map(l => (l.buttons === undefined ? segmentLines(ui, [l.cells]) : buttonRow($, ui, l.buttons, inner)))}
    </Box>
  )

  return { node, rows: lines.length + 1 }
}
