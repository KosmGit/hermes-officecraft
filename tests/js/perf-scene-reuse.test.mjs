// What the scene keeps from one image to the next: one frame buffer per scene size (not one per layout, which is made again at every walk), the sprites
// and glows of the bots, and a long replay of the common room shared between looks (a page that comes back).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { Spr } from '../../src/scene/raster.js'
import { buildBase, drawScene, layoutScene, roomStep } from '../../src/scene/index.js'
import { NOW0, sceneOf } from './helpers/walker-depth.mjs'

process.env.TZ = 'UTC'   // the clock hands of the scene read the local time: the digests below are those of UTC, on every machine
const src = f => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8')

/** The page's cadence over a scene: the room stepped every `every` ms, one image each, drawn into the reused buffer. Returns what the images were drawn into. */
function pageFrames(s, { seconds, every = 1000, from = 0, maxBufs = Infinity }) {
  let st = null
  const bufs = new Set()
  const effs = new Set()
  let frames = 0
  for (let t = NOW0 + from * 1000; t < NOW0 + (from + seconds) * 1000; t += every) {
    const r = roomStep(st, { agents: s.model.agents, layout: s.layout, nowMs: t })
    st = r.state
    const drawn = r.eff || s.layout
    effs.add(drawn)
    bufs.add(drawScene(drawn, s.base, { ...s.model, markers: false }, frames++, { reuse: true }).d)
    if (bufs.size > maxBufs) break   // code that keeps a buffer per layout would fill the memory long before the end: stop at the first proof
  }
  return { bufs, effs, frames }
}

// ===== 1. one buffer per scene size =====

test('the room walking makes new layouts all the time; the frames are all drawn into one buffer', () => {
  const s = sceneOf(3, 15)
  const { bufs, effs, frames } = pageFrames(s, { seconds: 240, maxBufs: 3 })
  assert.equal(bufs.size, 1, `${bufs.size} frame buffers for ${effs.size} layouts (stopped at more than 3)`)
  assert.ok(effs.size >= 8, `the layout is made again at every walk: ${effs.size} layouts in ${frames} images`)
})

test('a scene of another size has a buffer of its own; the last sizes are kept, the oldest goes', () => {
  const sizes = [[2, 7], [3, 15], [6, 15], [3, 20], [5, 20]].map(([p, n]) => sceneOf(p, n))
  const wh = s => `${s.layout.W}x${s.layout.H}`
  assert.equal(new Set(sizes.map(wh)).size, 5, 'five distinct sizes')
  const first = sizes.map(s => drawScene(s.layout, s.base, s.model, 0, { reuse: true }).d)
  assert.equal(new Set(first).size, 5, 'a buffer per size')
  // the three last sizes are still kept; the first two were let go
  for (const i of [2, 3, 4]) assert.ok(drawScene(sizes[i].layout, sizes[i].base, sizes[i].model, 1, { reuse: true }).d === first[i], `size ${i} kept`)
  assert.ok(drawScene(sizes[0].layout, sizes[0].base, sizes[0].model, 1, { reuse: true }).d !== first[0], 'the oldest size was let go')
})

test('two layouts of the same size share the buffer, and whatever was in it is overwritten whole', () => {
  const a = sceneOf(3, 15)
  const b = sceneOf(3, 15, { night: true })
  assert.equal(`${a.layout.W}x${a.layout.H}`, `${b.layout.W}x${b.layout.H}`)
  const plain = drawScene(b.layout, b.base, b.model, 4)
  const shared = drawScene(a.layout, a.base, a.model, 0, { reuse: true })
  const again = drawScene(b.layout, b.base, b.model, 4, { reuse: true })
  assert.ok(again.d === shared.d, "the same buffer")
  assert.ok(Buffer.from(again.d).equals(Buffer.from(plain.d)), 'the same bytes as a frame drawn on its own')
})

// ===== 2. sprites and glows kept =====

/** The digests of the frames of a walking room, taken with the code that built every sprite and glow again at every image (main before this change). */
function walkingDigests() {
  const out = {}
  for (const [p, n] of [[3, 15], [8, 30]]) {
    for (const night of [false, true]) {
      for (const markers of [false, true]) {
        const s = sceneOf(p, n, { night })
        const h = createHash('sha1')
        let st = null
        for (let k = 0; k < 40; k++) {
          const t = NOW0 + 20_000 + k * 2500   // some bots sit, some walk, the poses change
          const r = roomStep(st, { agents: s.model.agents, layout: s.layout, nowMs: t, night })
          st = r.state
          const model = { ...s.model, markers, selected: k % 3 === 0 ? 'bot01' : null }
          h.update(Buffer.from(drawScene(r.eff || s.layout, s.base, model, k * 5 + 1).d))   // images 1 .. 196: more than two cycles of the animation
        }
        out[`${p}x${n}-${night ? 'night' : 'day'}-${markers ? 'marker' : 'plain'}`] = h.digest('hex')
      }
    }
  }
  return out
}

const WALKING_GOLD = {
  '3x15-day-plain': '6a7dd67725120bcc538887be8617ee2550300cf8',
  '3x15-day-marker': '998caef34703c865b66dcc1448e025f28758ee30',
  '3x15-night-plain': '623ad5ebf157a4931fb8b7d733a5014f4fc44f3a',
  '3x15-night-marker': 'cd199b069c7840f47d1022153103dce5e5fb3091',
  '8x30-day-plain': '97bce0fe7d4be6dee8e71a6c4226a14c5838b406',
  '8x30-day-marker': '95280a32d2d4b1e3ea58d1498498d3719bde2a19',
  '8x30-night-plain': '9e2b1729bc6ba78a85f9cf519f4739b71d0bc697',
  '8x30-night-marker': 'ce072b4456b8057f02a6c0cfe6cf3e4457d026a3'
}

test('walking rooms, day and night, with and without the state crystal, 40 images over two cycles of the animation: the bytes of the code before', () => {
  assert.deepEqual(walkingDigests(), WALKING_GOLD)
})

test('a sprite is built once for an image of the animation: the second time round no bot is built again', () => {
  const s = sceneOf(8, 30, { prefix: 'cold' })   // names no other test has drawn: nothing of them is kept yet
  const cycle = from => {   // the sprites built (cells added) while one cycle of the animation (84 images) is drawn
    let built = 0
    const add = Spr.prototype.add
    Spr.prototype.add = function (...a) { built++; return add.apply(this, a) }
    try { for (let f = from; f < from + 84; f++) drawScene(s.layout, s.base, s.model, f, { reuse: true }) } finally { Spr.prototype.add = add }
    return built
  }
  const cold = cycle(0)
  const warm = cycle(84)
  assert.ok(warm * 8 < cold, `the second cycle builds ${warm} parts against ${cold} the first time (what is left is the furniture of the room)`)
  assert.equal(cycle(168), warm, 'and nothing more from then on')
})

test('the glow of a sprite is worked out once; a sprite that gets more cells has its glow worked out again', () => {
  const s = new Spr()
  const lay = { m: new Map([[(128 << 9) | 256, [1, 2, 3]]]) }
  s.add(lay, null)
  const first = s.glowRings()
  assert.equal(s.glowRings(), first)
  s.add({ m: new Map([[(130 << 9) | 260, [1, 2, 3]]]) }, null)
  assert.notEqual(s.glowRings(), first)
  const px = { calls: 0, mix() { this.calls++ } }
  s.aura(px, 100, 100, [255, 0, 0], true)
  assert.ok(px.calls > 8)
})

test('a bot that is dressed otherwise (role, description, skills) is drawn otherwise: the kept sprite is not used for it', async () => {
  const { agentSpriteKept } = await import('../../src/scene/agent.js')
  const cells = sp => [...sp.m].map(([k, c]) => `${k}:${c[0]},${c[1]},${c[2]}`).sort().join(';')
  const a = { name: 'bot00', state: 'working', description: '' }
  const draw = () => cells(agentSpriteKept(a, 'front', 0, undefined, { art: true }))
  const plain = draw()
  assert.equal(draw(), plain)
  a.roleOverride = 'designer'
  const designer = draw()
  assert.notEqual(designer, plain, 'its dress changed')
  a.roleOverride = 'engineer'
  assert.notEqual(draw(), designer)
  a.roleOverride = undefined
  assert.equal(draw(), plain, 'and comes back')
  a.state = 'idle'
  assert.notEqual(draw(), plain, 'another state is another sprite')
})

test('a kept sprite is the sprite built again, cell for cell, for every state, pose, side and image of 2 cycles of the animation', async () => {
  const { agentSprite, agentSpriteKept } = await import('../../src/scene/agent.js')
  const cells = sp => [...sp.m].map(([k, c]) => `${k}:${c[0]},${c[1]},${c[2]}:${c.e ? 1 : 0}`).sort().join(';')
  let compared = 0
  for (const state of ['working', 'active', 'waiting', 'idle', 'queued', 'stale', 'unknown', 'new']) {
    for (const sleepy of [false, true]) {
      for (const [pose, seat] of [[undefined, undefined], [undefined, 'sofa'], ['walk', 'walk'], ['nap', undefined], ['doze', undefined], ['read', undefined], ['board', undefined], ['console', undefined], ['coffee', undefined], ['foosball', undefined]]) {
        for (const facing of ['front', 'back']) {
          for (const marker of [true, false]) {
            const a = { name: 'bot07', state, sleepy, description: '' }
            for (let f = 0; f < 168; f += f < 84 ? 1 : 5) {   // every image of one cycle, then some of the second
              const opt = { art: true, marker, ...(pose ? { pose, step: f % 4 } : {}) }
              assert.equal(cells(agentSpriteKept(a, facing, f, seat, opt)), cells(agentSprite(a, facing, f, seat, opt)), `${state} sleepy=${sleepy} ${pose} ${seat} ${facing} marker=${marker} image ${f}`)
              compared++
            }
          }
        }
      }
    }
  }
  assert.ok(compared > 10_000)
  // the first art direction too (no `art`)
  for (const state of ['working', 'active', 'waiting', 'idle', 'stale']) for (let f = 0; f < 90; f++) {
    const a = { name: 'bot02', state, description: '' }
    assert.equal(cells(agentSpriteKept(a, 'front', f, undefined, undefined)), cells(agentSprite(a, 'front', f, undefined, undefined)), `classic ${state} ${f}`)
  }
})

test('the sprites kept are bounded', async () => {
  const { agentSpriteKept, keptSprites, KEPT_SPRITES_MAX } = await import('../../src/scene/agent.js')
  for (let i = 0; i < 400; i++) for (let f = 0; f < 200; f += 3) agentSpriteKept({ name: `bound${i}`, state: ['working', 'idle', 'active', 'waiting'][f % 4], description: '' }, f % 2 ? 'front' : 'back', f, undefined, { art: true })
  assert.ok(keptSprites() <= KEPT_SPRITES_MAX, `${keptSprites()} sprites kept`)
  assert.ok(KEPT_SPRITES_MAX <= 1024, 'a bounded table of a few tens of MB at most')
})

// ===== 3. a replay shared between looks =====

const COLD = [[3, 15], [8, 30], [12, 40]]
const BLOCK = 105_000

/** The room as one replay in one go says it, and as looks that each have a small budget say it at the end: the same. */
function replayBoth(p, n, offsetMs) {
  const s = sceneOf(p, n)
  const nowMs = Math.floor(NOW0 / BLOCK) * BLOCK + 3 * BLOCK + offsetMs
  const whole = roomStep(null, { agents: s.model.agents, layout: s.layout, nowMs })
  let ticks = 0
  const clock = () => ticks++   // a clock that moves when it is read: each look stops at the second step it works
  let st = null
  let looks = 0
  let r
  const seen = []
  do {
    r = roomStep(st, { agents: s.model.agents, layout: s.layout, nowMs, budgetMs: 2, clock })
    st = r.state
    seen.push(r)
    looks++
  } while (r.late && looks < 500)
  return { whole, r, looks, seen, s }
}

test('a replay in looks ends on the room of a replay in one go, to the byte (the planner\'s memory, the bots, the key)', () => {
  for (const [p, n] of COLD) {
    for (const off of [30_000, 60_000, 104_000]) {
      const { whole, r, looks } = replayBoth(p, n, off)
      assert.ok(looks > 1, `${p}x${n} at ${off} ms: the replay is shared between looks (${looks})`)
      assert.equal(r.late, false)
      assert.equal(r.key, whole.key)
      assert.equal(r.names, whole.names)
      assert.deepEqual([...r.res.bots], [...whole.res.bots], `${p}x${n} at ${off} ms`)
      assert.deepEqual([...r.state.prev.bots], [...whole.state.prev.bots])
      assert.equal(r.state.prev.tick, whole.state.prev.tick)
    }
  }
})

test('while it is on, the room is a past instant of the true room: it never runs ahead, and it moves on at every look', () => {
  const { seen, whole } = replayBoth(8, 30, 90_000)
  let last = -1
  for (const r of seen) {
    assert.ok(r.state.prev.tick > last, 'each look goes on')
    assert.ok(r.state.prev.tick <= whole.state.prev.tick)
    last = r.state.prev.tick
  }
  assert.ok(seen.slice(0, -1).every(r => r.late))
  assert.equal(seen.at(-1).late, false)
})

test('a replay that is not asked to share (no budget) is done in one look, as before', () => {
  const s = sceneOf(8, 30)
  const r = roomStep(null, { agents: s.model.agents, layout: s.layout, nowMs: Math.floor(NOW0 / BLOCK) * BLOCK + 3 * BLOCK + 90_000 })
  assert.equal(r.late, false)
})

test('a page that comes back to a big team: a look takes no more than an image does (60 ms), the replay is over in a few looks', () => {
  for (const [p, n] of [[8, 30], [3, 30]]) {
    const s = sceneOf(p, n)
    const nowMs = Math.floor(NOW0 / BLOCK) * BLOCK + 7 * BLOCK + 90_000
    for (let w = 0; w < 2; w++) roomStep(null, { agents: s.model.agents, layout: s.layout, nowMs: nowMs - (w + 1) * BLOCK })   // warm-up
    const worst = []
    for (let pass = 0; pass < 5; pass++) {
      let st = null
      let r
      let slowest = 0
      let looks = 0
      do {
        const t = performance.now()
        r = roomStep(st, { agents: s.model.agents, layout: s.layout, nowMs: nowMs + pass * BLOCK, budgetMs: 16, clock: () => performance.now() })
        slowest = Math.max(slowest, performance.now() - t)
        st = r.state
        looks++
      } while (r.late && looks < 100)
      worst.push(slowest)
    }
    worst.sort((a, b) => a - b)
    assert.ok(worst[2] < 60, `${p}x${n}: the slowest look, median of 5 passes: ${worst[2].toFixed(0)} ms`)
  }
})

test('the page asks for the replay in shares and asks again at once while it is on (page wiring)', () => {
  const page = src('ui/OfficeScene.jsx')
  assert.match(page, /budgetMs: ROOM_BUDGET_MS, clock: roomClock/)
  assert.match(page, /const roomClock = \(\) => performance\.now\(\)/)
  assert.match(page, /if \(r\.late\) again = setTimeout\(look, \d+\)/)
  assert.match(page, /clearTimeout\(again\)/)
})
