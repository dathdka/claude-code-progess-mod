export type Verdict = 'pass' | 'fail'

/** Commands that run tests, at the start of a part of the command line once what may stand before them is taken off. */
const RUNNER = /^(?:jest|vitest|mocha|ava|pytest|phpunit|rspec|ctest|tox|(?:playwright|go|deno|bun|dotnet|cargo|claude plugin) test|cargo nextest|cypress run|bundle exec rspec|(?:npm|pnpm|yarn)(?: run)? (?:t|test(?:[:.-]\S*)?)|(?:mvnw?|gradlew?)(?: \S+)* (?:test|verify|check)|make(?: -C \S+| -j \d+| -(?!C |j \d)\S+| \w+=\S*)* (?:test|verify|check)|node(?: -\S+)* --test|python[\d.]* -m (?:pytest|unittest))(?=[ )]|$)/
const BEFORE = /^(?:\(\s*|\w+=\S*\s+|(?:time|env)\s+|nice(?: -n ?\d+)?\s+|timeout(?: -\S+)* \S+\s+|npx(?: -\S+)*\s+|bunx\s+|(?:pnpm|yarn) (?:exec|dlx)\s+|yarn\s+(?=(?:jest|vitest|mocha)\b)|(?:\.\/)?node_modules\/\.bin\/|(?:\.\/)?vendor\/bin\/|\.\/(?=(?:mvn|gradle)w))/
const PARTS = /&&|\|\||[;|\n]/
/** Text inside a command line that is not a command: the body of a here-document, what stands in quotes, and comments. */
const HEREDOC = /<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2\b/g
export const QUOTED = /'[^']*'|"(?:\\[\s\S]|[^"\\])*"|(?<=^|\s)#[^\n]*/g
const ANSI = /\u001b\[[0-9;]*m/g

/** Summary lines that tell of a failed test, per runner. A line that only talks of failures, such as a test's name, is none. */
const FAILED: readonly RegExp[] = [
  /^\s*(?:Tests?|Test Suites|Test Files)\s*:?\s.*?\b[1-9]\d* failed\b/, // jest, vitest
  /^\s*[1-9]\d* (?:failed|failing|fail)\s*(?:$|[(,])/, // mocha, bun, playwright, pytest -q
  /^=+ .*\b[1-9]\d* (?:failed|errors?)\b.* =+$/, // pytest
  /^(?:\d+ \w+, )*[1-9]\d* (?:failed|errors?)(?:, \d+ \w+)* in [\d.]+/, // pytest -q
  /^\s*Errors\s+[1-9]\d* errors?\b/, // vitest, outside of a test
  /^test result: FAILED/, // cargo
  /^(?:--- )?FAIL(?::|\s)/, // go, jest per file
  /^FAILED(?: \(|$)/, // unittest
  /^(?:#|ℹ) fail [1-9]/, // node --test
  /^\d+ examples?, [1-9]\d* failures?/, // rspec
  /^Tests(?: run)?: \d+.*\b(?:Failures|Errors): [1-9]/, // phpunit, maven
  /^Failed!/, // dotnet
]
const PASSED: readonly RegExp[] = [
  /^\s*(?:Tests?|Test Files)\s*:?\s.*\b[1-9]\d* passed\b/,
  /^\s*[1-9]\d* (?:passed|passing|pass)\s*(?:$|[(,]|in )/,
  /^=+ .*\b[1-9]\d* passed\b.* =+$/,
  /^test result: ok/,
  /^ok\s+\S+\s+(?:\(cached\)|[\d.]+m?s)/,
  /^OK(?: \(|$)/,
  /^(?:#|ℹ) pass [1-9]/,
  /^\d+ examples?, 0 failures/,
  /^Tests run: \d+, Failures: 0, Errors: 0/,
  /^Passed!/,
]
/** A runner that could not start, or was stopped, says nothing about the tests. */
const NOT_RUN: ReadonlySet<number> = new Set([124, 126, 127, 130, 137, 143])
const EXIT = /^(?:Error: )?Exit code (\d+)/

function bare(part: string): string {
  const text = part.trim()
  const rest = text.replace(BEFORE, '')

  return rest === text ? text : bare(rest)
}

const partsOf = (command: string): string[] => command.replace(HEREDOC, '$3').replace(QUOTED, '""').split(PARTS).filter(part => part.trim() !== '')
const isRunner = (part: string): boolean => RUNNER.test(bare(part))

/** Whether a shell command runs tests. */
export const isTestRun = (command: string): boolean => partsOf(command).some(isRunner)

/** What a test command's output says: a failed summary, a failing exit code, or a passed summary; undefined when it cannot be told. */
export function verdictOf(command: string, output: string): Verdict | undefined {
  if (!isTestRun(command)) return undefined
  const lines = output.replace(ANSI, '').split('\n')
  if (lines.some(line => FAILED.some(f => f.test(line)))) return 'fail'
  const isPassed = lines.some(line => PASSED.some(p => p.test(line)))
  const exit = Number(EXIT.exec(output)?.[1] ?? 0)
  if (exit === 0) return isPassed ? 'pass' : undefined
  if (NOT_RUN.has(exit)) return undefined

  // all tests passed and yet it failed: the runner's own fault, such as too little coverage, or that of a command after it
  return isPassed && !isRunner(partsOf(command).at(-1) ?? '') ? undefined : 'fail'
}
