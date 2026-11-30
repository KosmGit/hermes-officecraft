// A walker is drawn in front of the pulled chair of an empty desk that it passes in front of and behind the one it passes behind: each pulled chair
// is a piece of its own, with its own place in the depth order, and the project filter washes it with its island (once).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { WASH_ALPHA, drawScene, podArea } from '../../src/scene/draw.js'
import { Px } from '../../src/scene/raster.js'
import { pulledChairBox } from '../../src/scene/wander.js'
import { MARK, piecesOf, renderWith, sceneOf, spritePixels } from './helpers/walker-depth.mjs'

const src = f => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8')

/** The pulled chair of the first away seat of `row`, and a walker that stands at (dx, dy) from the centre of the chair. */
function chairScene(row) {
  const s = sceneOf(3, 15)
  const seat = s.layout.pods.flatMap(p => p.seats.map(q => ({ p, q }))).find(({ q }) => q.away && q.row === row)
  assert.ok(seat, 'a desk is empty in this scene')
  return { ...s, ...seat }
}
/** The pixels that the pulled chair of `q` paints and that nothing drawn after it covers (what a walker in front of it must show, what a walker behind it must lose). */
function chairPixels(layout, base, model, q) {
  const { boxes, paint } = piecesOf(layout, base, model)
  const box = pulledChairBox(q)
  const k = boxes.findIndex(b => b && b.every((v, i) => Math.abs(v - box[i]) < 1e-9))
  assert.ok(k >= 0, 'the chair is a piece')
  const own = new Set()
  for (let i = 0; i < paint[k + 1].length; i++) {
    if (!paint[k + 1][i]) continue
    let later = false
    for (let m = k + 2; m < paint.length && !later; m++) later = Boolean(paint[m][i])
    if (!later) own.add(i)
  }
  return own
}

for (const row of [0, 1]) {
  test(`a walker in front of the pulled chair of a desk of row ${row} is drawn over it, a walker behind it is hidden by it`, () => {
    const { layout, base, model, q } = chairScene(row)
    const b = pulledChairBox(q)
    const cy = (b[1] + b[3]) / 2
    const a = model.agents[0]
    const own = chairPixels(layout, base, model, q)
    const check = (x, y, front) => {
      const w = { name: a.name, x, y, facing: 'front', step: 0 }
      const frame = renderWith(layout, base, model, [w], 0, null, w).d
      let shared = 0
      let shown = 0
      for (const i of spritePixels(layout, base, model, a, w).keys()) {
        if (!own.has(i)) continue
        shared++
        if (frame[i * 4] === MARK[0] && frame[i * 4 + 1] === MARK[1] && frame[i * 4 + 2] === MARK[2]) shown++
      }
      assert.ok(shared > 0, `the walker at (${x.toFixed(2)}, ${y.toFixed(2)}) and the chair share pixels`)
      assert.equal(shown, front ? shared : 0, `${shown} of ${shared} shared pixels show the walker (${front ? 'in front' : 'behind'})`)
    }
    check(q.x + 0.47, cy, true)   // beside it, at larger x: in front of it
    check(q.x - 0.47, cy, false)   // at smaller x: behind it
    check(q.x, row ? b[3] + 0.3 : b[1] - 0.3, row === 1)   // past it, towards the aisle (row 1: in front) or towards the wall (row 0: behind)
  })
}

test('the pulled chairs are pieces of their own: a flush each, the back row before the island and the front row after it', () => {
  const { layout, base, model } = sceneOf(3, 15)
  const { boxes } = piecesOf(layout, base, model)
  const seen = k => boxes.findIndex(b => b && b.every((v, i) => Math.abs(v - k[i]) < 1e-9))
  for (const p of layout.pods) {
    const away = p.seats.filter(s => s.away)
    for (const s of away) {
      const at = seen(pulledChairBox(s))
      assert.ok(at >= 0, `the chair of ${s.owner.name} is a piece`)
      const desk = boxes.findIndex(b => b && Math.abs(b[0] - p.x0) < 1e-9 && Math.abs(b[1] - p.y0) < 1e-9 && Math.abs(b[2] - (p.x0 + p.w)) < 1e-9)
      assert.ok(desk >= 0, 'the desk is a piece')
      assert.ok(s.row ? at > desk : at < desk, s.row ? 'a front-row chair is drawn after the desk' : 'a back-row chair is drawn before the desk')
    }
  }
  const d = src('scene/draw.js')
  assert.match(d, /const pulledChair = \(p, s\) => \{\s*flush\(pulledChairBox\(s\)\)/)
  assert.doesNotMatch(d, /const pull = s =>/, 'no chair is pulled inside the island\'s own piece')
})

test('the project filter washes a pulled chair with its island, once, and not the walker that passes between its pieces', () => {
  const { layout, base, model, p, q } = chairScene(1)
  const alone = drawScene(layout, base, model, 0).d
  const dimmed = { ...model, dim: { boards: [p.b.slug], hall: false, project: model.agents[0].home } }
  const wash = drawScene(layout, base, dimmed, 0).d
  const area = podArea(layout, p)
  // the washed room is the plain room mixed once with the neutral, wherever the island's wash reaches
  const ref = new Px(layout.W, layout.H, layout.origin.ox, layout.origin.oy)
  const mixed = (i, c) => { ref.d.set(alone.subarray(i * 4, i * 4 + 4), i * 4); ref.mix(i % layout.W, Math.floor(i / layout.W), c, WASH_ALPHA); return [ref.d[i * 4], ref.d[i * 4 + 1], ref.d[i * 4 + 2]] }
  const b = pulledChairBox(q)
  const own = chairPixels(layout, base, model, q)
  const i = [...own].find(k => area.inFloor((k % layout.W) + 0.5, Math.floor(k / layout.W) + 0.5))
  assert.ok(i !== undefined, 'the chair stands on the island\'s rug')
  assert.notDeepEqual([...alone.subarray(i * 4, i * 4 + 3)], [...wash.subarray(i * 4, i * 4 + 3)], 'the chair is washed')
  assert.deepEqual([...wash.subarray(i * 4, i * 4 + 3)], mixed(i, [238, 240, 244]), 'washed once, like the rest of the island')
  // a walker of that project (it has no wash of its own) in front of the chair: its pixels are washed once (the rug's wash) or not at all, never twice
  const a = model.agents.find(x => x.home === p.b.slug) || model.agents[0]
  const w = { name: a.name, x: q.x + 0.47, y: (b[1] + b[3]) / 2, facing: 'front', step: 0 }
  const plain = renderWith(layout, base, model, [w], 0, null, w).d
  const washed = renderWith(layout, base, { ...dimmed, dim: { ...dimmed.dim, project: p.b.slug } }, [w], 0, null, w).d
  const once = [0, 1, 2].map(k => { ref.d.set([MARK[0], MARK[1], MARK[2], 255], 0); ref.mix(0, 0, [238, 240, 244], WASH_ALPHA); return ref.d[k] })
  let plainly = 0
  let onceWashed = 0
  for (const k of spritePixels(layout, base, model, a, w).keys()) {
    if (!(plain[k * 4] === MARK[0] && plain[k * 4 + 1] === MARK[1] && plain[k * 4 + 2] === MARK[2])) continue   // the walker shows here
    const c = [...washed.subarray(k * 4, k * 4 + 3)]
    if (c.every((v, n) => v === MARK[n])) plainly++
    else { assert.deepEqual(c, once, 'a pixel of the walker is washed once, not twice'); onceWashed++ }
  }
  assert.ok(plainly + onceWashed > 100, `the walker is drawn: ${plainly + onceWashed} pixels`)
})
