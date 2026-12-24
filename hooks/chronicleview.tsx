import type { EngineInterface } from 'claude-code'

import { captionText, exportChronicle, pressChronicle } from './chronicle'
import type { replayNow } from './chronicle'
import { SIDE_PADDING } from './constants'
import { MIN_LIST_ROWS } from './layout'
import type { RowShares } from './layout'
import { COLORS, GAP } from './style'

/** The rows the buttons take: the blank one above and their own. */
export const CHRONICLE_ROWS = 2
const RANGES = [
  ['day', 'Hôm nay'],
  ['month', 'Tháng này'],
] as const

type Ui = ReturnType<EngineInterface['ui']['resolve']>
type Replay = Awaited<ReturnType<typeof replayNow>>

const PARTS = ['waiting', 'busy', 'finished', 'watches', 'repos'] as const

/** Whether the buttons fit in `room` rows. Idle, they take only spare rows: no other part may lose one. A replay keeps them whatever the others lose, so that it can be stopped. */
export function hasButtonRoom(replay: Replay, shareOf: (room: number) => RowShares, room: number): boolean {
  // one row of the list stays
  if (replay.state !== 'idle') return room - CHRONICLE_ROWS >= 1
  if (room - CHRONICLE_ROWS < MIN_LIST_ROWS) return false
  const [without, kept] = [shareOf(room), shareOf(room - CHRONICLE_ROWS)]

  return PARTS.every(part => kept[part] === without[part])
}

/** The buttons that replay a day or a month in the painting and write it as a GIF; the range that runs is marked, and a press on it stops it. */
export function chronicleButtons($: EngineInterface, ui: Ui, replay: Replay) {
  const { Box, Button, Text } = ui
  const button = (key: string, label: string, isOn: boolean, onPress: () => unknown) => (
    <Button key={`chronicle-${key}`} plain label={label} onPress={onPress}>
      <Text color={isOn ? COLORS.lamp : COLORS.dim}>{label}</Text>
    </Button>
  )

  return (
    <Box marginTop={1} gap={GAP} flexShrink={0}>
      {RANGES.map(([range, label]) => {
        const isOn = replay.state !== 'idle' && replay.range === range

        return button(range, isOn ? `■ ${label}` : label, isOn, () => pressChronicle($, range))
      })}
      {button('gif', 'Xuất GIF', false, () => exportChronicle($))}
    </Box>
  )
}

/** The date and the sums of the replay, in the blank row under the painting; null when nothing replays. */
export function chronicleCaption(ui: Ui, replay: Replay, sceneRows: number, inner: number) {
  if (replay.state === 'idle' || sceneRows === 0) return null
  const { Box, Text } = ui
  const text = replay.step === undefined ? 'Đang đọc nhật ký phiên…' : captionText(replay.step, inner)

  return (
    <Box position="absolute" top={sceneRows} left={SIDE_PADDING} width={inner} justifyContent="center">
      <Text color={replay.step === undefined ? COLORS.muted : COLORS.text}>{text}</Text>
    </Box>
  )
}
