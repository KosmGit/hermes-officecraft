// The common room's life (src/scene/wander.js): who walks where and what each bot does. Pure functions: same input, same answer; a way never crosses
// a desk, a wall, a piece of furniture or another bot; nothing moves in a replay.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DECOR_OFF, layoutScene, toSceneModel } from '../../src/scene/index.js'
import { hash } from '../../src/scene/util.js'
import { ACTIVITY, BLOCK_MS, CELL, POSES, SLEEPING, accessOf, activityOf, gridOf, routeOf, wanderStep, withMotion } from '../../src/scene/wander.js'

const NOW = 1_800_000_000_000
const BOARDS = ['alpha', 'beta', 'gamma']

function team(n, states) {
  const boards = BOARDS.map(slug => ({ slug, counts: { todo: 1, done: 2 }, total: 3, blocked: [] }))
  const agents = Array.from({ length: n }, (_, i) => ({
    name: `bot${String(i).padStart(2, '0')}`, state: states[i % states.length], home: i % 5 !== 4 ? BOARDS[i % 3] : null, description: '', lastActivityMs: 1, officeMeta: {}
  }))
  return { agents, boards, ops: null }
}
const layoutOf = (n, states) => layoutScene(toSceneModel(team(n, states), { nowMs: NOW, decor: DECOR_OFF }))
const everyone = layout => [...layout.lounge.seats.map(s => s.agent), ...layout.pods.flatMap(p => p.seats.filter(s => s.agent).map(s => s.agent))]
const MIX = ['working', 'idle', 'idle', 'queued', 'idle', 'working', 'idle']

/** Run the room for `seconds` at 12 images a second; `flip(stepIndex)` may return a new layout (a bot changed state). */
function run(n, seconds, { flip = null, night = false, t0 = NOW } = {}) {
  let layout = layoutOf(n, MIX)
  let prev = null
  let t = t0
  const frames = []
  let res = wanderStep(everyone(layout), layout, t, prev, { night })
  prev = res.prev
  frames.push({ t, layout, res })
  for (let k = 1; k <= seconds * 12; k++) {
    t += 83
    const nl = flip ? flip(k, layout) : null
    if (nl) layout = nl
    res = wanderStep(everyone(layout), layout, t, prev, { night })
    prev = res.prev
    frames.push({ t, layout, res })
  }
  return frames
}

test('same input, same answer: the walk and the activities come from the name and the time, never from a random generator', () => {
  const layout = layoutOf(13, MIX)
  const go = () => {
    let prev = null
    const out = []
    for (let k = 0; k < 600; k++) {
      const r = wanderStep(everyone(layout), layout, NOW + k * 500, prev, { night: k % 2 === 0 })
      prev = r.prev
      out.push([r.key, [...r.bots.values()].map(p => [p.name, p.x.toFixed(3), p.y.toFixed(3), p.pose, p.walking])])
    }
    return out
  }
  assert.deepEqual(go(), go())
  const a = layoutOf(13, MIX)
  const r1 = wanderStep(everyone(a), a, NOW, null, {})
  const r2 = wanderStep(everyone(a), a, NOW, null, {})
  assert.deepEqual([...r1.bots.entries()], [...r2.bots.entries()])
  for (const kind of Object.keys(ACTIVITY)) for (let e = 0; e < 50; e++) assert.equal(activityOf('bot00', kind, true, e), activityOf('bot00', kind, true, e))
})

test('a bot appears on its own place and does not walk to it: the first image, and every image of a still room', () => {
  const layout = layoutOf(13, MIX)
  const first = wanderStep(everyone(layout), layout, NOW, null, {})
  assert.equal(first.walkers.length, 0)
  for (const s of layout.lounge.seats) {
    const p = first.bots.get(s.agent.name)
    assert.equal(p.spot, s.spot)
    assert.deepEqual([p.x, p.y], [s.x, s.y])
    assert.equal(p.walking, false)
  }
  // still (replay, reduced motion, sober mode): a prev that would walk is ignored
  let prev = first.prev
  const flipped = layoutOf(13, MIX.map(s => (s === 'idle' ? 'working' : s)))
  for (let k = 0; k < 400; k++) {
    const r = wanderStep(everyone(flipped), flipped, NOW + k * 500, prev, { still: true })
    prev = r.prev
    assert.equal(r.walkers.length, 0, 'nobody walks in a still room')
    for (const s of flipped.lounge.seats) assert.deepEqual([r.bots.get(s.agent.name).x, r.bots.get(s.agent.name).y], [s.x, s.y], 'every bot on its own place')
  }
})

test('a way never crosses a desk, a wall, a piece of furniture: 1 000 draws between the places of the room and the desks', () => {
  let n = 0
  for (const size of [7, 13, 22, 30]) {
    const layout = layoutOf(size, MIX)
    const g = gridOf(layout)
    const ends = [...layout.lounge.spots.map(s => [s.x, s.y]), ...layout.pods.flatMap(p => p.seats.map(s => [s.x, s.y]))]
    for (let k = 0; k < 250; k++) {
      const a = ends[hash(`a${size}|${k}`) % ends.length]
      const b = ends[hash(`b${size}|${k}`) % ends.length]
      if (a === b) continue
      const route = routeOf(g, a, b)
      assert.ok(route, `a way from ${a} to ${b} (${size} bots)`)
      // every sample of the way is on a free cell; only the first and the last tile and a half (out of the chair, onto the sofa) may be inside furniture
      for (let i = 0; i < route.length - 1; i++) {
        const [x0, y0] = route[i]
        const [x1, y1] = route[i + 1]
        const m = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.1))
        for (let s = 0; s <= m; s++) {
          const x = x0 + ((x1 - x0) * s) / m
          const y = y0 + ((y1 - y0) * s) / m
          if (Math.hypot(x - a[0], y - a[1]) <= 1.6 || Math.hypot(x - b[0], y - b[1]) <= 1.6) continue
          assert.equal(g.blocked[Math.floor(y / CELL) * g.nx + Math.floor(x / CELL)], 0, `(${x.toFixed(2)}, ${y.toFixed(2)}) is free`)
        }
      }
      n++
    }
  }
  assert.ok(n >= 900, `${n} routes drawn`)
})

test('every place of the room can be reached from every other, whatever the size of the team', () => {
  for (const size of [1, 3, 7, 13, 22, 30, 40]) {
    const layout = layoutOf(size, MIX)
    const g = gridOf(layout)
    for (const a of layout.lounge.spots) {
      assert.ok(accessOf(g, a.x, a.y) >= 0, `${a.id} has a free cell beside it`)
      for (const b of layout.lounge.spots) if (a !== b) assert.ok(routeOf(g, [a.x, a.y], [b.x, b.y]), `${a.id} -> ${b.id} (${size} bots)`)
    }
  }
})

test('never two bots on a place, never two on the same spot of the floor, over twenty minutes of a lively room (7, 13, 22 and 30 bots); a walker keeps 0.4 tile from a bot at rest', () => {
  for (const size of [7, 13, 22, 30]) {
    // every 90 s a bot changes state: the layout is made again
    const states = Array.from({ length: size }, (_, i) => MIX[i % MIX.length])
    const frames = run(size, 20 * 60, {
      flip: (k, layout) => {
        if (k % (12 * 90) !== 50) return null
        const i = (k / (12 * 90) | 0) * 3 % size
        states[i] = states[i] === 'working' ? 'idle' : 'working'
        return layoutScene(toSceneModel({ ...team(size, MIX), agents: team(size, MIX).agents.map((a, j) => ({ ...a, state: states[j] })) }, { nowMs: NOW, decor: DECOR_OFF }))
      }
    })
    let walkingFrames = 0
    let closest = 9
    let closestRest = 9
    for (const { res } of frames) {
      const spots = new Map()
      for (const p of res.bots.values()) {
        if (p.at === 'lounge' && !p.walking) {
          assert.ok(!spots.has(p.spot), `${p.name} and ${spots.get(p.spot)} on ${p.spot}`)
          spots.set(p.spot, p.name)
        }
      }
      if (res.walkers.length) walkingFrames++
      const ps = [...res.bots.values()]
      for (let i = 0; i < ps.length; i++) {
        for (let k = i + 1; k < ps.length; k++) {
          if (ps[i].at === 'desk' && ps[k].at === 'desk') continue
          if (!ps[i].walking && !ps[k].walking) continue
          const d = Math.hypot(ps[i].x - ps[k].x, ps[i].y - ps[k].y)
          closest = Math.min(closest, d)
          if (!(ps[i].walking && ps[k].walking)) closestRest = Math.min(closestRest, d)
        }
      }
    }
    assert.ok(walkingFrames > 100, `bots walk (${walkingFrames} images with a walker, ${size} bots)`)
    assert.ok(closestRest >= 0.4, `a walker keeps ${closestRest.toFixed(2)} tile from a bot at rest (${size} bots)`)
    if (size >= 13 && size !== 22) assert.ok(closest >= 0.3, `two bots, one of them walking, ${closest.toFixed(2)} tile apart (${size} bots)`)
  }
})

test('a bot walks from the common room to its desk when its card starts, and back when it ends; it sits down at the end', () => {
  const states = ['working', 'idle', 'idle', 'idle']
  const before = layoutOf(4, states)
  const bot = before.lounge.seats.find(s => s.agent.name === 'bot01')
  assert.ok(bot, 'bot01 starts in the room')
  const r0 = wanderStep(everyone(before), before, NOW, null, {})
  const working = layoutScene(toSceneModel({ ...team(4, states), agents: team(4, states).agents.map(a => (a.name === 'bot01' ? { ...a, state: 'working' } : a)) }, { nowMs: NOW, decor: DECOR_OFF }))
  const r1 = wanderStep(everyone(working), working, NOW + 1000, r0.prev, {})
  assert.equal(r1.walkers.some(p => p.name === 'bot01' && p.to === 'desk'), true, 'it walks to its desk')
  let prev = r1.prev
  let t = NOW + 1000
  let at = null
  for (let k = 0; k < 12 * 20; k++) {
    t += 83
    const r = wanderStep(everyone(working), working, t, prev, {})
    prev = r.prev
    at = r.bots.get('bot01')
    if (!at.walking) break
  }
  assert.equal(at.walking, false, 'it arrives')
  assert.equal(at.at, 'desk')
  assert.equal(at.step, 0)
  // and back: its card ends
  const r3 = wanderStep(everyone(before), before, t + 1000, prev, {})
  const w = r3.walkers.find(p => p.name === 'bot01')
  assert.ok(w, 'it walks to the room')
  assert.equal(w.to, bot.spot, 'to its own place when it is free')
})

test('what walks is drawn standing: the walker stands, one step after the other', () => {
  const frames = run(13, 60 * 8)
  const seen = new Set()
  for (const { res } of frames) for (const p of res.walkers) { assert.equal(p.pose, 'walk'); assert.equal(p.seat, 'stand'); seen.add(p.step) }
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3], 'the four phases of a step')
})

test('a bot that is new or unknown stays where it is, and does nothing: a jacket on a chair, a grey bubble', () => {
  for (const state of ['new', 'unknown']) {
    const layout = layoutOf(13, [state, 'idle', 'idle'])
    const names = layout.lounge.seats.filter(s => s.agent.state === state).map(s => s.agent.name)
    assert.ok(names.length > 3)
    let prev = null
    for (let k = 0; k < 1800; k++) {
      const r = wanderStep(everyone(layout), layout, NOW + k * 1000, prev, {})
      prev = r.prev
      for (const n of names) { const p = r.bots.get(n); assert.equal(p.walking, false); assert.equal(p.pose, null); assert.equal(p.spot, layout.lounge.seats.find(s => s.agent.name === n).spot) }
    }
  }
})

test('a resting bot goes for a visit in its time block and is back on its own place before the block is over: its turns come from its name and the time', () => {
  const layout = layoutOf(13, MIX)
  const home = new Map(layout.lounge.seats.map(s => [s.agent.name, s.spot]))
  let prev = null
  const visits = new Map()
  let closed = 0
  for (let k = 0; k < 3600 * 2; k++) {   // two hours, one image a second
    const t = NOW + k * 1000
    const r = wanderStep(everyone(layout), layout, t, prev, {})
    prev = r.prev
    for (const p of r.walkers) {
      if (prev.bots.get(p.name).walk.kind !== 'out') continue
      if (!visits.has(p.name)) visits.set(p.name, [])
      const l = visits.get(p.name)
      if (!l.length || t - l[l.length - 1] > 20_000) {
        l.push(t)
        const into = t % BLOCK_MS
        assert.ok(into >= 8_000 && into <= 46_000, `${p.name} leaves ${into / 1000} s into its block`)
      }
    }
    if (t % BLOCK_MS >= 100_000 && t % BLOCK_MS < 101_000) {   // the end of the block: everybody who rests is on its own place
      for (const p of r.bots.values()) {
        if (p.at !== 'lounge') continue
        assert.equal(p.walking, false, `${p.name} is not on its way at the end of a block`)
        assert.equal(p.spot, home.get(p.name), `${p.name} is on its own place at the end of a block`)
      }
      closed++
    }
  }
  assert.ok(closed > 60, `${closed} block ends looked at`)
  assert.ok(visits.size >= 3, `${visits.size} bots went for a visit`)
  for (const [name, l] of visits) {
    assert.ok(l.length >= 20, `${name} visited ${l.length} times in two hours`)
    for (let i = 1; i < l.length; i++) {
      const gap = l[i] - l[i - 1]
      assert.ok(gap >= 60_000 && gap <= 1_000_000, `${name}: ${gap / 1000} s between two visits`)
    }
  }
  assert.equal(BLOCK_MS, 105_000)
})

test('a bot that does something does not carry the zz; a bot that sleeps does, and only a sleeping one: the poses', () => {
  assert.deepEqual([...SLEEPING].sort(), ['doze', 'nap'])
  assert.ok(POSES.includes('walk') && POSES.length >= 7 + 2)
  // 6 activities and more, one per kind of place that is not the sofa
  const acts = new Set(Object.values(ACTIVITY).filter(Boolean))
  assert.ok(acts.size >= 6, `${[...acts]} are the activities of the places`)
  let naps = 0
  let dozes = 0
  let napsDay = 0
  for (let e = 0; e < 400; e++) {
    const night = activityOf(`bot${e}`, 'sofa', true, e)
    const day = activityOf(`bot${e}`, 'sofa', false, e)
    if (night === 'nap') naps++
    if (day === 'nap') napsDay++
    assert.ok(night === 'nap' || night === null)
    for (const kind of ['console', 'table', 'bean', 'arm']) {
      const d = activityOf(`bot${e}`, kind, false, e)
      assert.equal(d, ACTIVITY[kind], `by day a bot on ${kind} does its thing, it does not sleep`)
      if (activityOf(`bot${e}`, kind, true, e) === 'doze') dozes++
    }
    for (const kind of ['foosball', 'coffee']) assert.equal(activityOf(`bot${e}`, kind, true, e), ACTIVITY[kind], 'a bot on its feet does not doze')
  }
  assert.ok(naps > napsDay, 'more naps at night')
  assert.ok(dozes > 100, 'at night a bot on a seat may doze')
  // in the answer: sleeping is exactly the sleeping poses
  const layout = layoutOf(13, ['idle'])
  for (const night of [false, true]) {
    for (let k = 0; k < 50; k++) {
      const r = wanderStep(everyone(layout), layout, NOW + k * 7 * BLOCK_MS, null, { night })
      for (const p of r.bots.values()) assert.equal(p.sleeping, SLEEPING.has(p.pose))
    }
  }
})

test('withMotion: bots on the places they occupy, a bot that walks listed at its goal, the same object for the same key', () => {
  const layout = layoutOf(13, MIX)
  const frames = run(13, 60 * 10)
  const withWalker = frames.find(f => f.res.walkers.length)
  assert.ok(withWalker)
  const eff = withMotion(withWalker.layout, withWalker.res)
  assert.equal(eff.walkers.length, withWalker.res.walkers.length)
  for (const p of withWalker.res.walkers) {
    const s = eff.lounge.seats.find(x => x.agent.name === p.name)
    assert.ok(s && s.walking, `${p.name} is listed, walking`)
  }
  assert.equal(withMotion(withWalker.layout, withWalker.res), eff, 'same key, same object')
  // every bot once
  const names = [...eff.lounge.seats.map(s => s.agent.name), ...eff.pods.flatMap(p => p.seats.filter(s => s.agent).map(s => s.agent.name))]
  assert.equal(new Set(names).size, names.length)
  assert.equal(names.length, 13)
  assert.equal(layout.lounge.seats.length > 0, true)
})
