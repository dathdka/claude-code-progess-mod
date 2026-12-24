export type TaskStatus = 'pending' | 'in_progress' | 'completed'
/** One task; `parent` names the part of the work it belongs to, when the list has parts. */
export type Item = { id: string; label: string; status: TaskStatus; parent?: string }

/** What the pane knows about one other session: the registry's facts joined with its progress record. */
export type SessionState = 'waiting' | 'busy' | 'other'
export type SessionRow = {
  sessionId: string
  name: string
  /** The registry's own word: `busy`, `idle` or anything else it may use. */
  status: string
  state: SessionState
  /** When `status` last changed, ms since epoch; 0 when unknown. */
  statusSince: number
  startedAt: number
  /** False for a session that publishes no progress (the mod is not installed there). */
  hasProgress: boolean
  done: number
  total: number
  current: string
  /** The account label (`A`, `B`, …), empty when the directory has none. */
  account: string
  /** Why a waiting row waits: a permission dialog, or an idle session with work left, a question or a next step. Empty when not waiting. */
  waitKind: 'permission' | 'answer' | ''
  /** Since when it waits, ms since epoch; 0 when unknown or not waiting. */
  waitSince: number
  /** What a waiting session waits for, one line; '' when not waiting. */
  waitFor: string
}

/** One quota window as the session usage reports it. */
export type Limit = { kind: 'five_hour' | 'seven_day'; percent: number; resetsAt: string | undefined }
/** What the gauges line shows: the context fill and the quota windows, each 0 to 100. */
export type Readings = { context: number | undefined; limits: Limit[] }
/** The last good usage reading and when it was taken, ms since epoch. */
export type GaugeState = { readings: Readings; at: number }

/** The quota windows of one account directory as one of its sessions last had them from a response, and when (ms since epoch). */
export type AccountQuota = { account: string; isOwn: boolean; at: number; limits: Limit[] }

/** A tool call of this session or one of its subagents that has started and not yet finished. */
export type RunningCall = { id: string; agentId: string | undefined; startedAt: number }
/** What the session is doing: calls in flight and when each subagent was last seen. */
export type Activity = {
  running: RunningCall[]
  agents: Record<string, number>
}

/** A repository's branch, changed files (tracked changes plus untracked files) and distance from its upstream. */
export type RepoStatus = { branch: string; changed: number; ahead: number; behind: number }
/** A repository the session has edited: its root, when it was last edited, its last good reading, and failed polls in a row. */
export type Repo = { root: string; touchedAt: number; status: RepoStatus | undefined; failures: number }

/** One task of a plan: its heading, its checkbox counts, and whether it counts as done. `number` is the N of `Task N`, else null. */
export type PlanTask = { name: string; number: number | null; done: number; total: number; isDone: boolean }
export type Phase = { name: string; tasks: PlanTask[] }
export type Plan = { title: string; phases: Phase[] }
/** A plan file the session follows: its path, what was last parsed from it (null until a read parses), when the session last touched it, and the task numbers its ledger reported complete. */
export type TrackedPlan = { path: string; plan: Plan | null; lastTouchedAt: number; done: number[] }
/** The plan files the session follows, in order of first touch, and whether the user pinned one by hand (touches then add none). */
export type PlanState = { plans: TrackedPlan[]; isPinned: boolean }
/** Which view the pane shows, which phase the user moved the focus to (null follows the current phase), and when. */
export type PlanView = { view: 'todo' | 'flow' | 'plan'; focus: number | null; pressedAt: number }

/** What this session publishes so another tab (or this one, after a while) can resume it: `asks` = the last answer ends with a question; `askingTool` = the tool whose permission dialog is open. */
export type Resume = { lastPrompt: string; reply: string; next: string; asks: boolean; isAsking: boolean; askingTool: string; askingSince: number; lastTurnAt: number }

/**
 * What happened since the user's last prompt, for the card they find when they come back: when they wrote and which tasks were
 * done then, when the last turn ended (0 while one runs), its answers, and once the session was idle long enough the two facts told.
 */
export type Away = { promptAt: number; doneBefore: string[]; turnAt: number; answer: string; isReady: boolean; did: string; need: string }

/** How far the session goes on its own: asks before each step, pushes feature branches, or also opens merge requests. */
export type Level = 'ask' | 'push' | 'mr'
/**
 * The level the user set in the pane. `isRaised` = it was above `ask` at some time in this conversation; `isLowered` = it went back
 * to `ask` and the user has not written since; `isPersonTurn` = the latest prompt was the user's own.
 */
export type Autonomy = { level: Level; isRaised: boolean; isLowered: boolean; isPersonTurn: boolean }

/** Something other people change, as the watcher script names it: `args` are what the script needs to look at it again. */
export type Found = { key: string; label: string; args: string[] }
/** A found thing under watch: from when, until when, failed polls in a row, and why it stopped ('' while it runs). */
export type Watch = Found & { since: number; until: number; failures: number; note: string }

/** Whose turn a task is: the user's, somebody else's, the session's, or nobody's, since the user just marked it done or its code has landed. */
export type FlowGroup = 'you' | 'other' | 'work' | 'done' | 'landed'
/** One step of a task on its way to production, and what is known of it. */
export type FlowStep = { name: string; state: 'done' | 'now' | 'todo' | 'skipped'; text: string; when: string }
/** A task as the board script sees it, over every repository it touches. `step` is 1 to 5, 0 when unknown; `name` is what a session that works on it is called. */
export type FlowTask = { key: string; name: string; title: string; tag: string; step: number; group: FlowGroup; since: number; status: string; isStuck: boolean; trail: FlowStep[]; notes: string[]; links: string[]; prompt: string; branches: string[] }
export type FlowNews = { title: string; text: string; when: string }
/** A task that reached production this month: a house beside the castle. `link` is the request a press copies, '' without one. */
export type Built = { key: string; title: string; at: number; link: string }
/** What crosses the painting once: a ray to a window, the title of a beaten phase, the tree's awakening, or fireworks. */
export type ShowKind = 'ray' | 'felled' | 'awaken' | 'fireworks'
/** The show that runs: when it began, what picks its colours and paths, and how many window groups were lit before and are lit now. */
export type Show = { kind: ShowKind; at: number; seed: number; from: number; to: number }
/** The signs in the sky: how thick leaves fall and whether they are embers, when a storm came (0 for none) and since when it clears (0 while it stands). */
export type Omen = { leaves: 0 | 1 | 2 | 3; isEmber: boolean; stormAt: number; clearedAt: number }
/** The phase at work as a foe: its tasks done and in all, how many were done before the last hit, and when that was. */
export type Foe = { key: string; name: string; done: number; total: number; before: number; at: number }
/** The board as the script last printed it; `at` = when its sources were read, `problem` = the source that failed. */
export type Board = { at: number; problem: string; tasks: FlowTask[]; todo: number; done: number; newsSince: string; news: FlowNews[]; built: Built[] }

declare module 'claude-code' {
  interface PluginState {
    'task-progress': { todos: Item[]; tasks: Item[]; startedAt: number; finishedAt: number; idleCalls: number; sessions: SessionRow[]; gauges: GaugeState | null; quotas: AccountQuota[]; activity: Activity; repos: Repo[]; plan: PlanState | null; planView: PlanView; resume: Resume; autonomy: Autonomy; wasRaised: boolean; watches: Watch[]; board: Board | null; openTask: string; givenName: string; away: Away; hovered: string; show: Show | null; omen: Omen; foe: Foe | null }
  }
}
