/* Labels of the scene: what a label says and WHERE it sits. Pure: no DOM, no clock, no SDK, no React. The page measures the
   width of each label (the font and the language decide it), gives the sprites and the decor map of the scene, and applies the answer.

   One information per label: the name and the card's code (the time, the state word and the grade are in the tooltip and the Agent
   tab). Each label is PLACED, in priority order (selected > waits for you > silent > works > active, then name):
     - never on a character, never on another label, never on the dot of another agent (hard);
     - as little decor as possible (the decor map: furniture and pictures of the scene's geometry + contrasted wall details);
     - nearer to its own character than to any other (a label above the wrong head would name the wrong agent);
     - a leader line when it had to move away from its character;
     - no free spot: the label folds into its dot (colour kept); the selected one never folds.
   An island label sits on the FRONT EDGE of its rug and slides only along that edge. */
import { agentSprite } from './agent.js'
import { floorProps } from './floorprops.js'
import { loungeFurniture } from './layout.js'
import { restPose } from './wander.js'
import { DESK_Z, SEAT_Z, TD, TH2, TW2, WH, projectAt } from './constants.js'

/** What a label says: the display name and the card's code (nothing else; no state word, no time, no count). */
export function labelOf(agent, tag) {
  const out = { name: String(agent?.label || agent?.name || ''), code: tag && (tag.kind === 'working' || tag.kind === 'waiting' || tag.kind === 'stale') ? tag.ref || '' : '' }
  // the two facts a bot with several cards adds to its label, both optional so a single card reads exactly as before:
  // `more` = running cards besides the main one (the page writes « +N »), `quiet` = the label carries the sign of a silent card
  if (tag?.more) out.more = tag.more
  if (tag?.quiet?.length) out.quiet = true
  // a bot at work that also has a card blocked for the user: the label carries the « waits for you » sign beside its state
  if (tag?.wait) out.wait = true
  return out
}

/** Priority of a label when two compete (lower wins): selected, waits for you, silent, works, active, the rest. Same order as src/core/hud.js foldRank (tested). */
const RANK = { waiting: 0, stale: 1, working: 2, active: 3 }
export const labelRank = ({ selected, state }) => (selected ? -1 : Object.hasOwn(RANK, state) ? RANK[state] : 4)

/** Size of a folded label (its dot), CSS px, border included. */
export const DOT = 15   // an 11 px state sign, 1 px of padding and the border

/* ---------- the geometry of the scene, in art pixels ---------- */

const inPoly = (pt, poly) => {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}
function hull(points) {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lo = []
  const up = []
  for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p) }
  for (const p of pts.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p) }
  return lo.slice(0, -1).concat(up.slice(0, -1))
}

/** The boxes of the characters (bubble and crystal included: two frames of the sprite), in art pixels: [{ name, state, x0, y0, x1, y1 }]. */
export function spriteBoxes(layout, opt) {
  const { ox, oy } = layout.origin
  const out = []
  const add = (a, x, y, z, facing, kind, pose = null) => {
    let x0 = 99
    let x1 = -99
    let y0 = 99
    let y1 = -99
    const o = pose && opt ? { ...opt, pose } : opt
    for (const f of [0, 2]) {
      for (const k of agentSprite(a, facing, f, kind, o).m.keys()) {
        const dx = (k & 511) - 256
        const dy = (k >> 9) - 128
        x0 = Math.min(x0, dx); x1 = Math.max(x1, dx); y0 = Math.min(y0, dy); y1 = Math.max(y1, dy)
      }
    }
    const [ax, ay] = projectAt(ox, oy, x, y, z).map(Math.round)
    out.push({ name: a.name, state: a.state, x0: ax + x0 - 2, y0: ay + y0 - 2, x1: ax + x1 + 3, y1: ay + y1 + 3 })
  }
  for (const p of layout.pods) for (const s of p.seats) if (s.agent) add(s.agent, s.x, s.y, SEAT_Z, s.row ? 'back' : 'front')
  // a bot of the room is boxed with its pose (an activity makes it wider or taller); one that walks is listed at its goal, standing
  const night = Boolean(opt?.night)
  for (const s of layout.lounge.seats) {
    const pose = s.walking ? 'walk' : opt?.art ? (s.pose !== undefined ? s.pose : restPose(s.agent, s, night)) : null
    if (s.walking) add(s.agent, s.x, s.y, s.z ?? SEAT_Z, s.facing ?? 'back', undefined, pose)
    else if (s.kind === 'sofa') add(s.agent, s.x, s.y, 6, 'front', 'sofa', pose)
    else add(s.agent, s.x, s.y, s.z ?? 7, s.facing ?? 'back', undefined, pose)
  }
  return out
}

/** Furniture and wall pictures as polygons (art pixels): the same geometry draw.js and base.js use. */
function decorHulls(layout) {
  const { ox, oy } = layout.origin
  const P = (x, y, z) => projectAt(ox, oy, x, y, z)
  const boxHull = (x, y, z, dx, dy, h) => hull([[x, y], [x + dx, y], [x + dx, y + dy], [x, y + dy]].flatMap(([a, b]) => [P(a, b, z), P(a, b, z + h)]))
  const L0 = layout.lounge.x0
  const H = [boxHull(0.2, 0.15, 0, 0.7, 0.55, 46)]
  ;(layout.furniture || []).forEach((ax, i, a) => H.push(i === 0 && a.length > 1 ? boxHull(ax - 0.65, 0.05, 0, 1.3, 0.4, 40) : boxHull(ax - 0.5, 0.05, 0, 1, 0.6, 40)))
  H.push(boxHull(L0 + 0.25, 0.05, 0, 2.3, 0.55, 28), boxHull(L0 + 2.7, 0.1, 0, 0.4, 0.4, 30))
  for (const p of layout.pods) {
    H.push(Object.assign(boxHull(p.x0, p.y0, 0, p.w, TD, DESK_Z + 16), { pod: p.b.slug }))
    if (p.wx0 != null) H.push(Object.assign([P(p.wx0 + 0.2, 0, 67), P(p.wx0 + p.ww - 0.2, 0, 67), P(p.wx0 + p.ww - 0.2, 0, 29), P(p.wx0 + 0.2, 0, 29)], { board: p.b.slug }))
  }
  H.push(boxHull(L0 + 0.35, 1.4, 0, 3.1, 1.05, 22), boxHull(L0 + 1.1, 3.0, 0, 1.6, 0.8, 9))
  if (layout.lounge.blocks) {
    for (const f of loungeFurniture(layout)) if (f.kind !== 'sofa') H.push(boxHull(f.x, f.y, 0, f.w, f.d, f.h))
  } else {
    for (const s of layout.lounge.seats) if (s.kind === 'arm') H.push(boxHull(s.x - 0.35, s.y - 0.3, 0, 0.7, 0.75, 16))
  }
  H.push(boxHull(layout.you.x - 0.6, layout.you.y - 0.35, 12, 1.2, 1.4, DESK_Z + 12), boxHull(0.2, layout.Y - 0.95, 0, 0.7, 0.7, 34))
  // the meeting table and the plants of the front of the room
  for (const f of floorProps(layout)) H.push(f.kind === 'table' ? boxHull(f.x - 0.9, f.y - 0.95, 0, 1.8, 1.9, 24) : boxHull(f.x - 0.3, f.y - 0.3, 0, 0.6, 0.6, 32))
  return H
}

/**
 * What a label may never cover: the furniture of the room (desks, chairs, boards, the common room's pieces) as rectangles of art pixels,
 * horizontal strips of the projected solids ({ x0, y0, x1, y1 }, 2 px high). Rectangles, so the placer works on rectangles whatever the art is.
 */
export function solidRects(layout) {
  const { ox, oy } = layout.origin
  const P = (x, y, z) => projectAt(ox, oy, x, y, z)
  const hulls = decorHulls(layout)
  for (const p of layout.pods) {
    for (const s of p.seats) hulls.push(Object.assign(hull([[s.x - 0.35, s.y - 0.3], [s.x + 0.35, s.y - 0.3], [s.x + 0.35, s.y + 0.3], [s.x - 0.35, s.y + 0.3]].flatMap(([a, b]) => [P(a, b, 0), P(a, b, SEAT_Z + 14)])), { pod: p.b.slug }))
  }
  const out = []
  for (const h of hulls) {
    const ys = h.map(q => q[1])
    for (let y = Math.floor(Math.min(...ys)); y < Math.ceil(Math.max(...ys)); y += 2) {
      // the whole strip [y, y + 2], not its middle line: the polygon's widest point in it is on one of its two edges or a corner inside it
      let x0 = Infinity
      let x1 = -Infinity
      for (const [xv, yv] of h) if (yv >= y && yv <= y + 2) { x0 = Math.min(x0, xv); x1 = Math.max(x1, xv) }
      for (const yc of [y, y + 2]) {
        for (let i = 0, j = h.length - 1; i < h.length; j = i++) {
          const [xi, yi] = h[i]
          const [xj, yj] = h[j]
          if (yi === yj || yc < Math.min(yi, yj) || yc > Math.max(yi, yj)) continue
          const x = xi + ((yc - yi) * (xj - xi)) / (yj - yi)
          x0 = Math.min(x0, x)
          x1 = Math.max(x1, x)
        }
      }
      if (x1 >= x0) out.push({ x0: Math.floor(x0), y0: y, x1: Math.max(Math.ceil(x1), Math.floor(x0) + 1), y1: y + 2, ...(h.board !== undefined ? { board: h.board } : {}), ...(h.pod !== undefined ? { pod: h.pod } : {}) })
    }
  }
  return out
}

/**
 * The decor map: 1 = furniture, a picture on a wall, or any contrasted detail of the walls (glazing, boards, clock, pigeon-holes).
 * `d`: the baked base's pixels (RGBA, W x H). Returns a function `frac(rect)` -> share of the rectangle (art pixels) that is decor, 0..1.
 */
export function decorMap(layout, d) {
  const { W, H, X, Y } = layout
  const { ox, oy } = layout.origin
  const P = (x, y, z) => projectAt(ox, oy, x, y, z)
  const m = new Uint8Array(W * H)
  for (const h of decorHulls(layout)) {
    const xs = h.map(p => p[0])
    const ys = h.map(p => p[1])
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(H, Math.ceil(Math.max(...ys))); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(W, Math.ceil(Math.max(...xs))); x++) if (inPoly([x + 0.5, y + 0.5], h)) m[y * W + x] = 1
    }
  }
  if (d && d.length >= W * H * 4) {
    const walls = [[P(0, 0, 0), P(X, 0, 0), P(X, 0, WH), P(0, 0, WH)], [P(0, 0, 0), P(0, Y, 0), P(0, Y, WH), P(0, 0, WH)]]
    const df = (i, j) => Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2])
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = (y * W + x) * 4
        if (d[i + 3] < 200) continue
        const wi = walls.findIndex(w => inPoly([x + 0.5, y + 0.5], w))
        if (wi < 0) continue
        const u = wi === 0 ? (x + 0.5 - ox) / TW2 : -(x + 0.5 - ox) / TW2
        const z = oy + u * TH2 - y   // height on that wall
        if (z < 4 || (z > 18 && z < 24)) continue   // skirting and rail: plain wall
        let e = 0
        for (const j of [i - 4, i + 4, i - 4 * W, i + 4 * W]) if (d[j + 3] >= 200) e = Math.max(e, df(i, j))
        if (e > 90) for (let k = -1; k <= 1; k++) for (let l = -1; l <= 1; l++) m[(y + k) * W + x + l] = 1
      }
    }
  }
  return rect => {
    let n = 0
    let hit = 0
    for (let y = Math.floor(rect.y0); y < rect.y1; y += 2) {
      for (let x = Math.floor(rect.x0); x < rect.x1; x += 2) {
        n++
        const ax = Math.floor(x)
        const ay = Math.floor(y)
        if (ax >= 0 && ay >= 0 && ax < W && ay < H && m[ay * W + ax]) hit++
      }
    }
    return n ? hit / n : 0
  }
}

/* ---------- placement, in stage pixels (art pixels x scale) ---------- */

const hits = (a, b, g = 0) => a.x0 < b.x1 + g && a.x1 > b.x0 - g && a.y0 < b.y1 + g && a.y1 > b.y0 - g
const gapOf = (r, b) => Math.hypot(Math.max(b.x0 - r.x1, r.x0 - b.x1, 0), Math.max(b.y0 - r.y1, r.y0 - b.y1, 0))
/** Margin kept to the stage's edge, CSS px. */
const M = 4

/** A bucket index over rectangles: `hit(r, gap)` says whether `r` (plus a margin) touches any of them, looking only at the buckets it spans. */
function indexOf(rects, cell = 32) {
  const grid = new Map()
  const at = (i, j) => `${i},${j}`
  const add = r => {
    for (let i = Math.floor(r.x0 / cell); i <= Math.floor(r.x1 / cell); i++) {
      for (let j = Math.floor(r.y0 / cell); j <= Math.floor(r.y1 / cell); j++) {
        const k = at(i, j)
        if (!grid.has(k)) grid.set(k, [])
        grid.get(k).push(r)
      }
    }
  }
  rects.forEach(add)
  return {
    add,
    hit: (r, g = 0) => {
      for (let i = Math.floor((r.x0 - g) / cell); i <= Math.floor((r.x1 + g) / cell); i++) {
        for (let j = Math.floor((r.y0 - g) / cell); j <= Math.floor((r.y1 + g) / cell); j++) {
          for (const b of grid.get(at(i, j)) || []) if (hits(r, b, g)) return true
        }
      }
      return false
    }
  }
}

/** The widths a label may take, widest first: its natural width, then narrower by steps of 4 down to `min` (the name is ellipsised), by size in turn. */
function widthsOf(sizes) {
  const out = []
  for (const [g, v] of sizes.entries()) {
    const w = Math.ceil(v.w)
    const min = Math.min(w, Math.ceil(v.min ?? v.w))
    for (let x = w; x >= min; x -= 4) out.push({ w: x, h: v.h, mode: v.mode || 'full', cut: x < w, g })
    if (min < w && (w - min) % 4) out.push({ w: min, h: v.h, mode: v.mode || 'full', cut: true, g })
  }
  return out
}

/** Slope of an island's front edge on screen (art pixels: 8 down for 16 across). */
const SLOPE = TH2 / TW2

/**
 * The places an island's label may take, in art pixels (from `boardAnchors`): under the front edge of its rug, else on its board at the top of the
 * back wall (a label sits on its own board and never on another's).
 */
export const islandSpots = b => [
  { a: [b.sx, b.sy], span: b.span, kind: 'floor' },
  { a: [b.wx, b.wy], span: b.wspan, drop: [2, 60], kind: 'wall' }
]

/** The rank of a label's mode when two places compete: a name that reads beats a ring alone. */
const MODE_RANK = { full: 0, short: 1, dot: 3 }

/**
 * The label of ONE island, placed on rectangles (stage pixels). `spots` are the places it may take, the best first, each a segment of an edge the label
 * hangs under: `a` the middle of the segment, `span` how far its middle may slide each way, `drop` [first, last] how far under the segment (the
 * first is preferred; negative = over it), `kind` 'floor' (the front edge of its rug) or 'wall' (the top edge of its board), which the page styles.
 * It takes the nearest spot where it covers NOTHING: `solid` is what may never be covered (anything with `hit(rect, gap)`: the furniture, the characters,
 * the labels already placed), `soft` what it should avoid but may cover if it must (the dots of the agents: they move).
 * Its sizes come widest first (full, short, dot); a size that does not fit is tried narrower (`min`: the name is ellipsised), then the next size.
 * On every spot the first size that fits wins; between spots a name that reads (full, short) beats a ring alone, then the order of `spots`.
 * -> { rect, edge: { x, y } (the point of the edge above the label's middle), kind, mode, w, cut (the name is ellipsised), clear }
 * Nothing fits anywhere: the smallest size at the middle of the first spot (`clear` false).
 */
export function placeIsland({ sizes, spots, a, span, drop, solid, soft = [], inside = () => true, gap = 1 }) {
  const list = widthsOf(sizes)
  const tries = (spots || [{ a, span, drop, kind: 'floor' }]).map((sp, order) => {
    const [first, last] = sp.drop || [3, 56]
    const edgeAt = x => ({ x, y: sp.a[1] + (x - sp.a[0]) * SLOPE })
    const fit = v => {
      let best = null
      // a column k away costs at least 0.3 k: once the best costs no more, no column further out can beat it
      for (let k = 0; k <= sp.span && !(best && best.c <= k * 0.3); k += 4) {
        for (const cx of k ? [sp.a[0] + k, sp.a[0] - k] : [sp.a[0]]) {
          const e = edgeAt(cx)
          for (let i = 0; i <= (last - first) / 2; i++) {   // the nearest free spot of this column to its preferred drop
            const off = first + i * 2
            const r = { x0: cx - v.w / 2, y0: e.y + off, x1: cx + v.w / 2, y1: e.y + off + v.h }
            if (!inside(r) || solid.hit(r, gap)) continue
            const c = i * 2 + k * 0.3 + soft.filter(q => hits(r, q, 1)).length * 25
            if (!best || c < best.c) best = { c, r, edge: e }
            break
          }
        }
      }
      return best
    }
    const won = (v, best) => ({ rect: best.r, edge: best.edge, kind: sp.kind || 'floor', mode: v.mode, w: v.w, cut: v.cut, clear: true, rank: (MODE_RANK[v.mode] ?? 2) + order * 0.5 })
    // within a size a narrower label fits wherever a wider one does (same middle, a smaller rectangle): the full width first, then the
    // narrowest, and the widest that fits in between is found by halving
    for (let s = 0; s < list.length;) {
      let e = s
      while (e + 1 < list.length && list[e + 1].g === list[s].g) e++
      const full = fit(list[s])
      if (full) return won(list[s], full)
      if (e > s && fit(list[e])) {
        let [lo, hi] = [s + 1, e]
        while (lo < hi) { const mid = (lo + hi) >> 1; if (fit(list[mid])) hi = mid; else lo = mid + 1 }
        return won(list[lo], fit(list[lo]))
      }
      s = e + 1
    }
    return null
  }).filter(Boolean)
  if (tries.length) return tries.reduce((p, q) => (q.rank < p.rank ? q : p))
  // nothing fits, not even the smallest: it stays at the middle of the first spot, as the smallest size (the filter stays reachable)
  const sp = (spots || [{ a, span, drop }])[0]
  const v = list[list.length - 1] || { w: 20, h: 20, mode: 'dot' }
  const e = { x: sp.a[0], y: sp.a[1] }
  return { rect: { x0: e.x - v.w / 2, y0: e.y + 7, x1: e.x + v.w / 2, y1: e.y + 7 + v.h }, edge: e, kind: sp.kind || 'floor', mode: v.mode, w: v.w, cut: v.cut, clear: false }
}

/**
 * agents: [{ name, w, h, state, selected, dot }]  (w, h: the full label measured; `dot`: it is already a dot, nothing to place)
 * islands: [{ key, sizes: [{ w, h, mode }] (the label's sizes, fullest first: full, short, dot), a: [x, y] (art pixels of the point on
 *   the rug's front edge), span (art pixels of slide each way) }]
 * sprites: spriteBoxes(layout) (art pixels); frac: decorMap(...); S: scale; size: { w, h } of the stage (CSS px).
 * -> { agents: Map name -> { rect, folded, lead }, islands: Map key -> { rect, edge: { x, y } }, placed: [rect, kind, key] }
 * Same input, same answer: ties broken by name.
 */
export function placeLabels({ agents, islands = [], sprites, frac, solids = [], S, size }) {
  const sp = new Map(sprites.map(s => [s.name, { x0: s.x0 * S, y0: s.y0 * S, x1: s.x1 * S, y1: s.y1 * S, name: s.name }]))
  const boxes = [...sp.values()]
  const decorFrac = r => frac({ x0: r.x0 / S, y0: r.y0 / S, x1: r.x1 / S, y1: r.y1 / S })
  const inside = r => !(r.x0 < M || r.y0 < M || r.x1 > size.w - M || r.y1 > size.h - M)
  const placed = []   // { x0, y0, x1, y1, kind, key }
  const out = { agents: new Map(), islands: new Map(), placed }
  // 1. every agent's dot is reserved first, above its head: no label (island or agent) ever covers another agent's dot, which would hide that agent's state
  const order = [...agents].sort((p, q) => labelRank(p) - labelRank(q) || String(p.name).localeCompare(String(q.name), 'en'))
  const dots = new Map()
  for (const a of order) {
    const s = sp.get(a.name)
    if (!s) continue
    const cx = (s.x0 + s.x1) / 2
    const r = { x0: cx - DOT / 2, y0: s.y0 - DOT - 2, x1: cx + DOT / 2, y1: s.y0 - 2, kind: 'dot', key: a.name }
    dots.set(a.name, r)
  }
  // 2. island labels, under the front edge of their rug: never on the furniture, a character or another label (hard); a dot in the way weighs little (it moves aside, step 2b)
  // a board on the wall is covered by its own island's label only (it may sit on its own board, never on another's)
  const scaled = r => ({ x0: r.x0 * S, y0: r.y0 * S, x1: r.x1 * S, y1: r.y1 * S, board: r.board })
  const solid = indexOf([...solids.filter(r => r.board === undefined).map(scaled), ...boxes])
  const wallBoards = solids.filter(r => r.board !== undefined).map(scaled)
  const islandsSeen = indexOf([])
  // the common room's label first: the front of the room is its only spot, the islands have two
  for (const it of [...islands].sort((p, q) => (q.key === 'hall') - (p.key === 'hall'))) {
    const sizes = it.sizes || [{ w: it.w, h: it.h, mode: 'full' }]
    if (!sizes.length) continue
    const others = indexOf(wallBoards.filter(r => r.board !== it.key))
    const hard = { hit: (r, g) => solid.hit(r, g) || others.hit(r, g) || islandsSeen.hit(r, 4) }
    const spots = (it.spots || [{ a: it.a, span: it.span, drop: it.drop }]).map(sp => ({ ...sp, a: [sp.a[0] * S, sp.a[1] * S], span: sp.span * S }))
    const got = placeIsland({ sizes, spots, solid: hard, soft: [...dots.values()], inside, gap: 2 })
    placed.push({ ...got.rect, kind: 'island', key: it.key })
    islandsSeen.add(got.rect)
    out.islands.set(it.key, { rect: got.rect, edge: got.edge, kind: got.kind, mode: got.mode, w: got.w, cut: got.cut, clear: got.clear })
  }
  // 2b. the dots: above their head; one that an island label covers steps aside (sideways, then up), the nearest free spot first
  for (const [name, d] of dots) {
    let r = d
    if (placed.some(p => hits(d, p, 1))) {
      const step = DOT + 2
      const near = [[-1, 0], [1, 0], [0, -1], [-1, -1], [1, -1], [-2, 0], [2, 0], [0, -2], [-2, -1], [2, -1], [0, 1], [-1, 1], [1, 1]]
      for (const [i, j] of near) {
        const c = { ...d, x0: d.x0 + i * step, x1: d.x1 + i * step, y0: d.y0 + j * step, y1: d.y1 + j * step }
        if (!placed.some(p => hits(c, p, 1))) { r = c; break }
      }
    }
    dots.set(name, r)
    placed.push(r)
  }
  // 3. full labels, most important first
  const leadOf = (r, s, cx) => {
    const gx = Math.max(s.x0 - r.x1, r.x0 - s.x1, 0)
    const gy = Math.max(s.y0 - r.y1, r.y0 - s.y1, 0)
    if (gx <= 3 && gy <= 5) return null
    const px = Math.min(Math.max(cx, r.x0 + 6), r.x1 - 6)
    const py = r.y1 <= s.y0 ? r.y1 : r.y0 >= s.y1 ? r.y0 : (r.y0 + r.y1) / 2
    const qx = r.x1 <= s.x0 ? s.x0 + 2 : r.x0 >= s.x1 ? s.x1 - 2 : cx
    const qy = r.y1 <= s.y0 ? s.y0 + 2 : r.y0 >= s.y1 ? s.y1 - 2 : (s.y0 + s.y1) / 2
    return { x1: px, y1: py, x2: qx, y2: qy }
  }
  for (const a of order) {
    const s = sp.get(a.name)
    if (!s) continue
    const dot = dots.get(a.name)
    if (a.dot) { out.agents.set(a.name, { rect: dot, folded: true, lead: null }); continue }
    const cx = (s.x0 + s.x1) / 2
    const { w, h } = a
    const C = []
    for (let g = 2; g <= 50; g += 4) for (let dx = -w; dx <= w; dx += 8) C.push([cx - w / 2 + dx, s.y0 - g - h])
    for (let dy = -4; dy <= 36; dy += 4) C.push([s.x0 - 4 - w, s.y0 + dy], [s.x1 + 4, s.y0 + dy])
    for (let g = 2; g <= 22; g += 4) for (let dx = -w / 2; dx <= w / 2; dx += 8) C.push([cx - w / 2 + dx, s.y1 + g])
    let best = null
    for (const [lx, ly] of C) {
      const r = { x0: lx, y0: ly, x1: lx + w, y1: ly + h }
      const own = gapOf(r, s)
      const clear = inside(r) && !boxes.some(b => hits(r, b, 1)) && !placed.some(p => p !== dot && hits(r, p, 4))
      const amb = boxes.some(o => o !== s && gapOf(r, o) < own + 6)
      const c = (inside(r) ? 0 : 5000) + (clear ? 0 : 1000) + (amb ? 300 : 0) + decorFrac(r) * 100 + Math.hypot(lx + w / 2 - cx, ly + h / 2 - s.y0) * 0.45
      if (!best || c < best.c) best = { c, r, clear, amb }
    }
    // a spot that covers something, or names the wrong head, is no spot: the label folds (the selected one never does, and never leaves the stage)
    if (best && ((best.clear && !best.amb) || a.selected)) {
      const i = placed.indexOf(dot)
      if (i >= 0) placed.splice(i, 1)
      placed.push({ ...best.r, kind: 'agent', key: a.name })
      out.agents.set(a.name, { rect: best.r, folded: false, lead: leadOf(best.r, s, cx) })
    } else out.agents.set(a.name, { rect: dot, folded: true, lead: null })
  }
  return out
}

/** Rectangles that overlap, as pairs of keys (gap 0): the check of the tests and of the probe. Dots count as labels. */
export function overlappingPairs(rects) {
  const bad = []
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (rects[i].kind === 'dot' && rects[j].kind === 'dot') continue   // two dots are two colours, not two texts
      if (hits(rects[i], rects[j], 0)) bad.push([rects[i].key, rects[j].key])
    }
  }
  return bad
}

/** The labels that sit on a character (any), as [labelKey, characterName]. */
export function onCharacters(rects, sprites, S) {
  const bad = []
  for (const r of rects) {
    if (r.kind === 'dot') continue
    for (const s of sprites) if (hits(r, { x0: s.x0 * S, y0: s.y0 * S, x1: s.x1 * S, y1: s.y1 * S }, 0)) bad.push([r.key, s.name])
  }
  return bad
}
