// What the page does with the common room (src/scene/room.js): the walk survives the layout being built again (every minute, and at every fact),
// a presence change is a walk, a change of geometry keeps what is still true. The sequence is the page's: one look a second, an image every 83 ms
// while somebody walks, a layout rebuilt every minute.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { DECOR_OFF, anchors, layoutScene, project, spriteBoxes, toSceneModel } from '../../src/scene/index.js'
import { carryOver, geometrySig, roomStep } from '../../src/scene/room.js'
import { BLOCK_MS, withMotion } from '../../src/scene/wander.js'

const NOW = 1_800_000_000_000
const BOARDS = ['alpha', 'beta', 'gamma']
const MIX = ['working', 'idle', 'idle', 'queued', 'idle', 'working', 'idle']

const botsOf = (n, state) => Array.from({ length: n }, (_, i) => ({
  name: `bot${String(i).padStart(2, '0')}`, state: state(i), home: i % 5 !== 4 ? BOARDS[i % 3] : null, description: '', lastActivityMs: 1, officeMeta: {}
}))
const sceneOf = (agents, nowMs) => {
  const boards = BOARDS.map(slug => ({ slug, counts: { todo: 1, done: 2 }, total: 3, blocked: [] }))
  const model = toSceneModel({ agents, boards, ops: null }, { nowMs, decor: DECOR_OFF })
  return { model, layout: layoutScene(model) }
}

/**
 * Run the page's cadence for `seconds`: the layout is made again at every minute and whenever `flips` changes a state; an image every 83 ms while
 * somebody walks, one look a second otherwise. `flips`: [{ at (s), name, state }]. Returns every sample.
 */
function pageRun({ n = 13, seconds = 600, flips = [], from = (i => MIX[i % MIX.length]) } = {}) {
  const state = new Map(botsOf(n, from).map(a => [a.name, a.state]))
  const agentsNow = () => botsOf(n, () => 'idle').map(a => ({ ...a, state: state.get(a.name) }))
  let scene = sceneOf(agentsNow(), NOW)
  let room = null
  const samples = []
  let walking = false
  let nextAt = 0
  let minute = 0
  for (let ms = 0; ms <= seconds * 1000; ms += 83) {
    if (ms < nextAt) continue
    nextAt = ms + (walking ? 0 : 1000)
    let changed = false
    for (const f of flips) if (f.at * 1000 <= ms && !f.done) { f.done = true; state.set(f.name, f.state); changed = true }
    if (changed || Math.floor(ms / 60_000) !== minute) { minute = Math.floor(ms / 60_000); scene = sceneOf(agentsNow(), NOW + ms) }   // a new layout object
    const out = roomStep(room, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW + ms, night: false })
    room = out.state
    walking = out.res.walkers.length > 0
    samples.push({ ms, out, layout: scene.layout })
  }
  return samples
}

/** The most a bot moves between two samples: more than that is a jump (speed is at most 8 tiles a second, and a sample a second apart is one that sees no walker). */
function jumps(samples) {
  let n = 0
  for (let i = 1; i < samples.length; i++) {
    const dt = (samples[i].ms - samples[i - 1].ms) / 1000
    for (const [name, p] of samples[i].out.res.bots) {
      const q = samples[i - 1].out.res.bots.get(name)
      if (q && Math.hypot(p.x - q.x, p.y - q.y) > Math.max(0.6, 8 * dt)) n++
    }
  }
  return n
}
const walksOf = samples => {
  const seen = new Set()
  for (const s of samples) for (const w of s.out.res.walkers) seen.add(`${w.name}>${w.to === 'desk' ? 'desk' : 'room'}@${Math.floor(s.ms / 1000)}`)
  const starts = []
  let last = null
  for (const s of samples) {
    const now = new Map(s.out.res.walkers.map(w => [w.name, w.to === 'desk' ? 'desk' : 'room']))
    for (const [name, to] of now) if (!last || last.get(name) !== to) starts.push({ name, to, ms: s.ms })
    last = now
  }
  return starts
}

test('the layout made again each minute does not reset the walk: nobody jumps, bots walk, in 10 minutes of a room of 13', () => {
  const samples = pageRun({ n: 13, seconds: 600 })
  assert.equal(jumps(samples), 0, 'nobody jumps between two images')
  const walks = walksOf(samples)
  assert.ok(walks.length >= 20, `${walks.length} walks in 10 minutes`)
  // the layout really was rebuilt along the way
  assert.ok(new Set(samples.map(s => s.layout)).size >= 10)
})

test('a bot whose card starts walks to its desk, and walks back to the room when it ends: in the page, through rebuilt layouts', () => {
  const flips = [{ at: 100, name: 'bot01', state: 'working' }, { at: 250, name: 'bot01', state: 'idle' }, { at: 330, name: 'bot03', state: 'idle' }]
  const samples = pageRun({ n: 13, seconds: 600, flips, from: i => (i === 3 ? 'working' : MIX[i % MIX.length]) })
  assert.equal(jumps(samples), 0)
  const walks = walksOf(samples)
  const toDesk = walks.filter(w => w.name === 'bot01' && w.to === 'desk')
  assert.ok(toDesk.length >= 1 && toDesk[0].ms >= 100_000 && toDesk[0].ms <= 103_000, `bot01 leaves for its desk right after its card starts (${JSON.stringify(toDesk)})`)
  const back = walks.filter(w => w.name === 'bot01' && w.to === 'room' && w.ms >= 250_000 && w.ms <= 254_000)
  assert.equal(back.length, 1, 'and walks to the room right after it ends')
  const third = walks.filter(w => w.name === 'bot03' && w.to === 'room' && w.ms >= 330_000 && w.ms <= 334_000)
  assert.equal(third.length, 1, 'another bot, from its desk to the room')
  // it ends seated at its desk
  const at = samples.find(s => s.ms === 160_000 || s.ms > 160_000).out.res.bots.get('bot01')
  assert.equal(at.at, 'desk')
  assert.equal(at.walking, false)
})

test('a walk in flight goes on when the layout is built again: same place at the next image, not the place of origin', () => {
  const agents = botsOf(13, i => MIX[i % MIX.length])
  let scene = sceneOf(agents, NOW)
  let out = roomStep(null, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW })
  let t = NOW
  // until somebody walks
  for (let k = 0; k < 4000 && !out.res.walkers.length; k++) { t += 250; out = roomStep(out.state, { agents: scene.model.agents, layout: scene.layout, nowMs: t }) }
  assert.ok(out.res.walkers.length, 'somebody walks')
  const w = out.res.walkers[0]
  const again = sceneOf(agents, NOW + 61_000)   // another object, the same room
  assert.notEqual(again.layout, scene.layout)
  const next = roomStep(out.state, { agents: again.model.agents, layout: again.layout, nowMs: t + 83 })
  const p = next.res.bots.get(w.name)
  assert.equal(p.walking, true, 'still walking')
  assert.ok(Math.hypot(p.x - w.x, p.y - w.y) < 0.5, 'a step further, not back at its seat')
  assert.equal(geometrySig(again.layout), geometrySig(scene.layout), 'the same geometry')
})

test('a team that changes keeps what is still true by name: a bot added or removed does not move the others', () => {
  const agents = botsOf(13, i => MIX[i % MIX.length])
  const a = sceneOf(agents, NOW)
  let out = roomStep(null, { agents: a.model.agents, layout: a.layout, nowMs: NOW })
  let t = NOW
  for (let k = 0; k < 4000 && out.res.walkers.length < 1; k++) { t += 250; out = roomStep(out.state, { agents: a.model.agents, layout: a.layout, nowMs: t }) }
  const w = out.res.walkers[0]
  const more = sceneOf([...agents, ...botsOf(14, () => 'idle').slice(13)], NOW)
  assert.notEqual(geometrySig(more.layout), geometrySig(a.layout), 'a bigger team makes another room')
  const next = roomStep(out.state, { agents: more.model.agents, layout: more.layout, nowMs: t + 83 })
  for (const [name, p] of out.res.bots) {
    if (name === w.name) continue
    const q = next.res.bots.get(name)
    if (!p.spot || !more.layout.lounge.spots.some(s => s.id === p.spot)) continue
    assert.equal(q.spot, p.spot, `${name} keeps its place`)
  }
  // the walker is on its goal, not lost
  assert.equal(next.res.bots.get(w.name).walking, false)
  // a place that is gone: the bot is on its own place of the room
  const kept = carryOver({ bots: new Map([['bot00', { at: 'lounge', spot: 'nowhere.9', block: 1 }]]) }, a.layout)
  assert.equal(kept.bots.has('bot00'), false)
})

test('the page goes through the glue: no direct call to the planner, the memory is the glue\'s', () => {
  const src = readFileSync(new URL('../../src/ui/OfficeScene.jsx', import.meta.url), 'utf8')
  assert.match(src, /roomStep\(r\.state, \{/)
  assert.doesNotMatch(src, /wanderStep\(/)
  assert.doesNotMatch(src, /r\.layout === cur\.layout \? r\.prev : null/)
})

// ---------- labels, hit boxes and zones follow the room as it stands (placed again when the room's key changes, never between two images) ----------

/** The page's way: the sprites and the anchors are those of the layout as it stood at the last change of the room's key. */
function labelGap(n, seconds) {
  const agents = botsOf(n, i => MIX[i % MIX.length])
  let scene = sceneOf(agents, NOW)
  let room = null
  let key = null
  let shown = null
  let worst = 0
  let late = 0
  let looked = 0
  let walking = false
  let nextAt = 0
  let minute = 0
  for (let ms = 0; ms <= seconds * 1000; ms += 83) {
    if (ms < nextAt) continue
    nextAt = ms + (walking ? 0 : 1000)
    if (Math.floor(ms / 60_000) !== minute) { minute = Math.floor(ms / 60_000); scene = sceneOf(agents, NOW + ms) }
    const out = roomStep(room, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW + ms })
    room = out.state
    walking = out.res.walkers.length > 0
    if (out.key !== key) { key = out.key; shown = { anchors: new Map(anchors(out.eff).map(a => [a.name, a])), boxes: new Map(spriteBoxes(out.eff, { art: true, marker: false }).map(b => [b.name, b])) } }
    for (const [name, p] of out.res.bots) {
      if (p.walking || p.at !== 'lounge') continue
      looked++
      const [sx, sy] = project(scene.layout, p.x, p.y, 7)
      const a = shown.anchors.get(name)
      const gap = Math.hypot(a.sx - sx, a.sy - sy)
      worst = Math.max(worst, gap)
      if (gap > 4) late++
    }
  }
  return { worst, late, looked }
}

test('the label and the box of a bot at rest are on its place now, after a tour: 7, 13 and 30 bots', () => {
  for (const n of [7, 13, 30]) {
    const { worst, late, looked } = labelGap(n, 900)
    assert.ok(looked > 1000, `${looked} bots at rest looked at (${n} bots)`)
    assert.equal(late, 0, `${n} bots: the label is never more than 4 px from its bot (worst ${worst.toFixed(1)} px)`)
  }
})

test('after a tour the anchor and the box of a bot at rest are not those of its place of origin', () => {
  const agents = botsOf(13, i => MIX[i % MIX.length])
  const scene = sceneOf(agents, NOW)
  let room = null
  let moved = null
  for (let ms = 0; ms < 20 * 60_000 && !moved; ms += 1000) {
    const out = roomStep(room, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW + ms })
    room = out.state
    for (const [name, p] of out.res.bots) {
      const home = scene.layout.lounge.seats.find(s => s.agent.name === name)
      if (home && p.at === 'lounge' && !p.walking && p.spot !== home.spot) { moved = { out, name, p, home } ; break }
    }
  }
  assert.ok(moved, 'somebody is away from its place of origin')
  const { out, name, p, home } = moved
  const a = anchors(out.eff).find(x => x.name === name)
  const [sx, sy] = project(scene.layout, p.x, p.y, 7)
  assert.ok(Math.hypot(a.sx - sx, a.sy - sy) < 0.5, 'its label hangs where it stands')
  const [hx, hy] = project(scene.layout, home.x, home.y, 7)
  assert.ok(Math.hypot(a.sx - hx, a.sy - hy) > 4, 'not where it sat')
  const box = spriteBoxes(out.eff, { art: true, marker: false }).find(b => b.name === name)
  const [bx, by] = project(scene.layout, p.x, p.y, p.z)
  assert.ok(bx >= box.x0 && bx <= box.x1 && by >= box.y0 && by <= box.y1, 'its click box is around its drawing')
  // and the layout as it is would put it on its place of origin: the page must not read it
  const old = spriteBoxes(scene.layout, { art: true, marker: false }).find(b => b.name === name)
  assert.ok(!(bx >= old.x0 && bx <= old.x1 && by >= old.y0 && by <= old.y1) || old.x0 !== box.x0)
})

test('the page places labels, boxes and zones on the room as it stands, and again only when its key changes', () => {
  const src = readFileSync(new URL('../../src/ui/OfficeScene.jsx', import.meta.url), 'utf8')
  assert.match(src, /anchors\(roomNow\)/)
  assert.match(src, /spriteBoxes\(roomNow, HUD_SPRITES\)/)
  assert.match(src, /hotspots\(roomNow, model\)/)
  assert.doesNotMatch(src, /anchors\(layout\)|spriteBoxes\(layout|hotspots\(layout/)
  assert.match(src, /if \(r\.shown !== out\.key\) \{ r\.shown = out\.key; setRoomKey\(out\.key\)[;}]/)
  assert.match(src, /const skey = `\$\{gkey\}\|\$\{roomKey\}`/)
})

// ---------- two windows, one room: what the room shows at an instant does not depend on when the page was opened, nor on how often it looked ----------

/**
 * A page open from `openMs` to `endMs` (ms after NOW): it looks every `lookMs` (at its own phase) and every `frameMs` while somebody walks, builds a layout every
 * minute of its own life, and is also asked at every instant of `at` (the instants the windows are compared at). Returns { at: Map ms -> bots, samples }.
 */
function openWindow({ n = 13, openMs, endMs, frameMs = 83, lookMs = 1000, phase = 0, at = [], night = false, agents = null }) {
  const list = agents || botsOf(n, i => MIX[i % MIX.length])
  const compare = new Set(at)
  const seen = new Map()
  const samples = []
  let scene = null
  let room = null
  let minute = -1
  let nextLook = openMs
  let walking = false
  const times = new Set([...at.filter(t => t >= openMs && t <= endMs)])
  for (let t = openMs + phase; t <= endMs; t += lookMs) times.add(t)
  const order = [...times].sort((a, b) => a - b)
  let last = -Infinity
  const stepAt = ms => {
    const m = Math.floor((ms - openMs) / 60_000)
    if (m !== minute) { minute = m; scene = sceneOf(list, NOW + ms) }
    const out = roomStep(room, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW + ms, night })
    room = out.state
    walking = out.res.walkers.length > 0
    samples.push({ ms, bots: out.res.bots })
    if (compare.has(ms)) seen.set(ms, out.res.bots)
    last = ms
  }
  const queue = order
  for (let i = 0; i < queue.length; i++) {
    const ms = queue[i]
    // images between two looks while somebody walks
    if (walking && last >= 0) for (let f = last + frameMs; f < ms; f += frameMs) stepAt(f)
    stepAt(ms)
  }
  return { at: seen, samples }
}

const cmp = (a, b) => [...a.keys()].every(name => { const p = a.get(name); const q = b.get(name); return q && p.at === q.at && p.spot === q.spot && p.walking === q.walking && Math.abs(p.x - q.x) < 1e-9 && Math.abs(p.y - q.y) < 1e-9 })

test('two windows show the same room: one opened 37 s, 5 min, 11 min after the other, one of them across a change of the 20-minute slot; 30 minutes each', () => {
  for (const [name, t0, gap] of [['37 s', 0, 37_000], ['5 min', 0, 300_000], ['11 min', 0, 660_000], ['across the slot change (A at -3 min, B at +2 min)', -180_000, 300_000]]) {
    const end = t0 + gap + 30 * 60_000
    const instants = []
    for (let t = t0 + gap; t <= end; t += 1000) instants.push(t)
    const A = openWindow({ openMs: t0, endMs: end, at: instants, frameMs: 83, phase: 0 })
    const B = openWindow({ openMs: t0 + gap, endMs: end, at: instants, frameMs: 100, phase: 370 })
    let same = 0
    let rest = 0
    for (const t of instants) {
      const a = A.at.get(t)
      const b = B.at.get(t)
      assert.ok(a && b)
      if (t >= t0 + gap + 60_000) {
        for (const [nm, p] of a) { const q = b.get(nm); if (!p.walking && !q.walking && p.at === 'lounge') { rest++; if (p.spot === q.spot && p.x === q.x && p.y === q.y) same++ } }
        assert.ok(cmp(a, b), `${name}: the two windows show the same room at ${(t - t0) / 1000} s`)
      }
    }
    assert.ok(rest > 10_000, `${rest} resting bots compared (${name})`)
    assert.equal(same, rest, `${name}: every bot at rest is on the same place in both windows`)
    for (const W of [A, B]) {
      let jumps = 0
      for (let i = 1; i < W.samples.length; i++) {
        const dt = (W.samples[i].ms - W.samples[i - 1].ms) / 1000
        for (const [nm, p] of W.samples[i].bots) { const q = W.samples[i - 1].bots.get(nm); if (q && Math.hypot(p.x - q.x, p.y - q.y) > Math.max(0.6, 8 * dt)) jumps++ }
      }
      assert.equal(jumps, 0, `${name}: nobody jumps in a window`)
    }
  }
})

test('the room does not depend on how often it is looked at: every 83 ms, 250 ms, 1 s or 4 s, the same room at the same instant', () => {
  const instants = []
  for (let t = 0; t <= 20 * 60_000; t += 1000) instants.push(t)
  const base = openWindow({ openMs: 0, endMs: 20 * 60_000, at: instants, frameMs: 83 })
  for (const [frameMs, lookMs, phase] of [[250, 1000, 0], [1000, 1000, 0], [83, 4000, 0], [500, 3000, 700]]) {
    const w = openWindow({ openMs: 0, endMs: 20 * 60_000, at: instants, frameMs, lookMs, phase })
    for (const t of instants) assert.ok(cmp(base.at.get(t), w.at.get(t)), `frames ${frameMs} ms, looks ${lookMs} ms: the same room at ${t / 1000} s`)
  }
})

test('a page that comes back (hidden, reduced motion, sober mode left) works the room out again and shows what the other window shows', () => {
  const instants = []
  for (let t = 0; t <= 10 * 60_000; t += 1000) instants.push(t)
  const A = openWindow({ openMs: 0, endMs: 10 * 60_000, at: instants })
  // the same page, hidden from 100 s to 400 s: it comes back with nothing in memory
  const first = openWindow({ openMs: 0, endMs: 100_000, at: instants.filter(t => t <= 100_000) })
  const back = openWindow({ openMs: 400_000, endMs: 10 * 60_000, at: instants.filter(t => t >= 400_000) })
  for (const t of instants) {
    const w = t <= 100_000 ? first.at.get(t) : t >= 400_000 ? back.at.get(t) : null
    if (w) assert.ok(cmp(A.at.get(t), w), `the same room at ${t / 1000} s`)
  }
})

test('a bot whose card changes while one window was closed: the two windows meet again by the end of the time block', () => {
  // A sees bot01 go to its desk at 20 s into a block and come back; B opens later and has never seen it away
  const agents = botsOf(13, i => MIX[i % MIX.length])
  const work = agents.map(a => (a.name === 'bot01' ? { ...a, state: 'working' } : a))
  const t0 = 3 * 105_000
  const instants = []
  for (let t = t0; t <= t0 + 600_000; t += 1000) instants.push(t)
  const A = openWindow({ openMs: t0, endMs: t0 + 600_000, at: instants, agents: work })
  const B = openWindow({ openMs: t0 + 300_000, endMs: t0 + 600_000, at: instants, agents: work })
  for (const t of instants) if (t >= t0 + 300_000 + 105_000) assert.ok(cmp(A.at.get(t), B.at.get(t)), `same room at ${(t - t0) / 1000} s`)
})

test('opening a window costs one block of steps: well under 50 ms at 30 bots', () => {
  const agents = botsOf(30, i => MIX[i % MIX.length])
  const scene = sceneOf(agents, NOW)
  const times = []
  for (let k = 0; k < 9; k++) {
    const t = performance.now()
    roomStep(null, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW + k * 31_000 + 90_000 })   // late in a block: the longest replay
    times.push(performance.now() - t)
  }
  times.sort((a, b) => a - b)
  console.log(`# opening a window at 30 bots: median ${times[4].toFixed(1)} ms, worst ${times[8].toFixed(1)} ms`)
  assert.ok(times[4] < 50, `${times[4]} ms`)
})

// ---------- what is drawn is where the planner has the bot, also at the instant a presence changes ----------

/** Where each bot is drawn on the room as it stands (withMotion): its desk, its place of the room, or walking; `twice` when drawn on two places. */
function drawnOf(eff) {
  const out = new Map()
  const put = (name, v) => { if (out.has(name)) out.get(name).twice = true; else out.set(name, v) }
  for (const p of eff.pods) for (const s of p.seats) if (s.agent) put(s.agent.name, { x: s.x, y: s.y, how: 'desk' })
  for (const s of eff.lounge.seats) if (!s.walking) put(s.agent.name, { x: s.x, y: s.y, how: 'room' })
  for (const w of eff.walkers || []) put(w.name, { x: w.x, y: w.y, how: 'walk' })
  return out
}

test('a presence that changes between two steps of the planner: the bot is drawn where the planner has it, then walks; never drawn ahead at its goal', () => {
  for (const [name, from, to, before, after] of [['bot01', 'idle', 'working', 'room', 'desk'], ['bot00', 'working', 'idle', 'desk', 'room']]) {
    const state = i => (i === Number(name.slice(3)) ? from : MIX[i % MIX.length])
    const agents = botsOf(13, state)
    const a = sceneOf(agents, NOW)
    const T = NOW - (NOW % BLOCK_MS) + 2_100   // 2.1 s into a time block: nobody is out on a visit yet
    let out = roomStep(null, { agents: a.model.agents, layout: a.layout, nowMs: T })
    out = roomStep(out.state, { agents: a.model.agents, layout: a.layout, nowMs: T + 1_000 })
    const was = drawnOf(out.eff).get(name)
    assert.equal(was.how, before)
    // the card changes 500 ms later, in the same tick: the page builds the layout again and asks the room at once
    const b = sceneOf(agents.map(x => (x.name === name ? { ...x, state: to } : x)), T + 1_500)
    const now = roomStep(out.state, { agents: b.model.agents, layout: b.layout, nowMs: T + 1_500 })
    const p = now.res.bots.get(name)
    const d = drawnOf(now.eff).get(name)
    assert.equal(d.twice, undefined, 'drawn once')
    assert.ok(Math.hypot(d.x - p.x, d.y - p.y) < 1e-9 && Math.hypot(d.x - was.x, d.y - was.y) < 1e-9, `${name} is drawn where it was (${was.how}), not at its goal (${d.how})`)
    // at the next step it walks, from there
    const next = roomStep(now.state, { agents: b.model.agents, layout: b.layout, nowMs: T + 2_200 })
    const q = next.res.bots.get(name)
    assert.equal(q.walking, true, `${name} walks to its ${after}`)
    assert.ok(Math.hypot(q.x - was.x, q.y - was.y) < 3, 'from where it was drawn')
  }
})

test('nobody changes place between two looks without being seen walking: the page looks once a second, a walk lasts longer than that', () => {
  for (const n of [13, 30]) {
    const agents = botsOf(n, i => MIX[i % MIX.length])
    const scene = sceneOf(agents, NOW)
    let room = null
    let last = null
    let hops = 0
    let walks = 0
    for (let ms = 437; ms <= 15 * 60_000; ms += 1000) {   // the looks only, off the ticks
      const out = roomStep(room, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW + ms })
      room = out.state
      for (const [name, p] of out.res.bots) {
        const q = last?.get(name)
        if (!q) continue
        if (p.walking && !q.walking) walks++
        if (!p.walking && !q.walking && Math.hypot(p.x - q.x, p.y - q.y) > 1e-9) hops++
      }
      last = out.res.bots
    }
    assert.ok(walks >= 20, `${walks} walks seen (${n} bots)`)
    assert.equal(hops, 0, `${n} bots: a bot at rest is on another place at the next look, never seen walking`)
  }
})

test('the page reads the room as it stands for its labels, hit boxes and zones, not the layout of the places of origin', () => {
  const src = readFileSync(new URL('../../src/ui/OfficeScene.jsx', import.meta.url), 'utf8')
  assert.match(src, /const roomNow = roaming && roamRef\.current\.res \? withMotion\(layout, roamRef\.current\.res\) : layout/)
})

test('a walker\'s label moves to its goal and hides in the same render: never shown at the goal while the bot has not left (nor hidden after it arrived)', () => {
  // roomNow lists a walker at its goal; its label is hidden by `walkers`. Both must change together, whoever took the step (an image or the look a second)
  const src = readFileSync(new URL('../../src/ui/OfficeScene.jsx', import.meta.url), 'utf8')
  const glue = src.slice(src.indexOf('const roomStepInto = useCallback'), src.indexOf('}, [])', src.indexOf('const roomStepInto = useCallback')))
  assert.match(glue, /if \(r\.shown !== out\.key\) \{[^}]*setRoomKey\(out\.key\)[^}]*setWalkers\(out\.names\)[^}]*\}/)
})

test('a page back after an hour hidden works the room out from its time block, not step by step through the hour', () => {
  const agents = botsOf(30, i => MIX[i % MIX.length])
  const scene = sceneOf(agents, NOW)
  let out = roomStep(null, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW })
  for (let ms = 1000; ms <= 20_000; ms += 1000) out = roomStep(out.state, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW + ms })
  const t = performance.now()
  const back = roomStep(out.state, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW + 20_000 + 3_600_000 })
  const ms = performance.now() - t
  // stepping through the hour costs seconds at 30 bots (3 600 steps); one block of steps, a few tens of milliseconds
  assert.ok(ms < 600, `${ms.toFixed(0)} ms to come back`)
  const fresh = roomStep(null, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW + 20_000 + 3_600_000 })
  assert.equal(back.key, fresh.key, 'and it shows the room a page opened now shows')
})

test('the season\'s piece (the tree, the pumpkin) is a box nobody walks through, once the page hands the season over', () => {
  const run = season => {
    const scene = sceneOf(botsOf(13, i => MIX[i % MIX.length]), NOW)
    const x0 = scene.layout.lounge.x0
    let room = null
    let inside = 0
    let walked = 0
    for (let ms = 0; ms <= 900_000; ms += 83) {
      const out = roomStep(room, { agents: scene.model.agents, layout: scene.layout, nowMs: NOW + ms, night: false, season })
      room = out.state
      walked += out.res.walkers.length
      for (const w of out.res.walkers) if (w.x > x0 + 3.45 && w.x < x0 + 4.35 && w.y > 0.85 && w.y < 1.75) inside++
    }
    return { inside, walked }
  }
  const without = run(null)
  const withTree = run('xmas')
  assert.ok(withTree.walked > 0 && without.walked > 0, 'somebody walks')
  assert.equal(withTree.inside, 0, 'nobody walks through the piece')
  assert.ok(without.inside > 0, 'and it was in the way: without the season somebody did')
  assert.match(readFileSync(new URL('../../src/ui/OfficeScene.jsx', import.meta.url), 'utf8'), /season: cur\.model\.decor\?\.season \|\| null/)
})

test('a room that moves (a board added) is drawn on its new places at once: the result of the room before, read on the new layout, leaves nothing behind', () => {
  const agents = botsOf(8, () => 'idle')
  const sceneWith = slugs => {
    const model = toSceneModel({ agents, boards: slugs.map(slug => ({ slug, counts: { todo: 1, done: 2 }, total: 3, blocked: [] })), ops: null }, { nowMs: NOW, decor: DECOR_OFF })
    return { model, layout: layoutScene(model) }
  }
  const before = sceneWith(['alpha'])
  const after = sceneWith(BOARDS)
  assert.notEqual(after.layout.lounge.x0, before.layout.lounge.x0, 'the common room moved')
  let out = roomStep(null, { agents: before.model.agents, layout: before.layout, nowMs: NOW })
  // the page renders the new layout with what the last step said (of the room before), then takes its step
  const rendered = withMotion(after.layout, out.res)
  const next = roomStep(out.state, { agents: after.model.agents, layout: after.layout, nowMs: NOW + 83 })
  const spotBy = new Map(after.layout.lounge.spots.map(s => [s.id, s]))
  for (const eff of [rendered, next.eff]) {
    assert.ok(eff.lounge.seats.length >= 8)
    for (const s of eff.lounge.seats) {
      const sp = spotBy.get(s.spot)
      assert.ok(sp, `${s.agent.name} is on a place of this room`)
      assert.ok(Math.abs(s.x - sp.x) < 1e-9 && Math.abs(s.y - sp.y) < 1e-9, `${s.agent.name} is drawn on its place of the room as it is now (${s.x} vs ${sp.x})`)
    }
  }
})
