import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { ReplyState } from '../types'
import { REPLY_ROWS } from './layout'
import type { ReplySize } from './layout'
import { COLORS, FIELD_BACKGROUND, truncate } from './style'

/** The answers a person gives most often, one press each. */
export const QUICK_REPLIES: readonly string[] = ['ok', 'duyệt', 'A', 'B', 'tiếp tục']
const PLACEHOLDER = 'Trả lời Claude'
const FIELD_PADDING = 2
const QUICK_GAP = 4
const QUICK_GAP_NARROW = 2
export const EMPTY_REPLY: ReplyState = { isTurnRunning: false, pending: '', draft: '', field: 0 }

const replyAtom = atom({ plugin: 'task-progress', key: 'reply' } as const, EMPTY_REPLY)

type Ui = ReturnType<EngineInterface['ui']['resolve']>

/** Changes the reply state; bookkeeping only, so it never throws into a turn, a press or a submit. */
async function note($: EngineInterface, change: (state: ReplyState) => ReplyState): Promise<void> {
  try {
    await update($, replyAtom, change)
  } catch {
    // the session must never wait on the pane
  }
}

/** A turn of the main conversation runs, or has ended. */
export async function noteTurn($: EngineInterface, isTurnRunning: boolean): Promise<void> {
  await note($, r => ({ ...r, isTurnRunning }))
}

/** A new session or a reload: nothing sent from the pane is still on its way. */
export async function resetReply($: EngineInterface): Promise<void> {
  isSending = false
  await note($, r => ({ ...r, isTurnRunning: false, pending: '' }))
}

/** A toast that can fail without consequence. */
async function say($: EngineInterface, text: string): Promise<void> {
  try {
    await $.ui.toast(text)
  } catch {
    // nothing to show it on
  }
}

/** One reply on its way at a time. Kept here and not in the state, so a handler can read it without waiting. */
let isSending = false

/** Waits for the sent reply to enter the session, then frees the field; a refused typed reply goes back into it. */
async function follow($: EngineInterface, sent: Promise<unknown>, text: string, isTyped: boolean): Promise<void> {
  await note($, r => (isTyped ? { ...r, pending: text, draft: '', field: r.field + 1 } : { ...r, pending: text }))
  try {
    await sent
    await note($, r => ({ ...r, pending: '' }))
  } catch (error) {
    await note($, r => (isTyped ? { ...r, pending: '', draft: text, field: r.field + 1 } : { ...r, pending: '' }))
    await say($, `Chưa gửi được: ${String(error)}`)
  } finally {
    isSending = false
  }
}

/**
 * Sends `text` to this session as the person's own turn, from their press or submit. The prompt is submitted before anything
 * is awaited: it counts as theirs only when it is made before their press or submit is over. The engine holds it until the session is idle.
 */
function send($: EngineInterface, text: string, consent: string, isTyped: boolean): void {
  if (isSending) {
    void say($, 'Câu trả lời trước còn đang chờ gửi.')
    return
  }
  isSending = true
  void follow($, $.prompt.submit({ text, asUser: true, consent }), text, isTyped)
}

/** A quick reply answers what the person sees now, so it is refused while a turn runs: held back, it would answer a question not yet asked. */
export async function sendQuick($: EngineInterface, text: string): Promise<void> {
  if ((await read($, replyAtom)).isTurnRunning) return say($, 'Claude đang chạy. Đợi xong lượt rồi bấm.')
  send($, text, `Pressed the quick reply "${text}" in the task-progress pane`, false)
}

/** The field's text, sent as typed; blank text does nothing. */
export function sendTyped($: EngineInterface, value: string): void {
  const text = value.trim()
  if (text !== '') send($, text, 'Typed this reply in the task-progress pane and pressed Enter', true)
}

/** The reply part at the pane's bottom: the field and the quick replies; nothing when `size` is `none`. */
export async function replyBlock($: EngineInterface, ui: Ui, size: ReplySize, width: number) {
  if (REPLY_ROWS[size] === 0) return null
  const { Box, Button, Input, Text } = ui
  const { isTurnRunning, pending, draft, field } = await read($, replyAtom)
  const isFull = size === 'full'
  const quickWidth = (gap: number) => QUICK_REPLIES.reduce((sum, q) => sum + q.length, 0) + gap * (QUICK_REPLIES.length - 1)
  const fieldWidth = Math.max(1, width - 2 * FIELD_PADDING)
  const placeholder = pending === '' ? PLACEHOLDER : `Chờ gửi: ${pending.replace(/\s+/g, ' ')}`

  return (
    <Box flexDirection="column" marginTop={1} flexShrink={0}>
      <Box width={width} paddingX={FIELD_PADDING} paddingY={isFull ? 1 : 0} backgroundColor={FIELD_BACKGROUND}>
        {/* a new key gives a new field: empty after a send, holding the draft after a refusal */}
        <Input key={`reply-${field}`} value={draft} placeholder={truncate(placeholder, fieldWidth)} submitLabel="gửi" onSubmit={(value: string) => sendTyped($, value)} />
      </Box>
      <Box marginTop={isFull ? 1 : 0} gap={quickWidth(QUICK_GAP) <= width ? QUICK_GAP : QUICK_GAP_NARROW}>
        {QUICK_REPLIES.map(q => (
          <Button key={`quick-${q}`} plain label={q} onPress={() => sendQuick($, q)}>
            <Text color={isTurnRunning || pending !== '' ? COLORS.dim : COLORS.text}>{q}</Text>
          </Button>
        ))}
      </Box>
    </Box>
  )
}
