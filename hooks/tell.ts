import type { EngineInterface } from 'claude-code'

import type { SessionRow } from '../types'
import { ID_PREFIX } from './overview'

const COMMAND = '/task-progress-tell'
/** The command with a target and nothing after it: what a press on a session left in the prompt box. */
const UNTOUCHED_FILL = new RegExp(`^${COMMAND} ("[^"]*"|\\S+)\\s*$`)

/** The command up to the message: the quoted name, or the short id when the name is shared or holds a quote. */
export function tellPrefix(row: SessionRow, rows: readonly SessionRow[]): string {
  const isShared = rows.filter(r => r.name.toLowerCase() === row.name.toLowerCase()).length > 1
  const target = isShared || row.name.includes('"') ? row.sessionId.slice(0, ID_PREFIX) : `"${row.name}"`

  return `${COMMAND} ${target} `
}

/** What a press put in the box last; '' before the first one. */
let lastFill = ''

/** Whether the prompt box holds nothing the user typed. */
export const isFreeBox = (draft: string): boolean => draft.trim() === '' || draft === lastFill || UNTOUCHED_FILL.test(draft)

/** Puts `text` in the prompt box without sending it; a draft the user typed is kept, and a toast says why nothing changed. */
export async function fillBox($: EngineInterface, text: string): Promise<void> {
  const draft = await $.prompt.read()
  if (!isFreeBox(draft.text)) {
    $.ui.toast('Khung prompt đang có chữ: gửi hoặc xóa trước, rồi bấm lại')

    return
  }
  const { isFilled } = await $.prompt.fill({ text })
  if (isFilled) lastFill = text
  else $.ui.toast('Không điền được vào khung prompt lúc này')
}

/** Puts the tell command for `row` in the prompt box. */
export async function fillTell($: EngineInterface, row: SessionRow, rows: readonly SessionRow[]): Promise<void> {
  await fillBox($, tellPrefix(row, rows))
}
