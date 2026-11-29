// The common room drawn: a walker is a bot on its legs, a replay and the classic drawing show nobody walking, and a frame with walkers costs no more
// than the scene's budget. The page's rules (live only, never hidden, never reduced, never sober) are read in OfficeScene's source.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { DECOR_OFF, buildBase, drawScene, layoutScene, toSceneModel, wanderStep, withMotion } from '../../src/scene/index.js'

const NOW = 1_800_000_000_000
const BOARDS = ['alpha', 'beta', 'gamma']
const MIX = ['working', 'idle', 'idle', 'queued', 'idle', 'working', 'idle', 'idle']

function scene(n, extra = {}) {
  const boards = BOARDS.map(slug => ({ slug, counts: { todo: 1, done: 2 }, total: 3, blocked: [] }))
  const agents = Array.from({ length: n }, (_, i) => ({ name: `bot${String(i).padStart(2, '0')}`, state: MIX[i % MIX.length], home: i % 5 !== 4 ? BOARDS[i % 3] : null, description: '', lastActivityMs: 1, officeMeta: {} }))
  const model = toSceneModel({ agents, boards, ops: null }, { nowMs: NOW, decor: DECOR_OFF, ...extra })
  model.markers = false
  const layout = layoutScene(model)
  return { model, layout, base: buildBase(layout, model) }
}
const sum = px => { let h = 0; for (let i = 0; i < px.d.length; i += 53) h = (h * 31 + px.d[i]) >>> 0; return h }

/** The first instant (12 images a second) when at least `min` bots walk. */
function whenWalking(s, min, minutes = 30) {
  let prev = null
  for (let t = NOW; t < NOW + minutes * 60_000; t += 83) {
    const res = wanderStep(s.model.agents, s.layout, t, prev, {})
    prev = res.prev
    if (res.walkers.length >= min) return res
  }
  return null
}

test('a walker is drawn: the scene differs from the one at rest, and the walker is not drawn twice', () => {
  const s = scene(13)
  const res = whenWalking(s, 1)
  assert.ok(res, 'somebody walks within half an hour')
  const eff = withMotion(s.layout, res)
  const moving = sum(drawScene(eff, s.base, s.model, 3))
  const resting = sum(drawScene(s.layout, s.base, s.model, 3))
  assert.notEqual(moving, resting)
  // a walker is off its seat: the seat list the drawing walks has one bot fewer per walker
  assert.equal(eff.lounge.seats.filter(x => x.walking).length >= res.walkers.length, true)
  assert.deepEqual(res.walkers.map(w => w.pose || 'walk').every(p => p === 'walk'), true)
})

test('the same image twice: the same bytes (a step is a function of the clock)', () => {
  const s = scene(13)
  const res = whenWalking(s, 1)
  const eff = withMotion(s.layout, res)
  assert.equal(sum(drawScene(eff, s.base, s.model, 5)), sum(drawScene(eff, s.base, s.model, 5)))
})

test('classic: the planner has nobody to move, and the drawing is the one it was', () => {
  const classic = scene(13, { classic: true })
  const res = wanderStep(classic.model.agents, classic.layout, NOW + 600_000, null, {})
  assert.equal(res.walkers.length, 0)
  assert.equal(sum(drawScene(withMotion(classic.layout, res), classic.base, classic.model, 3)), sum(drawScene(classic.layout, classic.base, classic.model, 3)))
})

test('a frame with walkers costs no more than the scene budget (30 bots, the most that walk at once)', () => {
  const s = scene(30)
  const res = whenWalking(s, 4, 60)
  assert.ok(res, 'at least four bots walk at once within an hour')
  const eff = withMotion(s.layout, res)
  drawScene(eff, s.base, s.model, 0, { reuse: true })
  const one = f => { const t0 = performance.now(); drawScene(eff, s.base, s.model, f, { reuse: true }); return performance.now() - t0 }
  const ms = Array.from({ length: 24 }, (_, f) => one(f)).sort((p, q) => p - q)
  const med = ms[12]
  // and the step of the planner itself
  let prev = null
  const t0 = performance.now()
  for (let k = 0; k < 120; k++) { const r = wanderStep(s.model.agents, s.layout, NOW + k * 83, prev, {}); prev = r.prev }
  const stepMs = (performance.now() - t0) / 120
  console.log(`# ${res.walkers.length} walkers: drawScene median ${med.toFixed(1)} ms, wanderStep ${stepMs.toFixed(2)} ms`)
  assert.ok(med < 60, `drawScene ${med} ms`)
  assert.ok(stepMs < 8, `wanderStep ${stepMs} ms`)
})

test('the page: the room walks live only, never hidden, never reduced, never sober, never classic; a timer looks once a second', () => {
  const src = readFileSync(new URL('../../src/ui/OfficeScene.jsx', import.meta.url), 'utf8')
  assert.match(src, /const roaming = asScene && !reduced && visible && !model\.classic && !model\.decor\?\.sober/)
  assert.match(src, /setInterval\(look, 1000\)/)
  assert.match(src, /needsAnimation\(model\) \|\| \(roaming && walkers !== ''\)/)
  const page = readFileSync(new URL('../../src/ui/OfficePage.jsx', import.meta.url), 'utf8')
  assert.match(page, /motion=\{replayOn \? 'reduced' : motionPref\}/)
})
