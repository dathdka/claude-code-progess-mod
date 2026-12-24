import type { CouncilMember, CouncilPoint, CouncilRole, CouncilSeverity, CouncilVote } from '../types'

export type Ballot = { vote: CouncilVote; points: CouncilPoint[] }
type Said = CouncilPoint & { role: CouncilRole }
/** One row of the pane: its worst point, and what each member who raised it said. */
export type PointGroup = CouncilPoint & { said: Said[] }

const VOTES: readonly string[] = ['go', 'fix', 'stop']
export const SEVERITY_RANK: Readonly<Record<CouncilSeverity, number>> = { high: 0, medium: 1, low: 2 }
const MAX_POINTS = 4
const SENTENCE_MAX = 200
const PLACE_MAX = 80
/** Only the end of a long reply is read: the JSON comes last, and the mod runtime is slow on long strings. */
const REPLY_MAX = 20_000
/** Points are the same when they share this much of the shorter one's words, and at least this many. */
const SHARED_SHARE = 0.6
const SHARED_WORDS = 3
const SHORTEST_WORD = 2
/** Control characters and the marks that reorder text on screen. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g

export const cleanText = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** The outermost `{…}` stretches of a text, braces inside JSON strings not counted. */
function objectsIn(text: string): string[] {
  const found: string[] = []
  let depth = 0
  let from = 0
  let isQuoted = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (isQuoted) {
      if (char === '\\') i += 1
      else if (char === '"') isQuoted = false
    } else if (char === '"' && depth > 0) isQuoted = true
    else if (char === '{') {
      if (depth === 0) from = i
      depth += 1
    } else if (char === '}' && depth > 0) {
      depth -= 1
      if (depth === 0) found.push(text.slice(from, i + 1))
    }
  }

  return found
}

function readPoint(raw: unknown): CouncilPoint[] {
  const { severity, text, place } = (raw ?? {}) as Record<string, unknown>
  const sentence = cleanText(text, SENTENCE_MAX)
  if (sentence === '' || typeof severity !== 'string' || !Object.hasOwn(SEVERITY_RANK, severity)) return []

  return [{ severity: severity as CouncilSeverity, text: sentence, place: cleanText(place, PLACE_MAX) }]
}

function ballotOf(json: string): Ballot | undefined {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return undefined // not JSON: the caller tries the next stretch
  }
  const { vote, points } = (value ?? {}) as Record<string, unknown>
  if (typeof vote !== 'string' || !VOTES.includes(vote) || !Array.isArray(points)) return undefined
  const read = points.flatMap(readPoint).sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
  // a yes beside a serious point would hide it
  const isSerious = read.some(p => p.severity !== 'low')

  return { vote: vote === 'go' && isSerious ? 'fix' : (vote as CouncilVote), points: read.slice(0, MAX_POINTS) }
}

/** A member's reply as a ballot; undefined when it is not the JSON asked for. The last such object wins. */
export function parseBallot(reply: string): Ballot | undefined {
  const text = reply.slice(-REPLY_MAX)
  const whole = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  for (const json of [...objectsIn(text).reverse(), whole]) {
    const ballot = ballotOf(json)
    if (ballot !== undefined) return ballot
  }

  return undefined
}

const placeKey = (place: string): string => place.toLowerCase().replace(/[\s.,;:]+$/, '').trim()
const wordsOf = (text: string): Set<string> => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > SHORTEST_WORD))

/** Whether two points speak of one thing: the same place, or mostly the same words. */
function isSame(a: CouncilPoint, b: CouncilPoint): boolean {
  if (placeKey(a.place) !== '' && placeKey(a.place) === placeKey(b.place)) return true
  const words = wordsOf(a.text)
  const other = wordsOf(b.text)
  const shared = [...words].filter(w => other.has(w)).length

  return shared >= SHARED_WORDS && shared >= SHARED_SHARE * Math.min(words.size, other.size)
}

/** The worst point of a cluster speaks for it. */
function asGroup(cluster: readonly Said[]): PointGroup {
  const { severity, text, place } = cluster.reduce((worst, p) => (SEVERITY_RANK[p.severity] < SEVERITY_RANK[worst.severity] ? p : worst))

  return { severity, text, place, said: [...cluster] }
}

/** All points, those of several members as one, the most widely raised and then the worst first. A point joins a group when it matches any point in it. */
export function groupPoints(members: readonly CouncilMember[]): PointGroup[] {
  let clusters: Said[][] = []
  for (const { role, points } of members) {
    for (const point of points) {
      const said = { ...point, role }
      const at = clusters.findIndex(c => c.every(p => p.role !== role) && c.some(p => isSame(p, point)))
      clusters = at < 0 ? [...clusters, [said]] : clusters.map((c, i) => (i === at ? [...c, said] : c))
    }
  }

  return clusters.map(asGroup).sort((a, b) => b.said.length - a.said.length || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
}
