import { expect, test } from 'claude-code/testing'

import { classify } from './prodread'

const PROD = /db\.example\.com|192\.0\.2\.10(?!\d)|-p ?6000(?!\d)/
const actionOf = (command: string): string => classify(command, PROD)?.action ?? 'none'
const all = (expected: string, commands: readonly string[]): void => {
  for (const command of commands) expect(`${command} => ${actionOf(command)}`).toBe(`${command} => ${expected}`)
}

test('a command that only names a production host is no production command', () => {
  all('none', [
    'grep -r db.example.com src',
    'echo "curl -X DELETE http://db.example.com/a"',
    'cat /etc/hosts | grep 192.0.2.10',
    'git commit -m "fix: psql -h db.example.com -c \'DELETE FROM t\'"',
    'psql -h db-test.local -c "DELETE FROM t"',
    'curl -X POST http://192.0.2.100/a',
    "cat > run.sh <<'EOF'\ncurl -X DELETE http://db.example.com/a\nEOF",
    'ls # curl -X DELETE http://db.example.com',
  ])
})

test('statements that only look are reads', () => {
  all('read', [
    'curl -s http://db.example.com/health',
    'curl -sI http://db.example.com',
    'curl -s http://db.example.com:9200/idx/_search -d \'{"size":1}\'',
    "curl -XPOST db.example.com:9200/idx/_count -H 'Content-Type: application/json' --data-binary @q.json",
    "curl -G http://db.example.com/a --data-urlencode 'q=1'",
    "psql -h db.example.com -U ro -d app -Atc \"SELECT 'DELETE FROM x', updated_at FROM t WHERE a = 1;\"",
    'psql -h db.example.com -c "\\d+ orders"',
    "psql -h db.example.com <<'SQL'\n-- drop nothing\nselect count(*) from t;\n\\x\nSQL",
    'echo "select 1" | psql -h db.example.com',
    'psql -h db.example.com -c "BEGIN; SET statement_timeout = 5000; EXPLAIN SELECT 1; COMMIT"',
    'psql -h db.example.com -c "COPY (select 1) TO STDOUT"',
    'PGPASSWORD=x timeout 20 psql "host=db.example.com dbname=app" -c "with a as (select 1) select * from a"',
    'pg_dump -h db.example.com -t t app > t.sql',
    'redis-cli -h db.example.com -n 2 get key',
    'kubectl --context db.example.com -n app get pods',
    "ssh db.example.com 'tail -n 50 /var/log/app.log | grep ERROR'",
    'scp db.example.com:/var/log/app.log .',
    'kafka-topics.sh --bootstrap-server db.example.com:9092 --list',
    'mongosh mongodb://db.example.com/app --eval "db.a.find().limit(1)"',
  ])
})

test('what changes data, structure or a service is a write, however it is wrapped', () => {
  all('write', [
    'curl -X DELETE http://db.example.com/a',
    'curl -sXPUT db.example.com:9200/idx',
    "curl http://db.example.com/api/orders -d '{}'",
    'curl -s --json @b.json http://db.example.com/api',
    'curl -F f=@a.csv http://db.example.com/upload',
    'curl -XPOST db.example.com:9200/_bulk --data-binary @b',
    'wget --post-data=a=1 http://db.example.com/a',
    'psql -h db.example.com -c "UPDATE t SET a=1"',
    'psql -p 6000 -h 127.0.0.1 -c "delete from t"',
    'PGHOST=db.example.com psql -c "truncate t"',
    'export PGHOST=db.example.com; psql -c "insert into t values (1)"',
    'H=db.example.com; psql -h "${H:?unset}" -c "drop table t"',
    'sudo -u reader /usr/bin/psql -h db.example.com -c "alter table t add a int"',
    "bash -c 'psql -h db.example.com -c \"delete from t\"'",
    'cd /x && psql -h db.example.com <<EOF\nselect 1;\nupdate t set a = 1;\nEOF',
    'echo "delete from t" | psql -h db.example.com',
    'psql -h db.example.com -c "WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d"',
    'psql -h db.example.com -c "explain analyze delete from t"',
    'psql -h db.example.com -c "select pg_terminate_backend(1)"',
    'psql -h db.example.com -c "\\copy t from \'a.csv\' csv"',
    'out=$(curl -s -X POST http://db.example.com/reindex)',
    'for i in 1 2; do curl -X POST http://db.example.com/retry/$i; done',
    'redis-cli -h db.example.com del key',
    'mongosh --host db.example.com --eval "db.a.updateMany({}, {})"',
    'kubectl --context db.example.com rollout restart deploy/a',
    'helm upgrade a ./chart --kube-context db.example.com',
    'scp a.txt db.example.com:/tmp/',
    'rsync -a dist/ user@db.example.com:/srv/',
    "ssh db.example.com 'sudo systemctl restart app'",
    'kafka-consumer-groups.sh --bootstrap-server db.example.com:9092 --reset-offsets --execute --group g',
  ])
})

test('a client whose action cannot be read is unknown', () => {
  all('unknown', [
    'psql -h db.example.com -f fix.sql',
    'psql -h db.example.com < fix.sql',
    'cat fix.sql | psql -h db.example.com',
    'psql -h db.example.com -c "$SQL"',
    'psql -h db.example.com',
    'ssh db.example.com',
    "ssh db.example.com './deploy.sh'",
    'mongosh db.example.com fix.js',
    'curl -X "$METHOD" http://db.example.com/a',
  ])
})

test('the worst command of a line decides, and the answer never carries the command', () => {
  const found = classify('curl http://db.example.com/a && PGPASSWORD=hunter2 psql -h db.example.com -c "delete from secrets"', PROD)
  expect(found).toEqual({ action: 'write', client: 'psql', verb: 'DELETE' })
  expect(classify('curl -u admin:hunter2 -X POST http://db.example.com/a', PROD)).toEqual({ action: 'write', client: 'curl', verb: 'POST' })
})

test('a shell function is read with the words each call gives it', () => {
  all('read', [
    'q(){ psql "host=db.example.com" -At -c "$1"; }\nq "select 1"; q "select 2"',
    'Q() { echo == ; timeout 9 psql -h db.example.com "$@" | head -${2:-20}; }\nQ -c "set statement_timeout=1" -c "select 3"',
    'P="psql -h db.example.com"; $P -c "select 1"',
  ])
  all('write', ['q(){ psql -h db.example.com -c "$1"; }\nq "select 1"; q "delete from t"', 'C="host=db.example.com"; q(){ psql "$C" -c "$1" </dev/null; }\nq "drop table t"'])
  all('none', ['q(){ psql -h db.example.com -c "$1"; }\necho defined only'])
})

test('a script or SQL file written on the same line is read where it is used', () => {
  all('read', ["cat > /w/q.sql <<'EOF'\nselect 1;\nEOF\npsql -h db.example.com -f /w/q.sql", "cat > q.sql <<'EOF'\nselect 1;\nEOF\npsql -h db.example.com < q.sql"])
  all('write', [
    "cat > /w/q.sql <<EOF\ndelete from t;\nEOF\npsql -h db.example.com -f /w/q.sql",
    "cat <<'E' > run.sh\ncurl -X DELETE http://db.example.com/a\nE\nbash run.sh",
    'cat > /w/q.sh <<\'EOF\'\nexec psql -h db.example.com "$@"\nEOF\n/w/q.sh -c "delete from t"',
  ])
})

test('a temporary table changes nothing that stays', () => {
  all('read', ['psql -h db.example.com -c "create temp view v as select 1; select * from v"'])
})

test('the direction of a copy decides, with or without a column list or a query', () => {
  all('write', ['psql -h db.example.com -c "COPY t (a,b) FROM STDIN WITH (FORMAT csv)"', 'psql -h db.example.com -c "copy (with d as (delete from t returning *) select * from d) to stdout"'])
  all('read', ['psql -h db.example.com -c "\\copy (select a from t) to \'x.csv\' csv"', 'psql -h db.example.com -c "copy t (a, b) to stdout"'])
})

test('quoted names, a backslash in a string and gexec hide no write', () => {
  all('write', [
    'psql -h db.example.com <<\'S\'\nWITH u AS (UPDATE public."V2_t" SET a=1 RETURNING *) SELECT * FROM u;\nS',
    "psql -h db.example.com <<'S'\nselect split_part(a,'\\',1); delete from t where b='x';\nS",
  ])
  all('read', ["psql -h db.example.com <<'S'\nselect E'it\\'s; delete from t';\nS"])
  all('unknown', ["psql -h db.example.com <<'S'\nselect format('drop table %I', n) from t \\gexec\nS"])
})

test('a file written again is not trusted to hold what it held', () => {
  const first = "cat > q.sql <<'E'\nselect 1;\nE\n"
  all('write', [`${first}cat >> q.sql <<'E'\ndelete from t;\nE\npsql -h db.example.com -f q.sql`])
  all('unknown', [
    `${first}echo "delete from t" >> q.sql\npsql -h db.example.com -f q.sql`,
    `${first}sed -i s/select/delete/ q.sql\npsql -h db.example.com -f q.sql`,
    `${first}./gen.sh > q.sql\npsql -h db.example.com -f q.sql`,
    "cat >> old.sql <<'E'\nselect 1;\nE\npsql -h db.example.com -f old.sql",
  ])
})

test('an attached value is not read as flags, and a variable of one client is not another one\'s', () => {
  all('read', ['psql -Ureader -h db.example.com -c "select 1"', 'mysql -uroot -psecret -h db.example.com -e "select 1"'])
  all('write', ['psql -Ual -h db.example.com -c "delete from t"', 'local H=db.example.com; psql -h $H -c "delete from t"'])
  all('none', ['export PGHOST=db.example.com; curl -X POST http://localhost:3000/a'])
})
