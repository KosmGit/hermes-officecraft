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
    { w: 9 + 8 + 7 + text + 7 + 14 + 9, h: 24, mode: 'full' },
    { w: 9 + 8 + 7 + text + 9, h: 24, mode: 'short' },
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
  const islands = layout.pods.map((p, i) => ({ key: p.b.slug, sizes: sizesOf(p.b.slug), a: [bas[i].sx, bas[i].sy], span: (p.w / 2) * 16 }))
  const solids = typeof labels.solidRects === 'function' ? labels.solidRects(layout) : undefined   // the placer is given the furniture once it knows how to read it
  const res = placeLabels({ agents: [], islands, sprites, frac, solids, S, size: { w: layout.W * S, h: layout.H * S } })
  return { layout, S, res, sprites }
}

/** Every island label that covers something, as « label -> what ». */
function coverings(r) {
  const bad = []
  const things = furniture(r.layout, r.S)
  for (const [key, got] of r.res.islands) {
    for (const f of things) if (rectOnPoly(got.rect, f.poly)) bad.push(`${key} -> ${f.what}`)
    for (const s of r.sprites) if (got.rect.x0 < s.x1 * r.S && got.rect.x1 > s.x0 * r.S && got.rect.y0 < s.y1 * r.S && got.rect.y1 > s.y0 * r.S) bad.push(`${key} -> ${s.name}`)
    for (const [k2, g2] of r.res.islands) if (k2 < key && got.rect.x0 < g2.rect.x1 && got.rect.x1 > g2.rect.x0 && got.rect.y0 < g2.rect.y1 && got.rect.y1 > g2.rect.y0) bad.push(`${key} -> label ${k2}`)
  }
  return bad
}

const CASES = []
for (const projects of [2, 4, 6, 8]) for (const bots of [0, 13, 30]) for (const stageW of [1000, 1900]) for (const long of [false, true]) CASES.push({ projects, bots, stageW, long })

// todo until the placer reads the furniture: on today's placement the label of a back row hangs on the desks of the row in front of it
test('an island label covers no desk, chair, board, character or other label of the room', { todo: !labels.solidRects }, () => {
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
