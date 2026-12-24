/** What a piece of SQL or a database shell script does: change something (with the verb), only look, or not to be told. */
export type Effect = { action: 'write' | 'unknown' | 'read'; verb: string }

export const READ: Effect = { action: 'read', verb: '' }
export const UNKNOWN: Effect = { action: 'unknown', verb: '' }
export const write = (verb: string): Effect => ({ action: 'write', verb })

const RANK = { read: 0, unknown: 1, write: 2 } as const
/** The one that needs the user most. */
export const worst = (effects: readonly Effect[]): Effect => effects.reduce((a, b) => (RANK[b.action] > RANK[a.action] ? b : a), READ)

/** Comments and quoted text in one pass, so a quote inside a comment opens nothing. A backslash escapes only in E'…'. */
const HIDDEN = /--[^\n]*|\/\*[\s\S]*?\*\/|\b[eE]'(?:[^'\\]|\\.|'')*'|'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(\w*)\$[\s\S]*?\$\1\$/g
const WRITES = /^(insert|update|delete|truncate|drop|alter|create|grant|revoke|vacuum|reindex|cluster|refresh|call|do|lock|comment|merge|rename|replace|analyze|reassign|import|security|optimize)\b/
const READS = /^(select|with|values|table|show|set|reset|begin|start|commit|rollback|end|abort|savepoint|release|discard|declare|fetch|close|listen|unlisten|describe|desc|use|help|checkpoint|deallocate)\b/
const HIDDEN_WRITE = /\b(insert\s+into|delete\s+from|update\s+[\w.]+\s+(?:as\s+\w+\s+|\w+\s+)?set|merge\s+into)\b/
const SIDE_EFFECT = /\b(setval|nextval|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|dblink_exec)\s*\(/
const META_UNREAD = /^\\(i|ir|!|gexec)(\s|$)/

/** Words that may stand before a bracket without being a call: syntax and type names. */
const NOT_CALLS = new Set(
  'all and any array as bernoulli between bit bool boolean by case cast char character check conflict cube date decimal distinct do else end except exists explain extract filter float for from group grouping having ilike in inet int int4 int8 integer intersect interval into is join key lateral like limit materialized not numeric offset on or order over overlay partition position precision primary recursive references returning row rollup select sets some substring table text then time timestamp timestamptz system treat trim union unique using uuid values varchar varying when where window with within'.split(' '),
)
/** Built-in functions that only look. The ones that act (pg_terminate_backend, setval, pg_advisory_*, pg_stat_reset, dblink, lo_*) stay out. */
const LOOKING = new RegExp(
  `^(${[
    'count|sum|avg|min|max|array_agg|string_agg|bool_and|bool_or|every|bit_and|bit_or|stddev\\w*|variance|var_\\w+|corr|covar_\\w+|regr_\\w+|percentile_\\w+|mode|xmlagg|xpath',
    'rank|dense_rank|row_number|ntile|lag|lead|first_value|last_value|nth_value|cume_dist|percent_rank',
    'length|char_length|character_length|octet_length|bit_length|lower|upper|initcap|concat|concat_ws|left|right|lpad|rpad|ltrim|rtrim|btrim|substr|replace|translate|split_part|strpos|starts_with|repeat|reverse|ascii|chr|md5|sha\\d+|encode|decode|quote_\\w+|format|string_to_\\w+|regexp_\\w+|to_(char|date|timestamp|number|json|jsonb|regclass|regtype|regproc|regrole|regnamespace|tsvector|tsquery|hex|ascii|days|base64|seconds)|convert\\w*|normalize|unaccent|similarity|word_similarity|levenshtein|soundex',
    'abs|ceil|ceiling|floor|round|trunc|mod|power|sqrt|cbrt|exp|ln|log|log10|sign|random|pi|div|width_bucket|degrees|radians|sin|cos|tan|asin|acos|atan|atan2',
    'now|age|date_(trunc|part|bin|format|add|sub|diff)|make_(date|time|timestamp|timestamptz|interval)|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday|justify_\\w+|isfinite|current_time|current_timestamp|localtime|localtimestamp|timezone|datediff|timestampdiff|curdate|curtime|sysdate|str_to_date|unix_timestamp|from_unixtime|year|month|day|hour|minute|second',
    'coalesce|nullif|greatest|least|ifnull|isnull|if|group_concat|find_in_set|locate|instr|lcase|ucase|inet_aton|num_nulls|num_nonnulls|hashtext|gen_random_uuid|uuid_generate_v4|host|masklen|network',
    'json_\\w+|jsonb_\\w+|row_to_json|array_\\w+|unnest|cardinality|generate_series|generate_subscripts|st_\\w+',
    'pg_size_\\w+|pg_get_\\w+|pg_stat_(?!reset|statements_reset|clear)\\w+|pg_\\w+_size|pg_typeof|pg_backend_pid|pg_blocking_pids|pg_is_\\w+|pg_postmaster_start_time|pg_conf_load_time|pg_current_wal_\\w+|pg_last_\\w+|pg_wal_lsn_diff|pg_\\w+_is_visible|pg_sleep|pg_encoding_to_char',
    'format_type|pg_has_role|enum_\\w+|current_setting|set_config|current_database|current_schema|current_schemas|version|inet_server_\\w+|inet_client_\\w+|has_\\w+|obj_description|col_description|currval|lastval',
  ].join('|')})$`,
)
const BEFORE_BRACKET = /([a-z_][\w$]*(?:\.[a-z_][\w$]*)*)\s*\(/g

/** Whether the name at `at` is a list of column names: after `as` or an alias's `)`, or a query named before its `as (`. */
function isColumnList(statement: string, at: number, open: number): boolean {
  const before = statement.slice(Math.max(0, at - 12), at).trimEnd()
  if (/(\bas|\))$/.test(before)) return true
  if (!/(\bwith|\brecursive|,)$/.test(before)) return false

  return /^\([^()]*\)\s*as\s*(not\s+)?(materialized\s*)?\(/.test(statement.slice(open))
}

/** Whether the statement calls something that is not known to only look. */
function callsUnknown(statement: string): boolean {
  return [...statement.matchAll(BEFORE_BRACKET)].some(found => {
    const name = (found[1] as string).replace(/^pg_catalog\./, '')
    if (NOT_CALLS.has(name) || LOOKING.test(name)) return false

    return !isColumnList(statement, found.index, found.index + found[0].length - 1)
  })
}

/** `copy (query) to` is what its query is; any other copy that names `from` loads rows. */
function copyEffect(statement: string): Effect {
  // a program on the server gets the rows, or gives them
  if (/\b(to|from)\s+program\b/.test(statement)) return write('COPY')
  const rest = statement.replace(/^\\?copy\s*/, '')
  if (!rest.startsWith('(')) return /\bfrom\b/.test(rest) ? write('COPY') : READ
  let open = 0
  const end = [...rest].findIndex(c => (open += c === '(' ? 1 : c === ')' ? -1 : 0) === 0)

  return statementEffect(rest.slice(1, end < 0 ? rest.length : end).trim())
}

function statementEffect(statement: string): Effect {
  if (statement.startsWith('\\copy')) return copyEffect(statement)
  if (statement.startsWith('\\')) return META_UNREAD.test(statement) ? UNKNOWN : READ
  const explained = /^explain\b\s*(\([^)]*\)|(?:analy[sz]e\s+|verbose\s+)*)\s*/.exec(statement)
  if (explained !== null) return /analy[sz]e/.test(explained[1] ?? '') ? statementEffect(statement.slice(explained[0].length)) : READ
  if (statement.startsWith('copy')) return copyEffect(statement)
  if (/^create\s+(or\s+replace\s+)?(temp|temporary)\s/.test(statement)) return READ
  const verb = WRITES.exec(statement)?.[1]
  if (verb !== undefined) return write(verb.toUpperCase())
  if (!READS.test(statement)) return UNKNOWN
  const inner = HIDDEN_WRITE.exec(statement)?.[1]
  if (inner !== undefined) return write((inner.split(/\s/)[0] as string).toUpperCase())
  if (SIDE_EFFECT.test(statement)) return write('FUNCTION')

  if (/^(select|with)\b[\s\S]*\binto\b/.test(statement)) return write('SELECT INTO')

  return callsUnknown(statement) ? UNKNOWN : READ
}

/** A psql meta command takes its own line; the statements around it are split on `;`. */
export function sqlEffect(sql: string): Effect {
  if (sql.trim() === '') return READ
  // a quoted name stays a name, or `update "T" set` would not read as an update
  const bare = sql.replace(HIDDEN, found => (found.startsWith('-') || found.startsWith('/') ? ' ' : found.startsWith('"') ? 'name' : "''"))
  const statements = bare
    .replace(/^\s*(\\.*)$/gm, ';$1;')
    .split(/;|\\g\b/)
    .map(s => s.trim().replace(/^\(+/, '').toLowerCase())
    .filter(s => s !== '' && s !== "''")
  // a statement that is only a variable or a substitution is SQL nobody can read here
  if (statements.length === 0) return UNKNOWN

  // \gexec runs whatever the query returns
  return worst([...statements.map(statementEffect), ...(/\\gexec\b/i.test(bare) ? [UNKNOWN] : [])])
}

const MONGO_COMMAND = /\.(runCommand|adminCommand)\s*\(/
const MONGO_WRITE = /\.(findAndModify|insert\w*|update\w*|delete\w*|remove|drop\w*|create\w*|rename\w*|replaceOne|findOneAnd\w+|bulkWrite|save|shutdownServer|killOp)\s*\(|\$(out|merge)\b/
const MONGO_READ = /\.(find\w*|count\w*|estimatedDocumentCount|aggregate|distinct|stats|explain|getIndexes|getCollection\w*|serverStatus|currentOp)\b|\bshow\s+\w+/

export function mongoEffect(script: string): Effect {
  const verb = MONGO_WRITE.exec(script)
  if (verb !== null) return write(verb[2] === undefined ? (verb[1] as string).replace(/^(?!findAndModify)([a-z]+)[A-Z]\w*$/, '$1') : 'aggregate out')
  // a command object may hold anything
  if (MONGO_COMMAND.test(script)) return UNKNOWN

  return MONGO_READ.test(script) ? READ : UNKNOWN
}
