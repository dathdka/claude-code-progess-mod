import { expect, test } from 'claude-code/testing'

import { isTestRun, verdictOf } from './verdict'

test('test runners are found behind what stands before them', () => {
  for (const command of [
    'jest', 'npx jest hooks/a.spec.ts --maxWorkers=1', 'cd api && nice -n 10 timeout 300 npx jest', 'npm test', 'npm run test:unit -- a', 'yarn test', 'pnpm exec vitest run',
    'NODE_ENV=test npx --no-install mocha', 'go test ./...', 'cargo test', 'pytest -q', 'python3 -m pytest tests', 'claude plugin test .', '(time claude plugin test . ) 2>&1', './gradlew test',
    'mvn -q -pl core test', 'node --test', 'node --import=tsx --test', '(cd web && npm test)', 'make test', 'make -C api -j4 V=1 check', 'make -j 4 test', '# don\'t stop\nnpm test\n# that\'s it', 'FOO="a b" npx jest', './node_modules/.bin/jest a', 'bun test',
  ]) expect([command, isTestRun(command)]).toEqual([command, true])
})

test('commands that only name a runner are none', () => {
  for (const command of ['grep -rn jest .', 'cat jest.config.js', 'git commit -m "fix jest"', 'npm install jest', 'echo go test', 'ls test', 'ls # then\t| jest', 'npm run build', 'make', 'node test.js', 'npm run testimony', 'timeout 5 ls',
    'make sure the loop ends before the test', 'git commit -m "x\njest is flaky"', 'grep -rn "a|pytest |b" .', "grep -rn 'a|jest |b' .", "cat > notes.md <<'EOF'\nnpm test\nEOF", 'git commit -F - <<EOF\njest "is flaky\nEOF',
  ]) {
    expect([command, isTestRun(command)]).toEqual([command, false])
  }
})

test('a failed summary is a failure even when the exit code is lost in a pipe', () => {
  for (const [command, output] of [
    ['npx jest | tail -5', 'Test Suites: 1 failed, 2 passed, 3 total\nTests:       2 failed, 10 passed, 12 total'],
    ['npx vitest run', ' Test Files  1 failed | 3 passed (4)\n      Tests  1 failed | 30 passed (31)'],
    ['pytest', '=========== 1 failed, 4 passed in 0.12s ==========='],
    ['pytest -q', '1 failed, 4 passed in 0.12s'],
    ['npx mocha', '  10 passing (20ms)\n  2 failing'],
    ['go test ./...', 'ok  \tapp/a\t0.01s\nFAIL\tapp/b\t0.02s'],
    ['cargo test', 'test result: FAILED. 3 passed; 1 failed; 0 ignored'],
    ['claude plugin test .', ' 458 pass\n 4 fail\nRan 462 tests'],
    ['node --test', '# pass 3\n# fail 1'],
    ['pytest -q', '1 failed in 0.12s'],
    ['pytest -q | tail -1', '2 passed, 1 error in 0.1s'],
    ['npx vitest run | tail', '      Tests  4 passed (4)\n     Errors  1 error'],
    ['python -m unittest', 'FAILED (failures=1)'],
    ['mvn test', 'Tests run: 5, Failures: 1, Errors: 0, Skipped: 0'],
    ['jest', '\u001b[1mTests:\u001b[22m       \u001b[31m1 failed\u001b[39m, 3 total'],
  ] as const) expect([command, verdictOf(command, output)]).toEqual([command, 'fail'])
})

test('a passed summary is a pass, whatever the names of the tests say', () => {
  for (const [command, output] of [
    ['npx jest', '  ✓ handles 3 failed payments (2 ms)\nTests:       12 passed, 12 total'],
    ['claude plugin test .', '(pass) 2 failed logins lock the door\n 462 pass\n 0 fail'],
    ['pytest', '=========== 5 passed in 0.12s ==========='],
    ['go test ./...', 'ok  \tapp/a\t0.01s'],
    ['go test ./...', 'ok  \tapp/a\t(cached)'],
    ['cargo test', 'test result: ok. 3 passed; 0 failed; 0 ignored'],
    ['node --test', '# pass 3\n# fail 0'],
    ['mvn test', 'Tests run: 5, Failures: 0, Errors: 0, Skipped: 0'],
  ] as const) expect([command, verdictOf(command, output)]).toEqual([command, 'pass'])
})

test('a failing exit code without a summary is a failure, a runner that did not run or was stopped is not', () => {
  expect(verdictOf('npx jest', 'Exit code 1\nSyntaxError: x')).toBe('fail')
  expect(verdictOf('npx jest', 'Error: Exit code 1\nSyntaxError: x')).toBe('fail')
  for (const code of [124, 127, 130, 137, 143]) expect(verdictOf('npx jest', `Exit code ${code}\n`)).toBe(undefined)
})

test('no verdict without a runner or without a word of the outcome', () => {
  expect(verdictOf('cat log', 'Tests: 2 failed, 3 total')).toBe(undefined)
  expect(verdictOf('npx jest | grep x', '')).toBe(undefined)
  expect(verdictOf('npm test', 'Command running in background with ID: b1')).toBe(undefined)
})

test('a run that ends with a failing exit code is no pass, whatever its summary says', () => {
  const summary = 'Tests:       3 passed, 3 total\nJest: "global" coverage threshold for lines (80%) not met: 71%'
  expect(verdictOf('npx jest --coverage', `Exit code 1\n${summary}`)).toBe('fail')
  expect(verdictOf('npx jest', `Exit code 143\n${summary}`)).toBe(undefined)
  // what failed may be the command after the tests
  expect(verdictOf('npx jest && git push', `Exit code 1\n${summary}`)).toBe(undefined)
})

test('a long command line is read in no time', () => {
  const flags = Array.from({ length: 60 }, (_, i) => `--flag-${i}`).join(' ')
  expect(isTestRun(`node ${flags} build.js`)).toBe(false)
  expect(isTestRun(`npx ${flags}`)).toBe(false)
})
