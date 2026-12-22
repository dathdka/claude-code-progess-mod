import type { EngineInterface } from 'claude-code'

import { waitForWhenIdle, waitForPermission } from './overview'
import type { ProgressRecord, RegistryEntry } from './share'
import { logOnce } from './watch'

export type Notice = { title: string; text: string }
const NO_NAME = 'Claude Code'
/** The terminal gets title and text inside one escape sequence: a control character would end it, a `;` splits its title. */
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g
const TITLE_BREAKS = /[\u0000-\u001f\u007f-\u009f;]/g

/**
 * What to add to one of Claude Code's own notifications, which name neither the session nor the reason: undefined for a kind
 * that is not about waiting (a plugin's own is one of those, so this never answers itself) and for an idle session that waits for nothing.
 */
export function noticeFor(kind: string, record: ProgressRecord, entry: Pick<RegistryEntry, 'name' | 'account'>): Notice | undefined {
  const text = kind === 'permission_prompt' ? waitForPermission(record) : kind === 'idle_prompt' ? waitForWhenIdle(record) : ''
  if (text === '') return undefined
  const title = [entry.account ?? '', entry.name].filter(t => t !== '').join(' ').replace(TITLE_BREAKS, ' ')

  return { title: entry.name === '' ? NO_NAME : title, text: text.replace(CONTROL_CHARS, ' ') }
}

/** Raises it through the user's own notification channel; a failure is logged once and never reaches the session. */
export async function raiseNotice($: EngineInterface, notice: Notice | undefined): Promise<void> {
  if (notice === undefined) return
  try {
    await $.ui.notify(notice.text, { title: notice.title })
  } catch (error) {
    await logOnce($, 'could not raise a notification', error)
  }
}
