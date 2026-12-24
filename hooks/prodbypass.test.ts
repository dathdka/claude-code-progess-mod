import { expect, test } from 'claude-code/testing'

import { classify } from './prodread'

const PROD = /db\.example\.com|kube-prod/
const H = 'db.example.com'
const all = (expected: string, commands: readonly string[]): void => {
  for (const command of commands) expect(`${command} => ${classify(command, PROD)?.action ?? 'none'}`).toBe(`${command} => ${expected}`)
}

test('curl flags that take no value hide neither the method nor the body', () => {
  all('write', [`curl -sfX DELETE ${H}/x`, `curl -fsSXPOST ${H}/x`, `curl -fX PUT ${H}/x`, `curl -fsSLXPOST ${H}/x`, `curl -jd '{}' ${H}/x`, `curl -s#d a=1 ${H}/x`])
  all('read', [`curl -fsSL ${H}/x`, `curl -sf -o out.json ${H}/x`])
})

test('an option with a value after the destination leaves an upload an upload', () => {
  all('write', [
    `rsync -avz ./dist/ ${H}:/var/www/ --exclude .git`,
    `rsync -avz ./dist/ ${H}:/var/www/ -e "ssh -p 2222"`,
    `scp -r dist ${H}:/x -i key`,
    `scp f ${H}:/x -P 22`,
    `kubectl --context kube-prod cp ./f pod:/tmp/f -c main`,
  ])
  all('read', [`rsync -avz ${H}:/var/log/ ./logs --exclude .git`, `scp -i key ${H}:/x .`, `kubectl --context kube-prod cp pod:/tmp/f ./f -c main`])
})

test('what xargs or env starts on a remote shell is judged by itself', () => {
  all('write', [
    `ssh ${H} "find /x -name '*.log' | xargs rm -f"`,
    `ssh ${H} "redis-cli keys 'x*' | xargs redis-cli del"`,
    `ssh ${H} "docker ps -q | xargs docker restart"`,
    `ssh ${H} "ps aux | awk '{print $2}' | xargs kill -9"`,
    `kubectl --context kube-prod exec pod -- env PGPASSWORD=x psql -h ${H} -c "delete from t"`,
  ])
  all('unknown', [`ssh ${H} "env NODE_ENV=production node migrate.js"`])
  all('read', [`ssh ${H} "find /x | xargs grep -l a"`, `ssh ${H} env`, `ssh ${H} "command -v node"`])
})

test('a client inside a container is seen, also behind a shell or with the host in its environment', () => {
  all('write', [
    `docker exec pg bash -c "psql -h ${H} -c 'delete from t'"`,
    `docker run --rm -i postgres:16 bash -c 'psql -h ${H} -c "delete from t"'`,
    `docker compose exec -T pg sh -c "psql -h ${H} -c 'drop table t'"`,
    `docker run -e PGHOST=${H} postgres psql -c "delete from t"`,
    `docker run --env PGHOST=${H} --rm postgres sh -c 'psql -c "delete from t"'`,
    `docker-compose exec pg psql -h ${H} -c "delete from t"`,
    `ssh ${H} "docker exec pg psql -c 'delete from t'"`,
  ])
  all('read', [`docker exec pg psql -h ${H} -c "select 1"`])
})

test('a wrapper in front hides no client', () => {
  all('write', [
    `sshpass -p x ssh ${H} "rm -rf /x"`,
    `sshpass -e ssh ${H} "systemctl restart app"`,
    `sshpass -p x scp f ${H}:/x`,
    `sudo -iu postgres psql -h ${H} -c "delete from t"`,
    `sudo --user postgres psql -h ${H} -c "delete from t"`,
  ])
})

test('a call to a function that is not known to only look is unknown', () => {
  const sql = (text: string): string => `psql -h ${H} -c "${text}"`
  all('unknown', ['select purge_old_orders()', 'select * from fix_orders(10)', "select cron.schedule('a', 'b', 'c')", "select dblink('a', 'b')", 'select lo_unlink(1)', 'select pg_advisory_lock(1)', 'select pg_stat_reset()'].map(sql))
  all('read', [
    "select count(*), sum(a), string_agg(b, ',' order by b) from t where a in (1) and exists (select 1) group by coalesce(c, 0)",
    'with x(a, b) as (values (1, 2)) select a::numeric(10,2), cast(b as varchar(5)) from x',
    'select * from (select 1) as s(a) join (select 2) u(b) on (a = b) where a = any (array[1]) or not (b > 0)',
    'select row_number() over (partition by a), count(*) filter (where b) from t',
    'select pg_size_pretty(pg_total_relation_size(oid)), pg_get_indexdef(oid), now(), date_trunc(a, b), jsonb_object_keys(c), to_char(d, e), regexp_replace(f, g, h), round(avg(octet_length(i)), 1) from generate_series(1, 2), unnest(j)',
    'select json_build_object(a, row_to_json(t)), has_table_privilege(b, c), format(d, e), pg_catalog.lower(f) from t',
  ].map(sql))
})

test('smaller ways a write was read as a look', () => {
  all('write', [
    `ssh ${H} "sed -Ei s/a/b/ /etc/x"`,
    `ssh ${H} "sed -ri s/a/b/ /etc/x"`,
    `curl -X POST ${H}/api/orders -H 'Referer: http://a/_search'`,
    `curl -X POST ${H}/api/orders -d @/tmp/_search`,
    `mongosh --host ${H} --eval "db.a.findAndModify({})"`,
    'kubectl config use-context kube-prod && kubectl delete pod x',
    'kubectl config use-context kube-prod; helm uninstall app',
    `echo '{}' | kcat -b ${H} -t t`,
    `kcat -b ${H} -t t < f.json`,
    `kcat -Pb ${H} -t t`,
    `http -a u:p DELETE ${H}/x`,
    `http delete ${H}/x`,
    `function f { psql -h ${H} -c "$1"; }\nf "delete from t"`,
    `psql -h ${H} -c "copy t to program 'sh'"`,
    `mariadb -h ${H} -e "delete from t"`,
    `mysqladmin -h ${H} shutdown`,
  ])
  all('unknown', [`curl "\${args[@]}" ${H}/x`, `curl $OPTS ${H}/x`, `mongosh --host ${H} --eval "db.runCommand({a:1})"`, `mongosh --host ${H} --eval "db.adminCommand({a:1})"`])
  all('read', [`curl -H "$AUTH" -o $OUT ${H}/x`, `kcat -C -b ${H} -t t -e`, `kcat -L -b ${H} </dev/null`, `mysqladmin -h ${H} -uroot status`, `http -a u:p ${H}/x`, `curl -s ${H}/idx/_search -d @q.json`])
})

test('the words of an array are read where it is used, and built-ins of the catalog only look', () => {
  all('read', [`H=(-H "a: b" -s); curl "\${H[@]}" ${H}/x`, `psql -h ${H} -c "select format_type(a, b), pg_has_role(c, d), enum_range(e) from t tablesample system (1)"`])
  all('write', [`A=(-X DELETE); curl "\${A[@]}" ${H}/x`, `A=(\n  -h ${H}\n  -c "delete from t"\n); psql "\${A[@]}"`])
  all('unknown', [`A=(-s); A+=(-X DELETE); curl "\${A[@]}" ${H}/x`])
})

test('starting a container on a production shell is a change, and an exec without a command cannot be told', () => {
  all('write', [`ssh ${H} "docker run -d --name app myimage:1.2"`, `ssh ${H} "sudo docker run -d myimage"`, `ssh ${H} "docker run --rm app ls"`, `ssh ${H} "docker compose run --rm migrate"`])
  all('unknown', [`ssh ${H} "docker exec app"`])
  all('read', [`ssh ${H} "docker exec app ls /x"`, `ssh ${H} "docker ps"`])
})

test('a client is seen when it is the image, the entry point, or behind an option that is not known', () => {
  all('write', [
    `docker run --rm curlimages/curl -X DELETE http://${H}/x`,
    `docker run --rm curlimages/curl:8.1 -X DELETE http://${H}/x`,
    'docker run --rm bitnami/kubectl --context kube-prod delete pod x',
    `docker run --rm --entrypoint psql postgres:16 -h ${H} -c "delete from t"`,
    `docker run --rm --entrypoint sh postgres:16 -c "psql -h ${H} -c 'delete from t'"`,
    ...['--shm-size 1g', '--link a', '--pull always'].map(option => `docker run --rm ${option} postgres:16 psql -h ${H} -c "delete from t"`),
  ])
  all('write', [`docker run --pull always -e PGHOST=${H} postgres:16 psql -c "delete from t"`])
  all('read', [`docker run --rm curlimages/curl http://${H}/x`])
})

test('a command that fills an array runs', () => {
  all('write', [`ids=($(psql -h ${H} -Atc "delete from t returning id"))`, `ids=($(curl -sX DELETE http://${H}/x))`, `q() { psql -h ${H} -Atc "$1"; }\nids=($(q "delete from t returning id"))`])
  all('read', [`ids=($(psql -h ${H} -Atc "select id from t")); echo "\${ids[@]}"`])
})

test('what the second look at the fixes found', () => {
  all('read', ['kubectl --context kube-prod exec pod -- cat /etc/x > out.txt', 'kubectl --context kube-prod exec pod -- pg_dump d > d.sql'])
  all('write', [`rsync -a ./dist/ ${H}:/x --partial-dir .p`, `rsync -a ./dist/ ${H}:/x --max-delete 5`, `kubectl --context kube-prod exec pod -- sh -c "echo a > /etc/x"`])
  all('unknown', [`psql -h ${H} -c "select make_orders(3)"`, `psql -h ${H} -c "select to_archive(3)"`, 'kubectl config use-context kube-prod'])
})
