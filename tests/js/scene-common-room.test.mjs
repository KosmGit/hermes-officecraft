// The common room: a free place for every bot, the same room on a long-running and a fresh page, one bot a place, a selected label on the stage.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DECOR_OFF, layoutScene, toSceneModel, roomStep, loungeKinds, BLOCKS, buildBase, anchors, boardAnchors, decorMap, solidRects, spriteBoxes, placeLabels, fitScale, islandSpots, DOT } from '../../src/scene/index.js'
import { hash } from '../../src/scene/util.js'

const NOW = 1.8e12
const names = n => Array.from({ length: n }, (_, i) => `bot${String(i).padStart(2, '0')}`)
const boardsOf = p => Array.from({ length: p }, (_, i) => ({ slug: `proj${i}`, counts: {}, total: 0, blocked: [] }))
const build = (p, n, state) => {
  const agents = names(n).map((name, i) => ({ name, state: typeof state === 'function' ? state(i) : state, home: p && i % 5 !== 4 ? `proj${i % p}` : null, lastActivityMs: 1 }))
  const model = toSceneModel({ agents, boards: boardsOf(p), ops: null }, { nowMs: NOW, decor: DECOR_OFF })
  return { model, layout: layoutScene(model) }
}

test('the room always has one place more than bots, at every team size', () => {
  for (let n = 1; n <= 40; n++) {
    const cap = loungeKinds(n).reduce((s, k) => s + BLOCKS[k].spots.length, 0)
    assert.ok(cap >= n + 1, `${n} bots, ${cap} places`)
  }
})

test('a team that exactly fills the old room still sends bots for a visit', () => {
  for (const [p, n] of [[1, 3], [1, 6], [2, 10], [3, 13], [0, 20]]) {
    const { model, layout } = build(p, n, 'idle')
    let st = null
    const walkers = new Set()
    for (let k = 0; k < 12 * 900; k++) {
      const r = roomStep(st, { agents: model.agents, layout, nowMs: NOW + k * 83 })
      st = r.state
      for (const w of r.res.walkers) walkers.add(w.name)
    }
    assert.ok(walkers.size > 0, `${n} idle bots: nobody walked`)
  }
})

test('a page open for a long time shows the same room as a fresh page', () => {
  const MIX = ['working', 'idle', 'idle', 'queued', 'idle', 'working', 'idle', 'idle', 'new', 'idle']
  const B = 105000
  const { model, layout } = build(3, 15, i => MIX[i % MIX.length])
  const j0 = Math.floor(NOW / B) + 1
  const sig = r => [...r.res.bots.values()].map(b => `${b.name}:${b.walking ? 'w>' + b.to : b.spot}@${b.x.toFixed(2)},${b.y.toFixed(2)}`).join(' ')
  let st = null
  let diffs = 0
  for (let t = j0 * B; t < (j0 + 8) * B; t += 250) {
    const r = roomStep(st, { agents: model.agents, layout, nowMs: t })
    st = r.state
    if ((t / 250) % 37 === 0 && sig(roomStep(null, { agents: model.agents, layout, nowMs: t })) !== sig(r)) diffs++
  }
  assert.equal(diffs, 0)
})

test('a bot whose card ends never shares a place with the visitor it sends home', () => {
  const STATES = ['working', 'idle', 'queued', 'idle', 'waiting', 'idle', 'new']
  const p = 3
  const n = 15
  const modelAt = k => build(p, n, i => STATES[hash(`${i}|${Math.floor(k / 15)}`) % STATES.length])
  let st = null
  let cur = -1
  let m
  let twice = 0
  for (let t = 0; t < 300 * 1000; t += 125) {
    const k = Math.floor(t / 1000)
    if (Math.floor(k / 15) !== cur) { cur = Math.floor(k / 15); m = modelAt(k) }
    const r = roomStep(st, { agents: m.model.agents, layout: m.layout, nowMs: NOW + t })
    st = r.state
    const seen = new Set()
    for (const s of r.eff.lounge.seats) {
      if (s.walking) continue
      if (seen.has(s.spot)) twice++
      seen.add(s.spot)
    }
  }
  assert.equal(twice, 0)
})

test('the selected label stays on the stage, even with long names and 30 bots', () => {
  const chip = name => ({ w: Math.ceil(7 + 5 + 5 + Math.min(132, [...name].length * 6.5) + 5 + 10 + 4 * 6.6 + 4), h: 20 })
  const islandSizes = slug => [{ w: Math.ceil(40 + slug.length * 6.6), h: 24, mode: 'full' }, { w: Math.ceil(24 + slug.length * 6.6), h: 24, mode: 'short' }, { w: DOT + 8, h: 20, mode: 'dot' }]
  const MIX = ['working', 'idle', 'waiting', 'queued', 'idle', 'working', 'stale', 'idle', 'new', 'idle']
  for (const [p, n, W, H] of [[3, 15, 1000, 620], [3, 15, 760, 560], [8, 30, 1000, 620], [1, 7, 760, 560]]) {
    const agents = Array.from({ length: n }, (_, i) => ({ name: `a-long-profile-name-${String(i).padStart(2, '0')}`, state: MIX[i % 10], home: i % 5 !== 4 ? `proj${i % p}` : null, lastActivityMs: 1 }))
    const model = toSceneModel({ agents, boards: boardsOf(p), ops: null }, { nowMs: NOW, decor: DECOR_OFF })
    const layout = layoutScene(model)
    const view = fitScale({ availW: W, availH: H, W: layout.W, H: layout.H, dpr: 1, people: n })
    if (view.mode !== 'scene') continue
    const S = view.scale
    const base = buildBase(layout, model)
    const sprites = spriteBoxes(layout, { art: true, marker: false })
    const frac = decorMap(layout, base.d)
    const solids = solidRects(layout)
    const size = { w: layout.W * S, h: layout.H * S }
    const islands = boardAnchors(layout).map(b => ({ key: b.slug, sizes: islandSizes(b.slug), spots: islandSpots(b) }))
    for (const sel of agents.map(a => a.name)) {
      const items = anchors(layout).map(a => ({ name: a.name, ...chip(a.name), state: agents.find(x => x.name === a.name).state, selected: a.name === sel }))
      const q = placeLabels({ agents: items, islands, sprites, frac, solids, S, size }).agents.get(sel).rect
      assert.ok(q.x0 >= 0 && q.y0 >= 0 && q.x1 <= size.w && q.y1 <= size.h, `${p}/${n} ${sel} [${q.x0},${q.y0}..${q.x1},${q.y1}] in ${size.w}x${size.h}`)
    }
  }
})
