import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { AccountQuota, Activity, GaugeState, Item, Repo, Resume, SessionRow, TaskStatus } from '../types'
import { isOk, parseProgressInput, summarize, withContext, withReminder } from './helpers'
import { EMPTY_ACTIVITY, begin, end, touchedDirectory } from './activity'
import { BAND_TICK_MS, DEFAULT_RESUME_MINUTES, DEFAULT_SOUND_SECONDS, GAUGE_STALE_MS, GIT_POLL_MS, LIST_TOOLS, MAX_RESUME_MINUTES, MAX_SOUND_SECONDS, MIN_RESUME_MINUTES, MIN_SOUND_SECONDS, PANE, PLAN_MS, POLL_MS, PROGRESS_TOOL, PROGRESS_TOOL_SPEC, TELL_USAGE, USAGE_MS, USAGE_PROMPT } from './constants'
import { contextAlarm, freshLimitAlerts, limitName, readingsFromUsage, resetText } from './gauges'
import { newlyWaiting, parseTell, resolveTarget } from './overview'
import { announcePhases, notePlan, refreshPlan, resetPlanWatch, setPlan } from './planwatch'
import { isAllDone } from './progress'
import { noticeFor, raiseNotice } from './notify'
import { applyReading, cacheRoot, touchRepo } from './repos'
import type { RootCache } from './repos'
import { beginProd, configureProd, endProd, markProdRun, prodVerdict, startProd } from './prodgate'
import { playDone, soundPath } from './sound'
import { isRecordStale, pollSessions, publishProgress, publishQuota, readOwnEntry, readQuotas, removeRecord, resetSyncState } from './sync'
import { findRoot, logOnce, readStatus, readUsage, resetWatchState } from './watch'
import { afterCall, clashBefore, closeTerritory, ownFiles, resetTerritory, takeUnpublished } from './territory'
import type { Clash } from './territory'
import { clearTestimony, configureWitness, noteCall, notePrompt, noteReport, openWitness, resetWitness, testify } from './testify'
import { DEFAULT_ACCOUNTS, parseAccounts } from './accounts'
import { autoProblem, configureAuto, detectWatches, noteForPrompt, pollWatches, resetAuto, whyAsk } from './auto'
import type { Account } from './accounts'
import { closeDeeds, flushDeeds, noteAgentEnd, noteCall as noteDeedCall, notePrompt as noteDeedPrompt, resetDeeds, tickDeeds } from './deeds'
import { RULER_KEY, isInAppOnly, measured } from './desktop'
import { PERSON_ORIGINS } from './autonomy'
import { beginAway, configureAway, noteAnswer, noteWork, prepareReturn } from './away'
import { renderBand } from './band'
import { COUNCIL_COMMAND, councilAnswer, resetCouncil, runCouncilCommand, setUpCouncil, takeReport } from './council'
import { renderPane } from './pane'
import { configureChronicle, openChronicle, runChronicle } from './chronicle'
import { BOARD_MS, configureFlow, hasFlow, titleForPrompt } from './flowstate'
import { PULSE_MS, TOUCH_KEY, configureLiving, loadScene, pulse, readBoard, touched } from './living'
import { FOLLOW_MS } from './follow'
import { noteList, noteSpent, noteTest } from './moments'
import { NIGHT_COMMAND, NIGHT_TICK_MS, configureNight, isNightTurn, noteBackground, noteNightAsk, noteNightEnd, noteNightLoad, noteNightPrompt, noteNightStop, noteNightTurn, resetNight, runNight, tickNight } from './night'
import { cardLines, endsWithQuestion, firstLine, firstSentence } from './resume'
import { EMPTY_RESUME, nextStep, progressRecord } from './share'

const activity = atom({ plugin: 'task-progress', key: 'activity' } as const, EMPTY_ACTIVITY as Activity)
const finishedAt = atom({ plugin: 'task-progress', key: 'finishedAt' } as const, 0)
const gauges = atom({ plugin: 'task-progress', key: 'gauges' } as const, null as GaugeState | null)
const idleCalls = atom({ plugin: 'task-progress', key: 'idleCalls' } as const, 0)
const quotas = atom({ plugin: 'task-progress', key: 'quotas' } as const, [] as AccountQuota[])
const repos = atom({ plugin: 'task-progress', key: 'repos' } as const, [] as Repo[])
const sessions = atom({ plugin: 'task-progress', key: 'sessions' } as const, [] as SessionRow[])
const startedAt = atom({ plugin: 'task-progress', key: 'startedAt' } as const, 0)
const tasks = atom({ plugin: 'task-progress', key: 'tasks' } as const, [] as Item[])
const todos = atom({ plugin: 'task-progress', key: 'todos' } as const, [] as Item[])
const resumeAtom = atom({ plugin: 'task-progress', key: 'resume' } as const, EMPTY_RESUME as Resume)

let isSoundOn = true
let isWaitSoundOn = false
let isWaitNotifyOn = true
/** State of each other session at the last poll (busy, waiting, other); undefined until the first one, which raises no alert. */
let previousState: Map<string, string> | undefined
let customSound = ''
let soundMs = DEFAULT_SOUND_SECONDS * 1000
let hasChimed = false
let isContextWarningOn = true
/** Whether the next crossing of 80% raises the context toast. */
let isContextArmed = true
let announcedLimits: ReadonlyMap<string, number> = new Map()
let isReadingUsage = false
let callSeq = 0
/** Tells this load's call ids from those of an earlier load (a reload keeps the activity atom). */
let runId = ''
let roots: RootCache = new Map()
let isPollingRepos = false
let isPolling = false
/** The account directories whose sessions the pane shows, parsed from `accounts` at session start. */
let accounts: readonly Account[] = []
let accountsConfig = DEFAULT_ACCOUNTS
const MINUTE_MS = 60_000
/** How long this session stays idle before its resume card shows. */
let resumeAfterMs = DEFAULT_RESUME_MINUTES * MINUTE_MS
/** Whether the band drew the card at the last check: the tick redraws only when that flips. */
let isCardShown = false

/** One read of the other sessions; a failed read keeps the rows already shown, a poll still running is not doubled. */
async function refreshSessions($: EngineInterface): Promise<void> {
  if (isPolling) return
  isPolling = true
  try {
    if ((await isRecordStale($, accounts)) || takeUnpublished()) await publishNow($)
    const known = await readQuotas($, accounts, await read($, quotas))
    await update($, quotas, () => known)
    const rows = await pollSessions($, accounts)
    if (rows === undefined) return
    const fresh = newlyWaiting(previousState, rows)
    previousState = new Map(rows.map(r => [r.sessionId, r.state]))
    await update($, sessions, () => rows)
    if (fresh.length === 0) return
    try {
      $.ui.toast(`◆ ${fresh.map(r => r.name).join(', ')} waiting for you`)
    } catch {
      // a toast is a side effect: it must never throw into the session
    }
    if (isWaitSoundOn) void playDone($, soundPath($.plugin.root, customSound), soundMs)
  } finally {
    isPolling = false
  }
}

/** One read of the session usage: updates the gauges, keeps the last ones for 30 s when it fails, and raises the toasts. */
async function refreshGauges($: EngineInterface): Promise<void> {
  if (isReadingUsage) return
  isReadingUsage = true
  try {
    const now = await $.clock.now()
    const usage = await readUsage($)
    if (usage === undefined) {
      await update($, gauges, prev => (prev !== null && now - prev.at > GAUGE_STALE_MS ? null : prev))

      return
    }
    const { readings, usd } = usage
    await update($, gauges, () => ({ readings, at: now }))
    await noteSpent($, usd, readings, now)
    if (!isContextWarningOn) return
    const alarm = contextAlarm(isContextArmed, readings.context)
    isContextArmed = alarm.isArmed
    const alerts = freshLimitAlerts(announcedLimits, readings.limits)
    announcedLimits = alerts.announced
    const messages = [
      ...(alarm.shouldFire ? [`ctx ${readings.context}% · consider /compact`] : []),
      ...alerts.fresh.map(limit => {
        const left = resetText(limit.resetsAt, now)

        return `${limitName(limit.kind)} limit ${limit.percent}%${left === undefined ? '' : ` · resets in ${left}`}`
      }),
    ]
    for (const message of messages) {
      try {
        $.ui.toast(message)
      } catch {
        // a toast is a side effect: it must never throw into the session
      }
    }
  } finally {
    isReadingUsage = false
  }
}

/** A main-session result at every 10th call without a list update while a task is in progress carries a reminder for the model. */
async function remind<T extends { context?: readonly string[] }>($: EngineInterface, ran: T, counted: number): Promise<T> {
  try {
    return withReminder(ran, counted, [...(await read($, todos)), ...(await read($, tasks))])
  } catch {
    return ran // a reminder must never reach the tool call
  }
}

/** A main-session call that is not a list update: one more call without a progress update; the count this call made (0 on a failure), so two calls at once never both see the reminder threshold. */
async function countCall($: EngineInterface): Promise<number> {
  let counted = 0
  try {
    await update($, idleCalls, n => (counted = n + 1))
  } catch {
    // bookkeeping must never reach the tool call
  }

  return counted
}

/** A call starts: remember it so the pane can count the subagents at work. */
async function beginCall($: EngineInterface, e: { tool: string; agentId?: string }, id: string): Promise<void> {
  try {
    const now = await $.clock.now()
    await update($, activity, a => begin(a, { id, agentId: e.agentId }, now))
  } catch {
    // bookkeeping must never reach the tool call
  }
}

/** A call ended, with or without success. */
async function endCall($: EngineInterface, e: { tool: string; agentId?: string }, id: string, isSuccess: boolean): Promise<void> {
  try {
    const now = await $.clock.now()
    await update($, activity, a => end(a, id, now))
    if (!isSuccess) return
    // a subagent's reads must not switch the plan the main pane follows
    if (e.agentId === undefined) void notePlan($, e.tool, e as unknown as Record<string, unknown>)
    const dir = touchedDirectory(e.tool, e as unknown as Record<string, unknown>)
    // not awaited: git must never delay the tool's result (trackTouch swallows its own errors)
    if (dir !== undefined) void trackTouch($, dir)
  } catch {
    // bookkeeping must never reach the tool call
  }
}

/** One repository's status is read and stored. */
async function refreshRepo($: EngineInterface, root: string): Promise<void> {
  const reading = await readStatus($, root)
  await update($, repos, list => applyReading(list, root, reading))
}

/** The session edited a file in `dir`: its repository is tracked, and read at once when it is new. */
async function trackTouch($: EngineInterface, dir: string): Promise<void> {
  try {
    let root = roots.get(dir)
    if (root === undefined) {
      root = await findRoot($, dir)
      if (root === undefined) return
      roots = cacheRoot(roots, dir, root)
    }
    const now = await $.clock.now()
    const isNew = !(await read($, repos)).some(r => r.root === root)
    await update($, repos, list => touchRepo(list, root, now))
    if (isNew) await refreshRepo($, root)
  } catch {
    // tracking is a side effect: it must never reach the tool call
  }
}

/** Every tracked repository is read again, one after another; a poll still running is not doubled. */
async function pollRepos($: EngineInterface): Promise<void> {
  if (isPollingRepos) return
  isPollingRepos = true
  try {
    for (const repo of await read($, repos)) await refreshRepo($, repo.root)
  } catch {
    // a poll is a side effect: it must never reach the session
  } finally {
    isPollingRepos = false
  }
}

async function refreshStatus($: EngineInterface) {
  const list = [...(await read($, todos)), ...(await read($, tasks))]
  const { done, total, percent } = summarize(list)
  const isDone = isAllDone(list)
  if (!isDone) hasChimed = false
  if (isDone && !hasChimed) {
    hasChimed = true
    if (isSoundOn) void playDone($, soundPath($.plugin.root, customSound), soundMs)
  }
  await update($, idleCalls, () => 0)
  const now = await $.clock.now()
  if (total === 0) {
    await update($, startedAt, () => 0)
    await update($, finishedAt, () => 0)
  } else {
    await update($, startedAt, prev => prev || now)
    await update($, finishedAt, prev => (done === total ? prev || now : 0))
  }
  // in the desktop app the pane's header has the same count
  $.ui.status(total === 0 || (await isInAppOnly($)) ? undefined : `tasks ${done}/${total} · ${percent}%`)
  await publishNow($)
  await announcePhases($)
  await noteList($)
  void pulse($)
}

/** Publishes the list and the resume fields together: the one way this session's record is written. */
async function publishNow($: EngineInterface): Promise<void> {
  await publishProgress($, accounts, [...(await read($, todos)), ...(await read($, tasks))], await read($, resumeAtom), await ownFiles($))
}

/** The result of a call with what the other sessions' edits say about its file; an edit of this session goes into its record. */
async function withLand<T extends { context?: readonly string[] }>($: EngineInterface, call: { tool: string; agentId?: string }, ran: T, clashes: readonly Clash[]): Promise<T> {
  try {
    const { notes, isDue } = await afterCall($, call, clashes)
    if (isDue) await publishNow($)

    return notes.reduce((result, note) => withContext(result, note), ran)
  } catch {
    return ran // the record and the warning must never reach the tool call
  }
}

/** Changes the resume state and republishes; a failure is logged once and never reaches the turn. */
async function setResume($: EngineInterface, change: (r: Resume) => Resume): Promise<void> {
  try {
    await update($, resumeAtom, change)
    await publishNow($)
  } catch (error) {
    await logOnce($, 'could not update the resume card', error)
  }
}

/** The card depends on the clock: redraw the band only when its visibility flips. */
async function refreshBand($: EngineInterface): Promise<void> {
  try {
    await prepareReturn($, resumeAfterMs)
    const isShown = cardLines(await read($, resumeAtom), await $.clock.now(), Number.MAX_SAFE_INTEGER, resumeAfterMs).length > 0
    if (isShown === isCardShown) return
    isCardShown = isShown
    await $.ui.invalidate('ui.render')
  } catch (error) {
    await logOnce($, 'could not refresh the band', error)
  }
}

const notAsking = (r: Resume): Resume => ({ ...r, isAsking: false, askingTool: '', askingSince: 0 })

/** The permission dialog of `tool` is closed once a call of that tool ends; a parallel call of another tool leaves it open. */
async function clearAsk($: EngineInterface, tool: string): Promise<void> {
  const r = await read($, resumeAtom)
  if (r.isAsking && r.askingTool === tool) await setResume($, notAsking)
}

/** A list update that worked, in the normal transcript view. */
const isQuietUpdate = (row: { tool: string; isErrored: boolean; isExpanded?: boolean }): boolean => row.tool === PROGRESS_TOOL && !row.isErrored && row.isExpanded !== true

const UNREAD_LEVEL = { decision: 'ask' as const, reason: 'task-progress: không đọc được mức tự động' }

/** What stands against a shell command: a change on production, or what the automation level does not cover; undefined for nothing. */
async function shellVerdict($: EngineInterface, input: unknown): Promise<{ decision: 'ask' | 'deny'; reason: string } | undefined> {
  // nobody is there to answer a turn of the night shift: it is refused, not asked
  const gated = await prodVerdict($, input, await isNightTurn($))
  if (gated !== undefined) return gated
  const reason = await whyAsk($, input)

  return reason === undefined ? undefined : { decision: 'ask', reason: `task-progress: ${reason}` }
}

export const register: Register = (on, options) => {
  isSoundOn = options.isSoundOn !== false
  accountsConfig = typeof options.accounts === 'string' ? options.accounts : DEFAULT_ACCOUNTS
  const minutes = typeof options.resumeAfterMinutes === 'number' && Number.isFinite(options.resumeAfterMinutes) ? options.resumeAfterMinutes : DEFAULT_RESUME_MINUTES
  resumeAfterMs = Math.min(MAX_RESUME_MINUTES, Math.max(MIN_RESUME_MINUTES, minutes)) * MINUTE_MS
  isCardShown = false
  isWaitSoundOn = options.isWaitSoundOn === true
  isWaitNotifyOn = options.isWaitNotifyOn !== false
  isContextWarningOn = options.isContextWarningOn !== false
  previousState = undefined
  isPolling = false
  isContextArmed = true
  announcedLimits = new Map()
  isReadingUsage = false
  callSeq = 0
  runId = Math.random().toString(36).slice(2, 8)
  roots = new Map()
  isPollingRepos = false
  resetPlanWatch()
  resetCouncil()
  resetTerritory()
  resetDeeds()
  configureAuto(options)
  configureProd(options)
  configureWitness(options)
  configureFlow(options)
  configureAway(options)
  configureLiving(options)
  configureChronicle(options)
  configureNight(options)
  resetWatchState()
  resetSyncState()
  customSound = typeof options.soundFile === 'string' ? options.soundFile : ''
  const seconds = typeof options.maxSeconds === 'number' ? options.maxSeconds : DEFAULT_SOUND_SECONDS
  soundMs = Math.min(MAX_SOUND_SECONDS, Math.max(MIN_SOUND_SECONDS, seconds)) * 1000

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'task-progress',
      description: 'Show the task progress pane (todo/task list, percent done)',
    })
    void $.ui.open({ id: PANE, title: 'Task progress' })
    await $.tool.register(PROGRESS_TOOL_SPEC)
    await $.command.register({
      name: 'task-progress-tell',
      description: 'Send a message to another session: /task-progress-tell <session name> <message>',
    })
    await $.command.register({
      name: 'task-progress-plan',
      description: 'Follow a Markdown plan file in the pane: /task-progress-plan <absolute path> | off',
    })
    await $.command.register({
      name: NIGHT_COMMAND,
      description: 'A queue of work for while you are away: /task-progress-night add <work> | list | drop <n> | clear | start | late | stop',
    })
    await $.command.register({
      name: 'task-progress-chronicle',
      description: 'Replay the work in the painting: /task-progress-chronicle [day|month|gif]',
    })
    await update($, activity, () => EMPTY_ACTIVITY)
    const parsed = parseAccounts(accountsConfig, (await $.env.get('HOME')) ?? '')
    accounts = parsed.accounts
    await publishNow($)
    if (parsed.skipped.length > 0) await logOnce($, 'accounts entries skipped', new Error(parsed.skipped.join(', ')))
    if (autoProblem() !== '') await logOnce($, 'automation options', new Error(autoProblem()))
    await startProd($)
    await openWitness($)
    await openChronicle($)
    await setUpCouncil($)
    await refreshSessions($)
    await refreshGauges($)
    if (hasFlow()) {
      // not awaited: a read of every source takes many seconds
      void readBoard($)
      $.clock.every(BOARD_MS, () => {
        void readBoard($)
      })
    }
    await noteList($)
    // not awaited: another session may hold the file
    void tickDeeds($)
    void loadScene($)
    $.clock.every(PULSE_MS, () => {
      void pulse($)
    })
    $.clock.every(FOLLOW_MS, () => {
      void pollWatches($)
    })
    $.clock.every(POLL_MS, () => {
      void refreshSessions($)
    })
    $.clock.every(BAND_TICK_MS, () => {
      void refreshBand($)
      void tickDeeds($)
    })
    $.clock.every(USAGE_MS, () => {
      void refreshGauges($)
    })
    $.clock.every(GIT_POLL_MS, () => {
      void pollRepos($)
    })
    $.clock.every(PLAN_MS, () => {
      void refreshPlan($)
    })
    $.clock.every(NIGHT_TICK_MS, () => {
      void tickNight($)
    })

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    // the shift first: nothing after it may keep it running
    await resetNight($, e.reason)
    await resetAuto($)
    await resetWitness($, e.reason)
    await closeTerritory($)
    await removeRecord($, e.sessionId)
    // last: another session may hold the knight's file
    await closeDeeds($)

    return next(e)
  }).catch((_$, e, next) => next(e))

  on('command.run', { command: 'task-progress' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Task progress' })

    return { text: 'Task progress pane opened.' }
  })

  on('command.run', { command: 'task-progress-chronicle' }, async ($, e) => {
    await $.ui.open({ id: PANE, title: 'Task progress' })

    return { text: await runChronicle($, e.args) }
  }).catch((_$, e, next) => next(e))

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)

    return { sections: [...composed.sections, { id: 'task-progress:usage', text: USAGE_PROMPT, scope: 'session' as const }] }
  }).catch((_$, e, next) => next(e))

  // Counts and records what runs (the stale-list counter and the activity share this one hook: two unmatched hooks are refused). It returns what the tool returns (with a stale-list reminder for the model at every 10th main-session call) and has no `.catch`: a catch handler would
  // call `next` again and run a tool twice when the tool itself throws.
  on('tool.call', async ($, e, next) => {
    if (LIST_TOOLS.includes(e.tool)) {
      const listed = await next(e)
      if (e.agentId === undefined) noteCall(e.tool, e, listed)

      return listed
    }
    const counted = e.agentId === undefined ? await countCall($) : 0
    callSeq += 1
    const id = `${runId}-${callSeq}`
    await beginCall($, e, id)
    await beginProd($, e, id)
    const clashes = await clashBefore($, e.tool, e as unknown as Record<string, unknown>)
    try {
      const ran = await next(e)
      await endCall($, e, id, isOk(ran))
      await endProd($, id, ran)
      await clearAsk($, e.tool)
      await noteDeedCall($, e, ran)
      if (e.tool === 'Bash') await noteTest($, e, ran)
      if (e.agentId === undefined) noteCall(e.tool, e, ran)

      if (!isOk(ran)) return ran
      if (e.tool === 'Bash') await noteBackground($, ran.result)
      const note = e.tool === 'Bash' ? await detectWatches($, e, ran.result) : undefined
      const noted = await withLand($, e, note === undefined ? ran : withContext(ran, note), clashes)

      return e.agentId === undefined ? await remind($, noted, counted) : noted
    } catch (error) {
      await endCall($, e, id, false)
      await endProd($, id, undefined)
      await clearAsk($, e.tool)
      throw error
    }
  })

  // The ask is settled once the call is about to run: an approved tool that runs for minutes no longer reads as waiting.
  on('tool.run', async ($, e, next) => {
    try {
      await clearAsk($, e.tool)
      await markProdRun($, e.tool_use_id)
    } catch {
      // the run must never wait on the band
    }

    return next(e)
  })

  // Only tightens: the engine's verdict first, then a question to the user where the level does not cover the command. A guard that fails asks too.
  on('tool.check', { tool: 'Bash' }, async ($, e, next) => {
    const verdict = await next(e)

    return verdict.decision === 'deny' ? verdict : ((await shellVerdict($, e.input)) ?? verdict)
  }).catch(() => UNREAD_LEVEL)
  // a watch runs a shell command as well
  on('tool.check', { tool: 'Monitor' }, async ($, e, next) => {
    const verdict = await next(e)

    return verdict.decision === 'deny' ? verdict : ((await shellVerdict($, e.input)) ?? verdict)
  }).catch(() => UNREAD_LEVEL)

  on('prompt.submit', async ($, e, next) => {
    // a host that names no origin is not the user's hand
    const origin = e.origin as typeof e.origin | undefined
    // first, so that a shift stops the moment the user writes
    const night = await noteNightPrompt($, e)
    if (night.refusal !== undefined) return { drop: night.refusal }
    const note = await noteForPrompt($, night.origin)
    const noted = note === undefined ? e : { ...e, context: [...(e.context ?? []), note] }
    if (e.command === undefined) {
      notePrompt(e.text, origin?.kind ?? '')
      noteDeedPrompt($, PERSON_ORIGINS.includes(origin?.kind ?? ''))
    }
    // a prompt of this mod is not what the user last asked for
    if (e.command === undefined && !(origin?.kind === 'plugin' && origin.name === $.plugin.name)) {
      await setResume($, r => ({ ...notAsking(r), lastPrompt: firstLine(e.text), reply: '', asks: false, lastTurnAt: 0 }))
      await beginAway($)
    }

    return next(noted)
  }).catch((_$, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      await noteNightTurn($, e)
      await noteWork($)
      await clearTestimony($)
    }

    return next(e)
  }).catch((_$, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      await noteNightEnd($, e)
      const now = await $.clock.now()
      await setResume($, r => ({ ...notAsking(r), reply: firstSentence(e.answer), asks: endsWithQuestion(e.answer), lastTurnAt: now }))
      await noteAnswer($, e.answer, now)
      // not awaited: the turn must not wait for the models
      if (e.reason === 'answer') void testify($, e.answer)
    } else if (!(await councilAnswer($, e))) {
      // a member's vote never reaches the main thread: it is no evidence there, and no work of the user's
      noteReport(e.answer)
      noteAgentEnd($, e)
    }
    // not awaited: other sessions may hold the file
    void flushDeeds($)

    return next(e)
  }).catch((_$, e, next) => next(e))

  // The council's members are hidden from the model, and what they report stays out of the conversation.
  on('agent.offer', { agent: 'task-progress:council-breaker' }, () => ({ isOffered: false }))
  on('agent.offer', { agent: 'task-progress:council-minimalist' }, () => ({ isOffered: false }))
  on('agent.offer', { agent: 'task-progress:council-operator' }, () => ({ isOffered: false }))

  on('agent.report', async ($, e, next) => (await takeReport($, e)) ?? next(e)).catch((_$, e, next) => next(e))

  on('command.run', { command: COUNCIL_COMMAND }, async ($, e) => ({ text: await runCouncilCommand($, e.args, (e.origin as typeof e.origin | undefined)?.kind ?? '') })).catch((_$, e, next) => next(e))

  // At a terminal `session.stop` comes only while a turn runs: between two items the key itself tells. Not awaited: a key must not wait.
  on('ui.key', { component: 'Prompt', key: 'escape' }, ($, e, next) => {
    void noteNightStop($)

    return next(e)
  })

  // Another conversation is bound, or this one is rewound, which would put items that were sent back in the queue as waiting.
  on('session.load', async ($, e, next) => {
    await noteNightLoad($)

    return next(e)
  }).catch((_$, e, next) => next(e))

  on('session.stop', async ($, e, next) => {
    await noteNightStop($)
    const now = await $.clock.now()
    await setResume($, r => ({ ...notAsking(r), lastTurnAt: r.lastPrompt === '' ? r.lastTurnAt : now }))

    return next(e)
  }).catch((_$, e, next) => next(e))

  // Raised after each main-thread turn and when a window moves: the figures are the last response's, so their time is now. A poll of an idle session could not tell how old its own are.
  on('session.measure', async ($, e, next) => {
    await publishQuota($, accounts, readingsFromUsage(e).limits)

    return next(e)
  }).catch((_$, e, next) => next(e))

  // Claude Code raises these when the user has been away from the keyboard for a while: this adds which session it is and what it waits for.
  on('classic.Notification', async ($, e, next) => {
    // the desktop app raises its own notification when a session waits
    if (isWaitNotifyOn && !(await isInAppOnly($))) {
      const items = [...(await read($, todos)), ...(await read($, tasks))]
      const record = progressRecord(await $.session.id(), items, await $.clock.now(), await read($, resumeAtom))
      await raiseNotice($, noticeFor(e.notification_type, record, await readOwnEntry($, accounts)))
    }

    return next(e)
  }).catch((_$, e, next) => next(e))

  // The session takes the name of the task whose branch it edits: Claude Code reads a title from this hook alone, one prompt after the edit.
  on('classic.UserPromptSubmit', async ($, e, next) => {
    const said = await next(e)
    const sessionTitle = said?.sessionTitle === undefined ? await titleForPrompt($, accounts) : undefined

    return sessionTitle === undefined ? said : { ...said, sessionTitle }
  }).catch((_$, e, next) => next(e))

  on('classic.PermissionRequest', async ($, e, next) => {
    const now = await $.clock.now()
    await setResume($, r => ({ ...r, isAsking: true, askingTool: e.tool_name, askingSince: now }))
    await noteNightAsk($)

    return next(e)
  }).catch((_$, e, next) => next(e))

  on('command.run', { command: 'task-progress-tell' }, async ($, e) => {
    const tell = parseTell(e.args)
    if (tell === undefined) return { text: TELL_USAGE }
    const target = resolveTarget(await read($, sessions), tell.query)
    if ('error' in target) return { text: target.error }
    try {
      const sent = await $.session.send({ to: { sessionId: target.row.sessionId }, text: tell.text })

      return { text: sent.isDelivered ? `Sent to ${target.row.name}.` : `Not delivered to ${target.row.name}: ${sent.reason}` }
    } catch (error) {
      return { text: `Not delivered to ${target.row.name}: ${String(error)}` }
    }
  }).catch((_$, e, next) => next(e))

  on('command.run', { command: 'task-progress-plan' }, async ($, e) => ({ text: await setPlan($, e.args) })).catch((_$, e, next) => next(e))

  on('command.run', { command: NIGHT_COMMAND }, async ($, e) => ({ text: await runNight($, e.args, e.origin) })).catch(() => ({ text: `Lệnh ca đêm bị lỗi. Gõ /${NIGHT_COMMAND} stop để chắc chắn không có gì chạy.` }))

  on('tool.call', { tool: PROGRESS_TOOL }, async ($, e) => {
    if (e.agentId !== undefined) return { result: 'Noted. The pane shows the main session list only.' }
    const items = parseProgressInput(e.tasks)
    if (items === undefined) {
      return { deny: 'tasks must be an array of { subject, status: pending | in_progress | completed }' }
    }
    await update($, todos, () => items)
    const said = (e as { next?: unknown }).next
    await update($, resumeAtom, (r): Resume => ({ ...r, next: typeof said === 'string' ? nextStep(firstLine(said)) : '' }))
    await refreshStatus($)
    const { done, total } = summarize(items)

    return { result: `Progress updated: ${done}/${total} done` }
  }).catch((_$, e, next) => next(e))

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const ran = await next(e)
    if (isOk(ran)) {
      const items: Item[] = e.todos.map((t, i) => ({
        id: String(i),
        label: t.content,
        status: t.status,
      }))
      await update($, todos, () => items)
      await refreshStatus($)
    }

    return ran
  }).catch((_$, e, next) => next(e))

  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const ran = await next(e)
    if (isOk(ran) && ran.result) {
      const id = (ran.result as { task: { id: string } }).task.id
      await update($, tasks, list => [
        ...list.filter(i => i.id !== id),
        { id, label: e.subject, status: 'pending' as const },
      ])
      await refreshStatus($)
    }

    return ran
  }).catch((_$, e, next) => next(e))

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const ran = await next(e)
    if (isOk(ran)) {
      const newStatus: TaskStatus | undefined = e.status === 'deleted' ? undefined : e.status
      await update($, tasks, list =>
        e.status === 'deleted'
          ? list.filter(i => i.id !== e.taskId)
          : list.map(i =>
              i.id === e.taskId
                ? { ...i, label: e.subject ?? i.label, status: newStatus ?? i.status }
                : i,
            ),
      )
      await refreshStatus($)
    }

    return ran
  }).catch((_$, e, next) => next(e))

  on('tool.call', { tool: 'TaskList' }, async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const ran = await next(e)
    if (isOk(ran) && ran.result) {
      const list = (ran.result as { tasks: Array<{ id: string; subject: string; status: TaskStatus }> }).tasks
      const snapshot: Item[] = list.map(t => ({
        id: t.id,
        label: t.subject,
        status: t.status,
      }))
      await update($, tasks, () => snapshot)
      await refreshStatus($)
    }

    return ran
  }).catch((_$, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => renderPane($, e))

  on('ui.message', async ($, e, next) => {
    if (e.requestId === PANE && e.element === TOUCH_KEY) await touched($, e.data)
    if (e.requestId === PANE && e.element === RULER_KEY) await measured($, e.data)

    return next(e)
  }).catch((_$, e, next) => next(e))

  // The pane shows the list, so its updates leave no row in the transcript; ctrl+o and a failed update still draw them.
  on('ui.render', { component: 'ToolUse' }, ($, e, next) => {
    const { Box } = $.ui.resolve(e)

    return isQuietUpdate(e.props) ? <Box /> : next(e)
  }).catch((_$, e, next) => next(e))
  on('ui.render', { component: 'ToolResult' }, ($, e, next) => {
    const { Box } = $.ui.resolve(e)

    return isQuietUpdate(e.props) ? <Box /> : next(e)
  }).catch((_$, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const band = await renderBand($, e, resumeAfterMs)

    return band === undefined ? next(e) : band
  }).catch((_$, e, next) => next(e))
}
