// What the page does with the common room (src/scene/room.js): the walk survives the layout being built again (every minute, and at every fact),
// a presence change is a walk, a change of geometry keeps what is still true. The sequence is the page's: one look a second, an image every 83 ms
// while somebody walks, a layout rebuilt every minute.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { DECOR_OFF, anchors, layoutScene, project, spriteBoxes, toSceneModel } from '../../src/scene/index.js'
import { carryOver, geometrySig, roomStep } from '../../src/scene/room.js'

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
  assert.match(src, /if \(r\.shown !== out\.key\) \{ r\.shown = out\.key; setRoomKey\(out\.key\) \}/)
  assert.match(src, /const skey = `\$\{gkey\}\|\$\{roomKey\}`/)
})
