/** The pane's id, which its drawing and its messages carry. */
export const PANE = 'task-progress'
/** Tool calls without a list update after which the pane warns that it may be stale. */
export const STALE_CALLS = 10
/** How often the other sessions are read. */
export const POLL_MS = 3000
/** How often the session usage is read. */
export const USAGE_MS = 5000
/** How often the tracked repositories are read. */
export const GIT_POLL_MS = 10_000
/** How often the tracked plan file is read. */
export const PLAN_MS = 5000
/** Gauges older than this are hidden when reads keep failing. */
export const GAUGE_STALE_MS = 30_000

/** The tool the pane registers for the model's task list. */
export const PROGRESS_TOOL = 'mcp__task-progress__progress'
/** Blank columns on each side of the pane's text; the scene runs to the edges. */
export const SIDE_PADDING = 2
export const DEFAULT_COLUMNS = 26
export const DEFAULT_SOUND_SECONDS = 12
export const MIN_SOUND_SECONDS = 1
export const MAX_SOUND_SECONDS = 120
export const TELL_USAGE = 'Usage: /task-progress-tell <session name> <message>'
/** The tools that update the list: they reset the stale counter instead of counting. */
export const LIST_TOOLS: readonly string[] = [PROGRESS_TOOL, 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList']
export const USAGE_PROMPT = `The user watches a live task-progress pane fed by the ${PROGRESS_TOOL} tool. For any work of 2 or more steps, call it first with the full ordered list, then call it again every time a step starts (in_progress) or finishes (completed) and whenever the plan changes, also in the middle of long runs of tool calls. Keep exactly one task in_progress. Keep every task as its own entry for the whole job: never merge finished tasks into one line and never rename them; a finished task stays in the list as completed, and each call changes statuses only, adding tasks at the end or in place. When the list has more than 6 tasks or several parts, give each task a parent, the short name of its part, and keep the parents the same from call to call. Never leave the list stale: when the work is done, mark every task completed. When you follow a plan file, tick its - [x] boxes as you finish each step, so the pane's plan view stays current. Pass next with the next step or the decision you wait for from the user, in the user's language, one short line; leave next out when nothing is left to do.`

/** The tool the model sends its task list to (registered at session start as `progress`). */
export const PROGRESS_TOOL_SPEC = {
  name: 'progress',
  description:
    'Shows the task list and progress in the user\'s task-progress pane. For any work of 2+ steps, call this first with the full ordered list, then again whenever a step starts (in_progress) or finishes (completed). Each call replaces the whole list. Keep exactly one task in_progress.',
  inputSchema: {
    type: 'object',
    properties: {
      tasks: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            subject: { type: 'string' },
            parent: { type: 'string', description: 'The part of the work this task belongs to, a short name in the user\'s language. Tasks with the same parent are shown under it. Give one to each task when the list has more than 6 tasks or several parts, and do not repeat it in the subject.' },
            status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
          },
          required: ['subject', 'status'],
        },
      },
      next: { type: 'string', description: 'One short line in the user\'s language: the next step, or the decision you are waiting for from the user. Leave it out when nothing is left to do.' },
    },
    required: ['tasks'],
  },
  isDeferred: false,
} as const

/** How often the band checks whether this session's resume card should appear (it depends on the clock alone). */
export const BAND_TICK_MS = 30_000
export const DEFAULT_RESUME_MINUTES = 10
export const MIN_RESUME_MINUTES = 1
export const MAX_RESUME_MINUTES = 120
