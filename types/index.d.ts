export type TaskStatus = 'pending' | 'in_progress' | 'completed'
export type Item = { id: string; label: string; status: TaskStatus }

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
  /** Why a waiting row waits: a permission dialog, or an idle session with work left. Empty when not waiting. */
  waitKind: 'permission' | 'answer' | ''
  /** Since when it waits, ms since epoch; 0 when unknown or not waiting. */
  waitSince: number
}

/** One quota window as the session usage reports it. */
export type Limit = { kind: 'five_hour' | 'seven_day'; percent: number; resetsAt: string | undefined }
/** What the gauges line shows: the context fill and the quota windows, each 0 to 100. */
export type Readings = { context: number | undefined; limits: Limit[] }
/** The last good usage reading and when it was taken, ms since epoch. */
export type GaugeState = { readings: Readings; at: number }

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
export type PlanView = { view: 'todo' | 'plan' | 'roadmap'; focus: number | null; pressedAt: number }

/** A phase of the project roadmap (a Markdown table with a Status column) and its state. */
export type RoadmapStatus = 'done' | 'active' | 'pending'
/** `goal` is the row's goal cell ('' without one); `plans` the file names of the .md files the row links to. */
export type RoadmapPhase = { name: string; status: RoadmapStatus; goal: string; plans: string[] }

/** What this session publishes so another tab (or this one, after a while) can resume it: `asks` = the last answer ends with a question; `askingTool` = the tool whose permission dialog is open. */
export type Resume = { lastPrompt: string; reply: string; next: string; asks: boolean; isAsking: boolean; askingTool: string; askingSince: number; lastTurnAt: number }

/** The pane's reply part: whether a turn of the main conversation runs, the text on its way ('' when none), the text a new field starts with, and which field is drawn (a new number gives a new field). */
export type ReplyState = { isTurnRunning: boolean; pending: string; draft: string; field: number }

declare module 'claude-code' {
  interface PluginState {
    'task-progress': { todos: Item[]; tasks: Item[]; startedAt: number; finishedAt: number; idleCalls: number; sessions: SessionRow[]; gauges: GaugeState | null; activity: Activity; repos: Repo[]; plan: PlanState | null; planView: PlanView; roadmap: RoadmapPhase[]; resume: Resume; reply: ReplyState }
  }
}
