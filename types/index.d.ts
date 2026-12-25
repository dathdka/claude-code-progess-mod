export type TaskStatus = 'pending' | 'in_progress' | 'completed'
/** One task; `parent` names the part of the work it belongs to, when the list has parts. */
export type Item = { id: string; label: string; status: TaskStatus; parent?: string }

/** A file a session edited, and when last (ms since epoch). */
export type EditedFile = { path: string; at: number }
/** The same as this session keeps it: also how often. */
export type OwnEdit = EditedFile & { count: number }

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
  /** The desktop app's sidebar lists it beside this one: started by the app, in this session's own account. */
  isInSidebar?: boolean
  /** The files it edited lately, when its record carries them. */
  files?: readonly EditedFile[]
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
export type PlanView = { view: 'todo' | 'flow' | 'plan' | 'land' | 'knight'; focus: number | null; pressedAt: number }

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
/** What crosses the painting once: a ray to a window, the title of a beaten phase, a knight's contract or its next stage, the tree's awakening, or fireworks. */
export type ShowKind = 'ray' | 'felled' | 'pact' | 'rise' | 'awaken' | 'fireworks'
/** The dragon of the last phase: its tasks done, when it landed, was last hit, and falls (0 for not yet). */
export type Boss = { key: string; done: number; comesAt: number; hitAt: number; fallsAt: number }
/** The show that runs: when it began, what picks its colours and paths, and how many window groups were lit before and are lit now. */
export type Show = { kind: ShowKind; at: number; seed: number; from: number; to: number }
/** The signs in the sky: how thick leaves fall and whether they are embers, when a storm came (0 for none) and since when it clears (0 while it stands). */
export type Omen = { leaves: 0 | 1 | 2 | 3; isEmber: boolean; stormAt: number; clearedAt: number }
/** The phase at work as a foe: its tasks done and in all, how many were done before the last hit, and when that was. */
export type Foe = { key: string; name: string; done: number; total: number; before: number; at: number }
/** The board as the script last printed it; `at` = when its sources were read, `problem` = the source that failed. */
export type Board = { at: number; problem: string; tasks: FlowTask[]; todo: number; done: number; newsSince: string; news: FlowNews[]; built: Built[] }

/** What the record of the session says of a claim Claude made. */
export type ClaimVerdict = 'proven' | 'contradicted' | 'missing' | 'unclear'
/** A claim of the last answer; `entry` = the number of the entry it rests on, 0 for none. */
export type Claim = { text: string; verdict: ClaimVerdict; entry: number }
/** What the witness found in the last answer: the claims it could not bear out, and how many it looked at; `isReading` while it does. */
export type Testimony = { crosses: Claim[]; checked: number; isReading: boolean }
/** The three seats of the plan council: what fails, what can go, how it runs. */
export type CouncilRole = 'breaker' | 'minimalist' | 'operator'
export type CouncilVote = 'go' | 'fix' | 'stop'
export type CouncilSeverity = 'high' | 'medium' | 'low'
export type CouncilPoint = { severity: CouncilSeverity; text: string; place: string }
/** One member's seat: `agentId` is '' until its agent started; `why` says how a lost vote was lost. */
export type CouncilMember = { role: CouncilRole; agentId: string; state: 'waiting' | 'voted' | 'lost'; vote: CouncilVote | null; points: CouncilPoint[]; why: string }
/** The last council: the plan it read, when it was called, and its members. */
export type Council = { path: string; startedAt: number; members: CouncilMember[] }
/** One step of a replay of a day or a month: the time and its words, the windows lit, and the sums of the range up to then. */
export type ChronicleStep = { t: number; label: string; lit: number; prompts: number; tools: number; edits: number; commits: number; tasks: number; tokens: number; agents: number }
export type ChronicleRange = 'day' | 'month'
/** The replay in the painting; `startedAt` is when the load or the play began, ms since epoch. */
export type Chronicle = { state: 'idle' | 'loading' | 'playing'; range: ChronicleRange; steps: ChronicleStep[]; startedAt: number }
/** A shell command on production: what it does there, never its words. `use` is the model's call id. */
export type ProdRun = { id: string; use: string; action: 'write' | 'unknown' | 'read'; client: string; verb: string; startedAt: number; endedAt: number; hasRun: boolean }
/** Where an item of the night queue stands: `sending` = handed to the engine, its turn not begun; `left` = its turn ended but Claude says part of it is not done; `unsent` = it never began. */
export type NightState = 'waiting' | 'sending' | 'running' | 'done' | 'left' | 'stopped' | 'unsent'
export type NightItem = { id: string; text: string; state: NightState; note: string }
/** What a shift used: dollars as the session estimates them, and points of the two quota windows. */
export type NightCost = { usd: number; five: number; seven: number }
/** The queue of one session, kept with its conversation. `isRunning` only tells that a shift ran; the permission to run is in `NightRun`. `end` = how the last shift ended, until the user has seen it. */
export type NightQueue = { owner: string; items: NightItem[]; isRunning: boolean; end: { why: string; cost: NightCost | null } | null }
/** One figure of the running count: what was read last, and the sum so far. */
export type NightMeter = { last: NightCost; sum: NightCost }
/**
 * The shift that runs in this process, never kept with the conversation, so it ends with the process. `turnId` = the main turn that runs,
 * `nightTurnId` = the same when an item began it, `itemId` = the item in flight, `orphans` = items given up after they were sent.
 */
export type NightRun = { phase: '' | 'late' | 'on' | 'reset'; sent: number; itemId: string; claimedAt: number; turnId: string; nightTurnId: string; idleSince: number; until: number; block: string; blockedSince: number; background: string[]; orphans: string[]; meter: NightMeter | null }

/** The three schools of knights: what the user does feeds one of them. */
export type School = 'ash' | 'judge' | 'warden'
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary'
/** A line of knights; each has one picture per stage. */
export type LineId = 'dragon' | 'seraph' | 'tree'
/**
 * Something that happened and that no window has shown yet. `level` = a level reached, with the line of the seal it gave; `seal` = the
 * extra seal of a beaten dragon; `pact` = the contract, `rise` = a new stage. `stage` and `level` are the knight's at that moment.
 */
export type Reveal = { id: string; kind: 'pact' | 'rise' | 'seal' | 'level'; line: LineId | null; stage: number; level: number; at: number }
/**
 * The knight as its file holds it: numbers, line names, dates and hashes, never a title or a path. `line` = the contract, `chosen` = the
 * line paid for with seals before it, `seen` = the slots of the collection (`dragon-1`), `paid` = hashes of the phases whose dragon was paid.
 */
export type Knight = { v: 1; essence: number; schools: Record<School, number>; line: LineId | null; chosen: LineId | null; seals: Partial<Record<LineId, number>>; seen: string[]; hall: Array<{ line: LineId; at: number }>; reveals: Reveal[]; paid: string[]; bornAt: number }
/** One thing the user did that makes the knight grow; `key` names the phase of a dragon, so that it is paid once. */
export type Deed = { kind: 'prompt' | 'edit' | 'task' | 'agent' | 'test' | 'commit' | 'merge' | 'dragon'; key?: string }

declare module 'claude-code' {
  interface PluginState {
    'task-progress': { testimony: Testimony; night: NightQueue; nightRun: NightRun; prod: ProdRun[]; chronicle: Chronicle; council: Council | null; councilIds: string[]; todos: Item[]; tasks: Item[]; startedAt: number; finishedAt: number; idleCalls: number; sessions: SessionRow[]; gauges: GaugeState | null; quotas: AccountQuota[]; activity: Activity; repos: Repo[]; plan: PlanState | null; planView: PlanView; resume: Resume; autonomy: Autonomy; wasRaised: boolean; watches: Watch[]; board: Board | null; openTask: string; givenName: string; away: Away; hovered: string; show: Show | null; omen: Omen; foe: Foe | null; boss: Boss | null; strikeAt: number; edits: OwnEdit[]; knight: Knight | null; knightProblem: string; deskMeasure: { of: number; rows: number } | null; lookedLine: LineId | ''; deeds: Deed[] }
  }
}
