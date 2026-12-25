import { atom, read, update } from 'claude-code'
import type { EngineInterface, ImageSource, RenderSurface } from 'claude-code'

import type { Item, Knight, LineId } from '../types'
import { standAsIs } from './champions'
import { isFigure } from './champion'
import { editKnight } from './deeds'
import { cardsOf } from './desktop'
import { chooseLine, sendToHall } from './knight'
import { abilityPrompt, knightRows } from './knightview'
import type { KnightAct, KnightRow } from './knightview'
import { showsPictures } from './living'
import { segmentLines } from './blocks'
import { COLORS, GAP } from './style'
import { fillBox } from './tell'

const knightAtom = atom({ plugin: 'task-progress', key: 'knight' } as const, null as Knight | null)
const problemAtom = atom({ plugin: 'task-progress', key: 'knightProblem' } as const, '')
const lookedAtom = atom({ plugin: 'task-progress', key: 'lookedLine' } as const, '' as LineId | '')
const tasks = atom({ plugin: 'task-progress', key: 'tasks' } as const, [] as Item[])
const todos = atom({ plugin: 'task-progress', key: 'todos' } as const, [] as Item[])

/** A picture of the collection in cells: a card twice as wide as high looks square. */
const CARD = { columns: 12, rows: 6 }
const STAGES = 4

type Ui = ReturnType<EngineInterface['ui']['resolve']>

/** The rows of the knight's tab now. */
export async function knightRowsNow($: EngineInterface, width: number): Promise<KnightRow[]> {
  return knightRows(await read($, knightAtom), await read($, problemAtom), await read($, lookedAtom), width)
}

/** A change of the knight the user asked for with a press. */
async function changeByHand($: EngineInterface, change: (knight: Knight, now: number) => Knight, said: string): Promise<void> {
  let isChanged = false
  const next = await editKnight($, (knight, _seed, now) => {
    const made = change(knight, now)
    isChanged = made !== knight

    return made
  })
  if (next === undefined) {
    $.ui.toast('Không lưu được hiệp sĩ lúc này, thử lại sau')

    return
  }
  await standAsIs($)
  if (isChanged) $.ui.toast(said)
}

/** A knight that leaves for the hall does not come back: a second press within this time says it is meant. */
const CONFIRM_MS = 10_000
let hallAskedAt = 0

async function pressHall($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  const isMeant = now - hallAskedAt < CONFIRM_MS
  hallAskedAt = isMeant ? 0 : now
  if (isMeant) return changeByHand($, (k, at) => sendToHall(k, at), 'Hiệp sĩ đã vào sảnh danh vọng')
  $.ui.toast('Bấm lần nữa để đưa hiệp sĩ vào sảnh và bắt đầu lại từ cấp 1')
}

/** A press in the tab. An ability only fills the prompt box. */
export async function pressKnight($: EngineInterface, act: KnightAct): Promise<void> {
  if (act.kind === 'look') return update($, lookedAtom, last => (last === act.line ? '' : act.line)).then(() => undefined)
  if (act.kind === 'choose') return changeByHand($, k => chooseLine(k, act.line), 'Đã chọn dòng cho khế ước')
  if (act.kind === 'hall') return pressHall($)
  const knight = await read($, knightAtom)
  const text = knight === null ? undefined : abilityPrompt(knight, act.id, [...(await read($, todos)), ...(await read($, tasks))])
  if (text !== undefined) await fillBox($, text)
}

const keyOf = (act: KnightAct): string => `knight-${act.kind}-${act.kind === 'ability' ? act.id : act.kind === 'hall' ? 'now' : act.line}`

const cardFile = (root: string, figure: string): string => `${root}/assets/knights/${figure}.png`

/** How a card's picture is given here: a terminal opens its file, the desktop app gets its bytes; undefined where it cannot be shown. */
async function cardSources($: EngineInterface, rows: readonly KnightRow[], surface: RenderSurface): Promise<(file: string) => ImageSource | undefined> {
  if (surface === 'desktop') {
    const seen = rows.flatMap(r => ('gallery' in r ? r.gallery.filter(g => g.isSeen && isFigure(g.figure)).map(g => cardFile($.plugin.root, g.figure)) : []))
    const cards = await cardsOf($, seen)

    return file => {
      const png = cards.get(file)

      return png === undefined ? undefined : { png }
    }
  }
  const isShown = surface === 'terminal' && (await showsPictures($))

  return file => (isShown ? { file, format: 'png' } : undefined)
}

/** The pictures of one line, the stages not yet seen as empty frames. */
function gallery($: EngineInterface, ui: Ui, row: Extract<KnightRow, { gallery: unknown }>, width: number, sourceOf: (file: string) => ImageSource | undefined) {
  const { Box, Text } = ui
  const Image = 'Image' in ui ? ui.Image : undefined
  const columns = Math.min(CARD.columns, Math.floor((width - (STAGES - 1) * GAP) / STAGES))
  const rows = Math.round((columns * CARD.rows) / CARD.columns)
  const sources = row.gallery.map(({ figure, isSeen }) => (isSeen && isFigure(figure) ? sourceOf(cardFile($.plugin.root, figure)) : undefined))
  if (Image === undefined || rows < 2 || !row.gallery.every(({ figure, isSeen }, i) => !isSeen || !isFigure(figure) || sources[i] !== undefined)) return null

  return (
    <Box mono marginTop={1} gap={GAP} flexShrink={0}>
      {row.gallery.map(({ figure, isSeen, label }, i) => (
        <Box key={`slot-${figure}`} width={columns} flexDirection="column" alignItems="center" flexShrink={0}>
          <Box width={columns} height={rows} justifyContent="center" alignItems="center" {...(isSeen ? {} : { backgroundColor: COLORS.lens })}>
            {sources[i] !== undefined ? <Image key={`card-${figure}`} source={sources[i]} columns={columns} rows={rows} alt={label} /> : <Text color={COLORS.dim}>?</Text>}
          </Box>
          <Text color={isSeen ? COLORS.muted : COLORS.dim}>{label}</Text>
        </Box>
      ))}
    </Box>
  )
}

/** The knight's tab: it scrolls when the pane is short. */
export async function knightBody($: EngineInterface, ui: Ui, rows: readonly KnightRow[], width: number, surface: RenderSurface) {
  const { Box, Button } = ui
  const sourceOf = await cardSources($, rows, surface)

  return (
    <Box flexDirection="column" flexGrow={1} marginTop={1} overflowY="scroll">
      {rows.map(row => {
        if ('gallery' in row) return gallery($, ui, row, width, sourceOf)
        const { act } = row
        if (act === undefined) return segmentLines(ui, [row.cells])

        return (
          <Button key={keyOf(act)} plain label={row.cells[0]?.text.trim() ?? ''} onPress={() => pressKnight($, act)}>
            {segmentLines(ui, [row.cells])}
          </Button>
        )
      })}
    </Box>
  )
}
