// The chair of a desk whose bot is in the common room is pulled back from the desk and sticks out of the island's box: the planner keeps the
// agents' ways clear of it (a box for each chair, a step out of the seat sideways).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CHAIR_PULL } from '../../src/scene/constants.js'
import { alongRoute, obstacles, pulledChairBox } from '../../src/scene/wander.js'
import { DECOR_OFF, layoutScene, roomStep, toSceneModel } from '../../src/scene/index.js'
import { NOW0, sceneOf } from './helpers/walker-depth.mjs'

const MIXS = ['working', 'idle', 'idle', 'queued', 'idle', 'working', 'idle', 'idle', 'new', 'idle']
const flipped = i => ({ working: 'idle', idle: 'working' }[MIXS[i % MIXS.length]] || MIXS[i % MIXS.length])
const ownerSeats = layout => layout.pods.flatMap(p => p.seats.filter(s => s.owner).map(s => ({ p, s })))

test('the planner has a box for the chair of every desk that has an owner, where draw.js pulls it', () => {
  const { layout } = sceneOf(3, 15)
  const seats = ownerSeats(layout)
  assert.ok(seats.length >= 10)
  assert.equal(CHAIR_PULL, 0.34, 'the chair is pulled back by a third of a tile')
  const boxes = obstacles(layout)
  for (const { s } of seats) {
    const b = pulledChairBox(s)
    const cy = s.y + (s.row ? CHAIR_PULL : -CHAIR_PULL)
    // the seat of the chair (0.56 wide and deep) is inside the box, and so is its back (the thin slab behind the seat, seen from the desk)
    assert.ok(b[0] <= s.x - 0.28 + 1e-9 && b[2] >= s.x + 0.28 - 1e-9 && b[1] <= cy - 0.28 + 1e-9 && b[3] >= cy + 0.28 - 1e-9, `the seat is in the box of ${s.owner.name}`)
    assert.ok(s.row ? b[3] >= cy + 0.34 - 1e-9 : b[1] <= cy - 0.34 + 1e-9, 'the back of the chair is in the box')
    assert.ok(boxes.some(o => o[0] <= b[0] && o[2] >= b[2] && o[1] <= b[1] && o[3] >= b[3]), `the planner keeps clear of the chair of ${s.owner.name}`)
  }
  // a desk nobody owns has no chair to keep clear of
  const empty = layout.pods.flatMap(p => p.seats).filter(s => !s.owner)
  for (const s of empty) assert.ok(!boxes.some(o => Math.abs(o[0] - (s.x - 0.38)) < 1e-9 && o[2] - o[0] < 1), 'no box for a desk without an owner')
})

/** Every route the planner produces over `seconds`, the presence of the bots flipping at `flip` s. */
function routesOf(a, b, seconds, flip, from = 0) {
  const routes = []
  const seen = new Set()
  let st = null
  let s = a
  for (let t = 0; t <= seconds; t += 0.5) {
    if (t >= flip) s = b
    const r = roomStep(st, { agents: s.model.agents, layout: s.layout, nowMs: NOW0 + from + t * 1000, night: false, season: null })
    st = r.state
    for (const w of r.res.walkers) {
      const walk = r.state.prev.bots.get(w.name).walk
      const key = `${w.name}|${walk.start}`
      if (!seen.has(key)) { seen.add(key); routes.push({ name: w.name, walk, layout: s.layout }) }
    }
  }
  return routes
}

test('nobody walks through a pulled chair: not on the way, not when stepping out of its own seat or sitting down to it', () => {
  const a = sceneOf(3, 15)
  const b = sceneOf(3, 15, { states: flipped })
  const routes = routesOf(a, b, 150, 115)
  assert.ok(routes.length >= 15, `routes: ${routes.length}`)
  let deskWalks = 0
  let samples = 0
  for (const { walk, layout, name } of routes) {
    const chairs = ownerSeats(layout).map(({ s }) => pulledChairBox(s))
    if (walk.to === 'desk' || walk.kind === 'seat') deskWalks++
    for (let d = 0; d <= walk.len + 1e-9; d += 0.05) {
      const q = alongRoute(walk, d)
      samples++
      const hit = chairs.find(c => q.x > c[0] + 0.01 && q.x < c[2] - 0.01 && q.y > c[1] + 0.01 && q.y < c[3] - 0.01)
      assert.ok(!hit, `${name} (${walk.kind}) at ${d.toFixed(2)} tiles: (${q.x.toFixed(2)}, ${q.y.toFixed(2)}) is in a chair`)
    }
  }
  assert.ok(deskWalks >= 4 && samples > 500, `walks from or to a desk: ${deskWalks}, samples: ${samples}`)
})

test('a bot steps out of its seat sideways, then goes straight to the aisle, and the same the other way round', () => {
  const a = sceneOf(3, 15)
  const b = sceneOf(3, 15, { states: flipped })
  const routes = routesOf(a, b, 150, 115)
  const seatOf = (layout, [x, y]) => ownerSeats(layout).find(({ s }) => Math.abs(s.x - x) < 1e-6 && Math.abs(s.y - y) < 1e-6)
  let from = 0
  let to = 0
  for (const { walk, layout } of routes) {
    const first = walk.pts[0]
    const last = walk.pts[walk.pts.length - 1]
    if (seatOf(layout, first)) { from++; assert.ok(Math.abs(walk.pts[1][1] - first[1]) < 1e-6 && walk.pts[1][0] < first[0], 'the first hop is sideways, to the left of the chair') }
    if (seatOf(layout, last)) { to++; const k = walk.pts[walk.pts.length - 2]; assert.ok(Math.abs(k[1] - last[1]) < 1e-6 && k[0] < last[0], 'the last hop is sideways') }
  }
  assert.ok(from >= 3 && to >= 3, `from desks: ${from}, to desks: ${to}`)
})


/** 6 projects, 30 bots; a bot in six has no project. The mix of states leaves several desks empty on the same row, and the way behind the row is often held by a walker. */
function crowd(flip) {
  const slugs = ['alpha', 'beta', 'gamma', 'delta', 'omega', 'sigma']
  const mix = ['idle', 'queued', 'idle', 'working', 'idle', 'idle', 'new', 'idle', 'working', 'queued', 'idle']
  const swap = st => ({ working: 'idle', idle: 'working' }[st] || st)
  const boards = slugs.map((slug, i) => ({ slug, counts: { todo: 1, done: 2 }, total: 3, blocked: i === 0 ? [{ id: 'x' }] : [] }))
  const agents = Array.from({ length: 30 }, (_, i) => ({ name: `agent${String(i).padStart(2, '0')}`, state: flip ? swap(mix[i % mix.length]) : mix[i % mix.length], home: i % 6 !== 5 ? slugs[i % 6] : null, description: '', lastActivityMs: 1, officeMeta: {} }))
  const model = toSceneModel({ agents, boards, ops: null }, { nowMs: NOW0 + 40_000, night: false, decor: DECOR_OFF })
  model.markers = false
  return { model, layout: layoutScene(model) }
}

test('a bot leaves its desk by the way behind the back row or the aisle before the front row, never across the desk (the way nearby is held by another walker)', () => {
  const a = crowd(false)
  const b = crowd(true)
  const routes = routesOf(a, b, 150, 115, 40_000)
  assert.ok(routes.length >= 30, `routes: ${routes.length}`)
  let fromDesk = 0
  for (const { walk, layout, name } of routes) {
    const desks = layout.pods.map(p => [p.x0, p.y0, p.x0 + p.w, p.y0 + 1.5])
    const chairs = ownerSeats(layout).map(({ s }) => pulledChairBox(s))
    if (ownerSeats(layout).some(({ s }) => Math.abs(s.x - walk.pts[0][0]) < 1e-6 && Math.abs(s.y - walk.pts[0][1]) < 1e-6)) fromDesk++
    for (let d = 0; d <= walk.len + 1e-9; d += 0.05) {
      const q = alongRoute(walk, d)
      assert.ok(!desks.some(k => q.x > k[0] + 0.05 && q.x < k[2] - 0.05 && q.y > k[1] + 0.05 && q.y < k[3] - 0.05), `${name} (${walk.kind}) at ${d.toFixed(2)} tiles: (${q.x.toFixed(2)}, ${q.y.toFixed(2)}) is in a desk`)
      assert.ok(!chairs.some(c => q.x > c[0] + 0.01 && q.x < c[2] - 0.01 && q.y > c[1] + 0.01 && q.y < c[3] - 0.01), `${name} at ${d.toFixed(2)} tiles is in a chair`)
    }
  }
  assert.ok(fromDesk >= 3, `walks from a desk: ${fromDesk}`)
})
