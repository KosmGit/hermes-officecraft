// Island labels stay on their island: a label never covers a desk, a chair, a board, a character or another label.
// The oracle here is this file's own geometry (boxes of the furniture, projected, then tested against the label's rectangle),
// not the placer's: the placer and its check must not share a bug.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildOffice } from '../../src/core/office.js'
import { buildRoster } from '../../src/core/roster.js'
import * as scene from '../../src/scene/index.js'
import * as labels from '../../src/scene/labels.js'
import { DESK_Z, SEAT_Z, TD, projectAt } from '../../src/scene/constants.js'
import { whiteboard } from '../../src/scene/base.js'
import { hslc } from '../../src/scene/color.js'
import { SCENE_CSS } from '../../src/ui/sceneStyles.js'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const { DECOR_OFF, boardAnchors, decorMap, fitScale, layoutScene, placeLabels, spriteBoxes, toSceneModel } = scene
const NOW = 1_800_000_000_000
const NAMES = ['ceo', 'designer', 'builder', 'reviewer', 'writer', 'growth', 'sales', 'analyst', 'scout', 'support', 'legal', 'treasurer', 'ops', 'photographer', 'tutor']
const SLUGS = ['alpha', 'beta', 'gamma', 'delta', 'omega', 'sigma', 'kappa', 'theta']
const LONG = ['customer-portal-redesign', 'quarterly-finance-report', 'mobile-checkout-rewrite', 'internal-docs-migration', 'partner-onboarding-flow', 'data-warehouse-cleanup', 'marketing-site-refreshed', 'support-macros-overhaul']

function office(nBots, slugs) {
  const rows = Array.from({ length: nBots }, (_, i) => ({ name: NAMES[i % NAMES.length] + (i < NAMES.length ? '' : String(i)), description: 'Generalist.', last_session: null, worker_session: i % 4 === 1 ? { id: `w${i}`, source: 'kanban', last_active: NOW / 1000 - 30 } : null }))
  const names = rows.map(r => r.name)
  const boards = slugs.map((slug, j) => ({
    slug, createdAt: NOW / 1000 - (60 - j) * 86400,
    tasks: Array.from({ length: 6 }, (_, k) => {
      const status = ['done', 'done', 'running', 'blocked', 'todo', 'running'][k]
      const mine = names.filter((_, i) => i % slugs.length === j)
      return { id: `${slug}-${k}`, title: `T${k + 1} task`, status, assignee: mine.length ? mine[k % mine.length] : null, createdAt: NOW / 1000 - 7200, startedAt: NOW / 1000 - 3000, heartbeatAt: status === 'running' ? NOW / 1000 - 20 : null }
    })
  }))
  return buildOffice(buildRoster({ profiles: rows }, NOW), { ok: true, boards, ops: {} }, NOW)
}

/* ---------- the oracle: projected boxes of the furniture, as convex polygons, in stage pixels ---------- */
function hull(points) {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lo = []
  const up = []
  for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p) }
  for (const p of pts.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p) }
  return lo.slice(0, -1).concat(up.slice(0, -1))
}
const inPoly = (pt, poly) => {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}
const crosses = (a, b, c, d) => {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)
}
function rectOnPoly(r, poly) {
  const c = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]]
  if (c.some(p => inPoly(p, poly))) return true
  if (poly.some(p => p[0] > r.x0 && p[0] < r.x1 && p[1] > r.y0 && p[1] < r.y1)) return true
  for (let i = 0; i < 4; i++) for (let j = 0; j < poly.length; j++) if (crosses(c[i], c[(i + 1) % 4], poly[j], poly[(j + 1) % poly.length])) return true
  return false
}
function furniture(layout, S) {
  const { ox, oy } = layout.origin
  const P = (x, y, z) => projectAt(ox, oy, x, y, z).map(v => v * S)
  const box = (x, y, z, dx, dy, h) => hull([[x, y], [x + dx, y], [x + dx, y + dy], [x, y + dy]].flatMap(([a, b]) => [P(a, b, z), P(a, b, z + h)]))
  const out = []
  for (const p of layout.pods) {
    out.push({ what: `table of ${p.b.slug}`, poly: box(p.x0, p.y0, 0, p.w, TD, DESK_Z + 16) })
    for (const s of p.seats) out.push({ what: `chair of ${p.b.slug}`, poly: box(s.x - 0.35, s.y - 0.3, 0, 0.7, 0.6, SEAT_Z + 14) })
    if (p.wx0 != null) out.push({ what: `board of ${p.b.slug}`, poly: [P(p.wx0 + 0.2, 0, 67), P(p.wx0 + p.ww - 0.2, 0, 67), P(p.wx0 + p.ww - 0.2, 0, 29), P(p.wx0 + 0.2, 0, 29)] })
  }
  return out
}

/* the page measures the label in its fonts; here an estimate of the same label (11 px, 6.6 px a letter) */
const sizesOf = slug => {
  const text = Math.ceil(slug.length * 6.6)
  return [
    { w: 9 + 8 + 7 + text + 7 + 14 + 9, min: 9 + 8 + 7 + 24 + 7 + 14 + 9, h: 24, mode: 'full' },
    { w: 9 + 8 + 7 + text + 9, min: 9 + 8 + 7 + 24 + 9, h: 24, mode: 'short' },
    { w: 24, h: 24, mode: 'dot' }
  ]
}

function placeIslands({ bots, slugs, stageW, stageH }) {
  const off = office(bots, slugs)
  const model = toSceneModel(off, { nowMs: NOW, night: false, accent: [61, 123, 253], decor: DECOR_OFF })
  const layout = layoutScene(model)
  const people = layout.pods.reduce((n, p) => n + p.seats.filter(s => s.agent).length, 0) + layout.lounge.seats.length
  const view = fitScale({ availW: stageW, availH: stageH, W: layout.W, H: layout.H, dpr: 1, people })
  if (view.mode !== 'scene') return null
  const S = view.scale
  const sprites = spriteBoxes(layout)
  const frac = decorMap(layout, null)
  const bas = boardAnchors(layout)
  const islands = layout.pods.map((p, i) => ({ key: p.b.slug, sizes: sizesOf(p.b.slug), spots: labels.islandSpots?.(bas[i]) ?? [{ a: [bas[i].sx, bas[i].sy], span: (p.w / 2) * 16 }] }))
  const solids = typeof labels.solidRects === 'function' ? labels.solidRects(layout) : undefined   // the placer is given the furniture once it knows how to read it
  const res = placeLabels({ agents: [], islands, sprites, frac, solids, S, size: { w: layout.W * S, h: layout.H * S } })
  return { layout, S, res, sprites }
}

/** Every island label that covers something, as « label -> what ». */
function coverings(r) {
  const bad = []
  const things = furniture(r.layout, r.S)
  for (const [key, got] of r.res.islands) {
    for (const f of things) if (f.what !== `board of ${key}` && rectOnPoly(got.rect, f.poly)) bad.push(`${key} -> ${f.what}`)   // its own board may carry its label
    for (const s of r.sprites) if (got.rect.x0 < s.x1 * r.S && got.rect.x1 > s.x0 * r.S && got.rect.y0 < s.y1 * r.S && got.rect.y1 > s.y0 * r.S) bad.push(`${key} -> ${s.name}`)
    for (const [k2, g2] of r.res.islands) if (k2 < key && got.rect.x0 < g2.rect.x1 && got.rect.x1 > g2.rect.x0 && got.rect.y0 < g2.rect.y1 && got.rect.y1 > g2.rect.y0) bad.push(`${key} -> label ${k2}`)
  }
  return bad
}

const CASES = []
for (const projects of [2, 4, 6, 8]) for (const bots of [0, 13, 30]) for (const stageW of [1000, 1900]) for (const long of [false, true]) CASES.push({ projects, bots, stageW, long })

test('an island label covers no desk, chair, board, character or other label of the room', () => {
  let measured = 0
  const bad = []
  for (const c of CASES) {
    const r = placeIslands({ bots: c.bots, slugs: (c.long ? LONG : SLUGS).slice(0, c.projects), stageW: c.stageW, stageH: c.stageW > 1500 ? 900 : 760 })
    if (!r) continue
    measured++
    for (const b of coverings(r)) bad.push(`${c.projects}p ${c.bots}b ${c.stageW}${c.long ? ' long' : ''}: ${b}`)
  }
  assert.ok(measured > 40, `${measured} rooms measured`)
  assert.deepEqual(bad.slice(0, 8), [], `${bad.length} island labels on something`)
})

/* ---------- the placer on rectangles ---------- */
const { placeIsland, islandSpots } = labels
const rectIndex = rects => ({ hit: (r, g = 0) => rects.some(b => r.x0 < b.x1 + g && r.x1 > b.x0 - g && r.y0 < b.y1 + g && r.y1 > b.y0 - g) })
const FULL = [{ w: 120, min: 70, h: 24, mode: 'full' }, { w: 96, min: 56, h: 24, mode: 'short' }, { w: 24, h: 24, mode: 'dot' }]
const floorAt = (x, y, span = 40) => ({ a: [x, y], span, kind: 'floor' })

test('placeIsland: nothing in the way, the label hangs just under the middle of its edge, in its fullest size', () => {
  const got = placeIsland({ sizes: FULL, spots: [floorAt(300, 200)], solid: rectIndex([]) })
  assert.equal(got.mode, 'full')
  assert.equal(got.clear, true)
  assert.equal(got.kind, 'floor')
  assert.equal(got.w, 120)
  assert.equal(got.cut, false)
  assert.equal(got.rect.y0 - got.edge.y, 3, 'the stem is the shortest it can be')
  assert.equal((got.rect.x0 + got.rect.x1) / 2, 300)
})

test('placeIsland: a label never covers a solid, whatever the size it ends up in', () => {
  // a wall of rectangles right under the edge, with one gap far to the right
  const solids = []
  for (let y = 203; y < 420; y += 10) for (let x = 200; x < 420; x += 10) if (x < 340) solids.push({ x0: x, y0: y, x1: x + 10, y1: y + 10 })
  const got = placeIsland({ sizes: FULL, spots: [floorAt(300, 200, 100)], solid: rectIndex(solids) })
  assert.ok(got.clear)
  assert.equal(rectIndex(solids).hit(got.rect, 0), false, 'covers nothing')
})

test('placeIsland: a name too long for the room it has is ellipsised on purpose (cut), never below its minimum, never over the neighbour', () => {
  // 90 px of room between two solids
  const solids = [{ x0: 200, y0: 150, x1: 250, y1: 400 }, { x0: 340, y0: 150, x1: 400, y1: 400 }]
  const got = placeIsland({ sizes: FULL, spots: [floorAt(295, 200, 0)], solid: rectIndex(solids) })
  assert.ok(got.clear)
  assert.equal(got.cut, true)
  assert.ok(got.w < 120 && got.w >= 56, `${got.w} px`)
  assert.equal(rectIndex(solids).hit(got.rect, 0), false)
})

test('placeIsland: a floor with no room takes the head of its board on the wall; the floor wins when it has room', () => {
  const sizes = [{ w: 90, min: 60, h: 24, mode: 'full' }, { w: 24, h: 24, mode: 'dot' }]
  const wall = { a: [300, 60], span: 30, drop: [2, 40], kind: 'wall' }
  const jammed = rectIndex([{ x0: 0, y0: 190, x1: 600, y1: 400 }])   // the floor: nothing free
  const a = placeIsland({ sizes, spots: [floorAt(300, 200), wall], solid: jammed })
  assert.equal(a.kind, 'wall')
  assert.equal(a.mode, 'full')
  const b = placeIsland({ sizes, spots: [floorAt(300, 200), wall], solid: rectIndex([]) })
  assert.equal(b.kind, 'floor')
  // a ring alone on the floor loses to a name on the wall
  const tight = rectIndex([{ x0: 0, y0: 190, x1: 285, y1: 400 }, { x0: 316, y0: 190, x1: 600, y1: 400 }])
  assert.equal(placeIsland({ sizes, spots: [floorAt(300, 200, 0), wall], solid: tight }).kind, 'wall')
})

test('placeIsland: nowhere to go, it stays at the middle of its edge as the smallest size (the filter stays reachable) and says so', () => {
  const got = placeIsland({ sizes: FULL, spots: [floorAt(300, 200)], solid: rectIndex([{ x0: 0, y0: 0, x1: 900, y1: 900 }]) })
  assert.equal(got.clear, false)
  assert.equal(got.mode, 'dot')
})

test('placeIsland: the dots of the agents weigh little: a spot without one is preferred, one with it is taken when nothing else is free', () => {
  const dot = { x0: 280, y0: 203, x1: 320, y1: 230 }
  const free = placeIsland({ sizes: [FULL[2]], spots: [floorAt(300, 200, 40)], solid: rectIndex([]), soft: [dot] })
  assert.equal(free.rect.x0 < dot.x1 && free.rect.x1 > dot.x0 && free.rect.y0 < dot.y1 && free.rect.y1 > dot.y0, false, 'it moved off the dot')
})

test('placeIsland: same input, same answer', () => {
  const solids = rectIndex([{ x0: 250, y0: 203, x1: 330, y1: 260 }])
  assert.deepEqual(placeIsland({ sizes: FULL, spots: [floorAt(300, 200)], solid: solids }), placeIsland({ sizes: FULL, spots: [floorAt(300, 200)], solid: solids }))
})

test('solidRects: the desk and the chairs of every island are solid, and a board carries the name of its island', () => {
  const off = office(13, SLUGS.slice(0, 4))
  const layout = layoutScene(toSceneModel(off, { nowMs: NOW, night: false, decor: DECOR_OFF }))
  const solids = labels.solidRects(layout)
  const { ox, oy } = layout.origin
  for (const p of layout.pods) {
    const [x, y] = projectAt(ox, oy, p.x0 + p.w / 2, p.y0 + TD / 2, 10)   // the middle of its desk
    assert.ok(solids.some(r => r.x0 <= x && r.x1 >= x && r.y0 <= y && r.y1 > y), `desk of ${p.b.slug}`)
    assert.ok(solids.some(r => r.board === p.b.slug), `board of ${p.b.slug}`)
    for (const s of p.seats) { const [cx, cy] = projectAt(ox, oy, s.x, s.y, 8); assert.ok(solids.some(r => r.x0 <= cx && r.x1 >= cx && r.y0 <= cy && r.y1 > cy), 'a chair') }
  }
  assert.ok(solids.every(r => r.x1 > r.x0 && r.y1 > r.y0))
})

test('islandSpots: the floor first, then the head of the board; a board has the same slope as the edge', () => {
  const [floor, wall] = islandSpots({ sx: 10, sy: 20, span: 30, wx: 40, wy: 5, wspan: 25 })
  assert.deepEqual([floor.kind, wall.kind], ['floor', 'wall'])
  assert.deepEqual(floor.a, [10, 20])
  assert.deepEqual(wall.a, [40, 5])
  assert.ok(wall.drop[0] >= 0, 'on the board, not above it')
})

test('a name too long is ellipsised by the stylesheet (the whole name stays in the title and the accessible name), the ring and the dot never are', () => {
  assert.match(SCENE_CSS, /\.oc-zone b\{[^}]*min-width:0[^}]*overflow:hidden[^}]*text-overflow:ellipsis/)
  const scene = readFileSync(new URL('../../src/ui/OfficeScene.jsx', import.meta.url), 'utf8')
  const island = scene.match(/function Island\([\s\S]*?\n}\n/)[0]
  assert.match(island, /title=\{t\('ux\.isl\.filter', board\.slug\)\}/, 'the whole name in the tooltip')
  assert.match(island, /aria-label=\{`\$\{t\('ux\.dock\.chip', board\.slug, progress\)\}/, 'and in the accessible name')
  assert.doesNotMatch(SCENE_CSS, /\.oc-ring\{[^}]*overflow:hidden/)
})

test('the whiteboard of a project wears the colour of its rug on its top bar, only in the second art direction', () => {
  const pod = { b: { counts: { todo: 2, running: 1, done: 3 } }, wx0: 2, ww: 4, hue: 200 }
  const plain = whiteboard(pod)
  const tinted = whiteboard(pod, 16, true)
  const classic = whiteboard(pod, 16, false)
  let moved = 0
  for (let z = plain.z0; z <= plain.z1; z += 0.5) {
    for (let x = plain.s0; x <= plain.s1; x += 0.5) {
      assert.deepEqual(classic.f(x, z), plain.f(x, z), 'the first art direction is untouched')
      if (JSON.stringify(tinted.f(x, z)) !== JSON.stringify(plain.f(x, z))) {
        moved++
        assert.ok(plain.z1 - z < 3.4, 'only the top bar changes')
        assert.deepEqual(tinted.f(x, z), hslc(200, 55, 50))
      }
    }
  }
  assert.ok(moved > 20, `${moved} samples of the bar`)
})

test('the first art direction is untouched: the base and a frame of a room with boards are the bytes they were before the boards got their colour', () => {
  const agent = (name, state, home) => ({ name, label: name, state, home, task: null, badge: null, tag: null })
  const o = { agents: ['working', 'waiting', 'idle', 'active', 'working', 'offline', 'idle'].map((s, i) => agent('a' + i, s, 'b' + (i % 3))), boards: [0, 1, 2].map(i => ({ slug: 'b' + i, counts: { todo: 2, running: 1, done: 3 }, total: 6, blocked: [] })), ops: null }
  const sha = d => createHash('sha1').update(d).digest('hex')
  const got = [false, true].map(night => {
    const model = toSceneModel(o, { nowMs: 1e12, classic: true, night })
    const layout = layoutScene(model)
    const base = scene.buildBase(layout, model)
    return [sha(base.d), sha(scene.drawScene(layout, base, model, 0).d)]
  })
  assert.deepEqual(got, [['1039ff4c9f0cc0e259ef4b568ef566f8456f4f37', '7f96b6566477fcc763d262d2af10455e79eac89c'], ['bd63d096016a7bf31d455281dccf924c5b5dcc4c', '14e91780fc6e83aed0d17e0787e03dedcb2e319d']])
})

test('solidRects covers every corner of the projected desks and chairs (each strip of 2 px is as wide as the furniture anywhere in it)', () => {
  let missed = 0
  for (const n of [2, 5, 8]) {
    const layout = layoutScene(toSceneModel(office(13, SLUGS.slice(0, n)), { nowMs: NOW, night: false, decor: DECOR_OFF }))
    const rects = labels.solidRects(layout)
    const { ox, oy } = layout.origin
    const corners = (x, y, dx, dy, h) => [[x, y], [x + dx, y], [x + dx, y + dy], [x, y + dy]].flatMap(([a, b]) => [projectAt(ox, oy, a, b, 0), projectAt(ox, oy, a, b, h)])
    for (const p of layout.pods) {
      const pts = [...corners(p.x0, p.y0, p.w, TD, DESK_Z + 16), ...p.seats.flatMap(s => corners(s.x - 0.35, s.y - 0.3, 0.7, 0.6, SEAT_Z + 14))]
      for (const [x, y] of pts) if (!rects.some(r => x >= r.x0 - 0.01 && x <= r.x1 + 0.01 && y >= r.y0 - 0.01 && y <= r.y1 + 0.01)) missed++
    }
  }
  assert.equal(missed, 0, `${missed} corners outside every rectangle`)
})

test('placeIsland: a long name whose floor is taken finds its board without testing every width (a bounded number of probes)', () => {
  let probes = 0
  const jam = [{ x0: 0, y0: 100, x1: 800, y1: 600 }]
  const solid = { hit: (r, g = 0) => { probes++; return jam.some(b => r.x0 < b.x1 + g && r.x1 > b.x0 - g && r.y0 < b.y1 + g && r.y1 > b.y0 - g) } }
  const sizes = [{ w: 226, min: 108, h: 24, mode: 'full' }, { w: 190, min: 73, h: 24, mode: 'short' }, { w: 24, h: 24, mode: 'dot' }]
  const got = placeIsland({ sizes, spots: [floorAt(400, 190, 112), { a: [400, 60], span: 80, drop: [2, 60], kind: 'wall' }], solid, gap: 2 })
  assert.deepEqual([got.kind, got.mode, got.w], ['wall', 'full', 226])
  assert.ok(probes < 20000, `${probes} probes (every width of every size, every column and every drop: about 100 000)`)
})

test('an island label is sized border to border: the width the placer gives it is the width it takes, whatever the host\'s box-sizing', () => {
  assert.match(SCENE_CSS, /\.oc-zone\{[^}]*box-sizing:border-box/)
})
