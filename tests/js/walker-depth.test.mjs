// A bot that walks is drawn in front of the furniture it passes in front of and behind the furniture it passes behind (isometric depth), whatever the piece:
// the blocks of the common room, their seats, the sofa corner, the desk at the door, the mascot, the season's piece, the islands and the front of the room.
// The bench (helpers/walker-depth.mjs) draws the room with and without the walker, cuts the room into the pieces it is made of, and compares the pixels.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { drawScene } from '../../src/scene/index.js'
import { obstacles } from '../../src/scene/wander.js'
import { MARK, benchScene, relation, renderWith, sceneOf, spritePixels } from './helpers/walker-depth.mjs'

const src = f => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8')
const MIXS = ['working', 'idle', 'idle', 'queued', 'idle', 'working', 'idle', 'idle', 'new', 'idle']
const flipped = i => ({ working: 'idle', idle: 'working' }[MIXS[i % MIXS.length]] || MIXS[i % MIXS.length])

test('relation: a foot at smaller x or y than a box is behind it, past it on either axis it is in front, and apart on both axes the two do not overlap', () => {
  const box = [10, 10, 12, 11]
  assert.equal(relation({ x: 9, y: 10.5 }, box), 'front')   // the box is in front of it
  assert.equal(relation({ x: 11, y: 9.5 }, box), 'front')
  assert.equal(relation({ x: 13, y: 10.5 }, box), 'behind')   // it is in front of the box
  assert.equal(relation({ x: 11, y: 12 }, box), 'behind')
  assert.equal(relation({ x: 9, y: 12 }, box), 'behind')   // apart on both axes: no overlap on the screen, it is drawn after
  assert.equal(relation({ x: 11, y: 10.5 }, box), 'in')
})

/** A frame in which the walkers are painted in the marker colour over the finished room (`over`), or are missing (`!over`). */
const wrong = over => (eff, base, model, frame, opts) => {
  const room = drawScene({ ...eff, walkers: [] }, base, model, frame, opts)
  const d = room.d.slice()
  if (over) for (const w of eff.walkers) for (const i of spritePixels(eff, base, model, model.agents.find(a => a.name === w.name), w).keys()) { d[i * 4] = MARK[0]; d[i * 4 + 1] = MARK[1]; d[i * 4 + 2] = MARK[2]; d[i * 4 + 3] = 255 }
  return { W: room.W, H: room.H, d }
}

test('the bench is not blind: a walker painted over a piece that is in front of it, and a walker that is missing, are defects', () => {
  const s = sceneOf(3, 15)
  const opt = { seconds: 120, together: false, maxSamples: 150 }
  const over = benchScene(s, { ...opt, draw: wrong(true) })
  assert.ok(over.ghost > 0 && over.behind === 0, `over everything: ${over.ghost} ghost, ${over.behind} behind`)
  const missing = benchScene(s, { ...opt, draw: wrong(false) })
  assert.ok(missing.behind > 0 && missing.ghost === 0, `missing: ${missing.behind} behind, ${missing.ghost} ghost`)
})

/** One scene, one window of the walks, zero defects. */
function clean(label, s, opt) {
  test(`walkers are in depth order: ${label}`, () => {
    const r = benchScene(s, { dt: 83, ...opt })
    assert.ok(r.samples > 0 && r.walks > 0, 'somebody walks in the window')
    assert.deepEqual({ behind: r.behind, ghost: r.ghost, inside: r.inside }, { behind: 0, ghost: 0, inside: 0 }, JSON.stringify(r.defects.slice(0, 3)))
  })
}

clean('2 projects, 7 bots, by day', sceneOf(2, 7), { seconds: 240 })
clean('2 projects, 7 bots, by night, with the tree', sceneOf(2, 7, { night: true, season: 'xmas' }), { seconds: 240 })
clean('3 projects, 15 bots, by day, with the pumpkin', sceneOf(3, 15, { season: 'halloween' }), { seconds: 100 })
clean('6 projects, 15 bots, by night', sceneOf(6, 15, { night: true }), { seconds: 100 })
clean('8 projects, 30 bots, by day', sceneOf(8, 30), { seconds: 40, from: 105 })
clean('6 projects, 30 bots, by night, with the tree', sceneOf(6, 30, { night: true, season: 'xmas' }), { seconds: 40, from: 210 })
clean('3 projects, 15 bots: some go to their desks and others come back', sceneOf(3, 15), { seconds: 90, then: { at: 15, scene: sceneOf(3, 15, { states: flipped }) } })
clean('2 projects, 7 bots: some go to their desks and others come back, by night', sceneOf(2, 7, { night: true }), { seconds: 90, then: { at: 15, scene: sceneOf(2, 7, { night: true, states: flipped }) } })

test('the page hands the decor\'s season to the planner (nobody walks through the tree or the pumpkin)', () => {
  assert.match(src('ui/OfficeScene.jsx'), /season: cur\.model\.decor\?\.season/)
  const s = sceneOf(2, 7, { season: 'xmas' })
  const withSeason = obstacles(s.layout, 'xmas')
  const without = obstacles(s.layout, null)
  assert.equal(withSeason.length, without.length + 1, 'the season\'s piece is one more box the planner keeps clear')
})

test('the order of drawing: each piece of the room is drawn after the walkers behind it, with a footprint of its own (not the corner of its block)', () => {
  const d = src('scene/draw.js')
  assert.doesNotMatch(d, /w\.x \+ 0\.25 <= x0/, 'no walker is tested on a corner only')
  assert.match(d, /const flush = \(box = null\)/)
  // every piece that stands in the room has its own flush: the places and props of the blocks, the sofa corner, the table, the plant, the desk, the mascot, the front props
  for (const re of [/flush\(\[sp\.x - 0\.35/, /flush\(\[b\.x \+ f\.x/, /flush\(\[L0 \+ 0\.35, 1\.4/, /flush\(\[L0 \+ 1\.1, 3\.0/, /flush\(\[layout\.you\.x/, /flush\(\[0\.25, Y - 0\.9/, /flush\(\[L0 \+ 2\.65, 3\.2/, /flush\(f\.kind === 'table'/]) assert.match(d, re)
  // the desk at the door is behind the first row of blocks (its y is smaller): it is drawn before them
  assert.match(d, /yours\(\); drawBlocks\(\)/)
})

test('the hook that cuts the room only reads: the same bytes with and without it', () => {
  const { model, layout, base } = sceneOf(3, 15)
  const a = drawScene(layout, base, model, 3)
  const b = renderWith(layout, base, model, [], 3, () => {})
  assert.deepEqual(Buffer.from(a.d), Buffer.from(b.d))
})
