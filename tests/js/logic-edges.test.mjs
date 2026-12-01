// A zone whose clocks go forward AT midnight (the day of 2026-09-06 starts at 01:00): set before anything reads a Date.
process.env.TZ = 'America/Santiago'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import { test } from 'node:test'
import * as AP from '../../src/core/approvals.js'

const { SESSIONS_MAX, approvalsReducer, emptyApprovals, normalizeRequest, sessionsToRead } = AP
const requestIdOf = (...a) => AP.requestIdOf(...a)
import { shortAge } from '../../src/core/decisions.js'
import { toPartial } from '../../src/core/history.js'
import { formatSpan } from '../../src/core/hud.js'
import { toBoard } from '../../src/core/office.js'
import { byProgress } from '../../src/core/panel.js'
import { deskState } from '../../src/core/roster.js'
import { dayRanges } from '../../src/core/usage.js'

const src = f => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8')

// 1. durations
test('a span just under an hour reads 59 min or 1 h 00, never « 60 min »', () => {
  for (const ms of [3_569_000, 3_570_000, 3_599_000, 3_599_999]) {
    assert.doesNotMatch(formatSpan(ms), /^60 min/, `formatSpan(${ms}) = ${formatSpan(ms)}`)
    assert.doesNotMatch(shortAge(ms), /^60 min/, `shortAge(${ms}) = ${shortAge(ms)}`)
  }
  assert.equal(formatSpan(3_569_000), '59 min')
  assert.equal(formatSpan(3_570_000), '1 h 00')
  assert.equal(shortAge(3_569_000), '59 min')
  assert.equal(shortAge(3_599_000), '1 h')
  assert.equal(shortAge(29_000), '1 min')
  assert.equal(shortAge(86_399_000), '1 d 0 h')
  assert.equal(shortAge(90_000_000), '1 d 1 h')
  assert.equal(shortAge(7_200_000), '2 h')
})

// 2. days
test('dayRanges: on the day the clocks go forward at midnight, every past day still starts at its midnight and no instant falls between two bars', () => {
  const now = Date.UTC(2026, 8, 6, 15)   // 2026-09-06 noon in Santiago: today has no midnight
  const days = dayRanges(now, 4)
  for (let i = 1; i < days.length; i += 1) assert.equal(days[i].fromMs - days[i - 1].toMs, 0, `gap before day ${i}`)
  assert.deepEqual(days.map(d => new Date(d.fromMs).getDate()), [3, 4, 5, 6])
  for (const d of days.filter(x => x.past)) assert.equal(new Date(d.fromMs).getHours(), 0, `a past day starts at 0 h: ${new Date(d.fromMs)}`)
  assert.equal(days.at(-1).toMs, now)
  // the 5th ends where the 6th starts, at 01:00 (the first instant of the 6th)
  assert.equal(new Date(days[2].toMs).getHours(), 1)
  assert.equal((days[2].toMs - days[2].fromMs) / 3_600_000, 24, 'the 5th is a whole 24 h day')
})

// 3. a clock set back
test('deskState: a last activity in the future is not « working »', () => {
  const now = Date.UTC(2026, 11, 1, 12)
  assert.notEqual(deskState({ hasSessionFields: true, workerSession: { lastActiveMs: now + 3_600_000 }, lastSession: null }, now), 'working')
  assert.notEqual(deskState({ hasSessionFields: true, workerSession: null, lastSession: { lastActiveMs: now + 3_600_000 } }, now), 'active')
  assert.equal(deskState({ hasSessionFields: true, workerSession: { lastActiveMs: now - 60_000 }, lastSession: null }, now), 'working')
  assert.equal(deskState({ hasSessionFields: true, workerSession: null, lastSession: { lastActiveMs: now - 60_000 } }, now), 'active')
})

// 4. statuses from the server
test('a status named like a member of Object is counted and sorted as any other', () => {
  const b = toBoard({ slug: 'x', tasks: ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'done', 'done'].map((status, i) => ({ id: String(i), status })) })
  assert.equal(b.counts.done, 2)
  assert.equal(b.counts.constructor, 1)
  assert.equal(b.counts.toString, 1)
  assert.equal(b.counts.hasOwnProperty, 1)
  assert.equal(Object.keys(b.counts).length, 5)
  const order = byProgress([{ id: 'a', status: 'todo' }, { id: 'b', status: 'constructor' }, { id: 'c', status: 'done' }, { id: 'd', status: 'toString' }]).map(q => q.id)
  assert.deepEqual(order, ['c', 'a', 'b', 'd'])
})

// 5. partial
test('toPartial: two unknown reasons of one source are one entry', () => {
  const out = toPartial([{ source: 'kanban:alpha', reason: 'weird' }, { source: 'kanban:alpha', reason: 'odd' }, { source: 'kanban:alpha', reason: 'unreadable' }, { source: 'kanban:alpha', reason: 'locked' }])
  assert.deepEqual(out, [{ source: 'kanban:alpha', reason: 'unreadable' }, { source: 'kanban:alpha', reason: 'locked' }])
})

// 6. one rule for a request id
test('requestIdOf: the store and the re-read read the id by one rule (trimmed, request_id else prompt_id)', () => {
  assert.equal(requestIdOf({ request_id: ' req-1 ' }), 'req-1')
  assert.equal(requestIdOf({ request_id: '', prompt_id: 'p-1' }), 'p-1')
  assert.equal(requestIdOf({ request_id: '   ', prompt_id: ' p-2 ' }), 'p-2')
  assert.equal(requestIdOf({}), '')
  for (const row of [{ request_id: ' req-00001 ', command: 'ls' }, { request_id: '', prompt_id: 'prompt-0001', command: 'ls' }]) {
    assert.equal(normalizeRequest(row, { sessionId: 's' }).requestId, requestIdOf(row))
  }
})

const STUB = 'export const host = { request: (m, p) => globalThis.__ocHost(m, p) }; export const useQuery = () => ({}); export const useQueryClient = () => null'
const REACT = 'export const useEffect = () => {}; export const useState = v => [v, () => {}]'
const url = s => `data:text/javascript,${encodeURIComponent(s)}`
register(url(`const M = { '@hermes/plugin-sdk': ${JSON.stringify(url(STUB))}, react: ${JSON.stringify(url(REACT))} }
export async function resolve(s, c, next) { return M[s] ? { url: M[s], shortCircuit: true } : next(s, c) }`))
const { isGone, resetApprovals, dispatchApprovals } = await import('../../src/data/approvals.js')

test('isGone: a request that is still pending is not « gone » when its id is padded or comes as prompt_id', async () => {
  for (const row of [{ request_id: ' req-00001 ', command: 'ls' }, { request_id: '', prompt_id: 'prompt-0001', command: 'ls' }]) {
    resetApprovals()
    globalThis.__ocHost = async m => (m === 'approval.pending' ? { approvals: [row] } : null)
    const order = { sessionId: 'sess-A', requestId: requestIdOf(row), agent: '' }
    assert.equal(await isGone(order), false, JSON.stringify(row))
    globalThis.__ocHost = async m => (m === 'approval.pending' ? { approvals: [] } : null)
    assert.equal(await isGone(order), true)
  }
})

test('the settled event reads the id by the same rule', () => {
  const src_ = src('data/approvals.js')
  assert.match(src_, /requestId: requestIdOf\(p\)/)
  assert.ok(typeof dispatchApprovals === 'function')
})

// 7. sessions beyond the bound
test('sessionsToRead: more sessions than the bound are all read within a few rounds', () => {
  let s = emptyApprovals()
  for (let i = 0; i < 12; i += 1) s = approvalsReducer(s, { type: 'received', raw: { request_id: `req-000${i}x`, command: 'ls' }, sessionId: `sess-${i}`, profile: 'p', nowMs: i })
  const waiting = ['sess-new-waiting']
  const seen = new Set()
  for (let round = 0; round < 3; round += 1) {
    const read = sessionsToRead(s, waiting, round)
    assert.ok(read.length <= SESSIONS_MAX)
    assert.equal(new Set(read.map(r => r.sessionId)).size, read.length, 'no session twice in a round')
    for (const r of read) seen.add(r.sessionId)
  }
  assert.equal(seen.size, 13, [...seen].join(','))
  assert.deepEqual(sessionsToRead(s, waiting).map(r => r.sessionId), sessionsToRead(s, waiting, 0).map(r => r.sessionId), 'round 0 is the first slice')
  // at or under the bound: all of them, in the same order, whatever the round
  const small = sessionsToRead(approvalsReducer(emptyApprovals(), { type: 'received', raw: { request_id: 'req-0001x', command: 'ls' }, sessionId: 'a', nowMs: 1 }), ['b'], 7)
  assert.deepEqual(small.map(r => r.sessionId), ['a', 'b'])
})

// 8. keys of lists
test('list keys: the lists that can repeat a row carry the position in their key', () => {
  const revise = src('ui/ReviseBox.jsx')
  assert.match(revise, /rev\.changes\.map\(\(c, i\) => <li key=\{`\$\{i\}:\$\{c\}`\}/)
  const campaign = src('ui/CampaignAssist.jsx')
  assert.match(campaign, /v\.findings\.map\(\(f, i\) => \(\s*<li key=\{`\$\{i\}:\$\{f\.ref\}:\$\{f\.kind\}:\$\{f\.text\}`\}/)
  const usage = src('ui/UsageDialog.jsx')
  assert.match(usage, /quota\.groups\.map\(\(g, gi\) => \(\s*<div key=\{`\$\{gi\}:/)
  assert.match(usage, /g\.windows\.map\(\(w, wi\) => \(\s*<div key=\{`\$\{wi\}:\$\{w\.label\}`\}/)
})
