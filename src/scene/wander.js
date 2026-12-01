/* The common room's life: who walks where, and what each bot does where it is. Pure: no DOM, no clock, no random generator.
   Same input -> same output; every draw comes from a hash of the bot's name and the time block (src/scene/util.js).

   WHAT IS A FACT AND WHAT IS AMBIANCE. Where a bot is (desk or common room) is the only fact: it comes from the state (lounge.js presenceOf).
   The walk, the places a bot visits, what it does there are ambiance: they say nothing about the bot and are never written anywhere.

   THE WALK. Two things make a bot walk, both only when the page is live:
     - its presence changes (a card starts: common room -> desk; the card ends: desk -> common room): it walks from one to the other;
     - it is in the common room and a time block (BLOCK_MS) draws its visit: it leaves its own place for a free one, stays 15 to 35 s, and walks back;
       at the end of every block each bot of the room is on its own place.
   The way is a shortest path on a grid of free tiles (half a tile a cell): never through a desk, a wall, a piece of furniture; it goes round the bots.
   Nothing walks in a replay, under reduced motion or in sober mode: every bot is on its own place of the room (lounge.js), as drawn.

   THE SAME ROOM IN EVERY PAGE. The planner steps on the ticks (a multiple of TICK_MS) and never between them: asked every 83 ms or every 5 s it says the same thing
   at the same instant; only the length run along a walk comes from the real time. Because every block starts with everybody on their own place, the room at any
   instant can be worked out from the start of its block (src/scene/room.js syncedPrev): a page opened late, or back from hiding, shows what the others show.

   wanderStep(agents, layout, nowMs, prev, opt) -> { bots, walkers, prev, key }
     agents   the scene's agents (name, state)               layout  layoutScene(model)
     prev     what the last call returned (`.prev`), or null: a bot appears on its place, it does not walk to it
     opt      { night, still, season, canonical, until, clock }   still: nobody moves (replay, reduced motion, sober mode); canonical: the start of a block, nobody has left yet;
              until / clock: a long replay (a page that comes back) stops at the first step after which clock() has reached `until`; the answer has late: true
              and is the room of the last step taken (prev.tick), not yet of `nowMs`: the next call goes on from there
     bots     Map name -> where the bot is: { name, at: 'lounge' | 'desk', spot, x, y, z, facing, seat, pose, sleeping, walking, step }
     walkers  the bots that walk now (the subset of `bots` with walking = true), in name order
     key      a string that changes when a bot starts or ends a walk or changes place or activity (the page re-places its labels then)
   withMotion(layout, result) -> the layout as it stands now (bots on the places they occupy, walkers set apart): draw.js, labels.js and the page read it. */
import { CHAIR_PULL, SEAT_Z, TD } from './constants.js'
import { floorProps } from './floorprops.js'
import { loungeFurniture } from './layout.js'
import { hash } from './util.js'

/** One grid cell = half a tile. */
export const CELL = 0.5
/** The time block a bot may leave in (ms): one visit at most a block, leaving at a moment of the block drawn from its name, back on its own place before the block is over. */
export const BLOCK_MS = 105_000
/** What a bot does on its place is drawn again every slot (ms), so that nobody plays the same game all day. */
export const EPOCH_MS = 1_200_000
/** The planner steps on the ticks only (ms): what it says at an instant does not depend on how often it was asked. */
export const TICK_MS = 1000
/* A visit: out of its place 8 to 38 s into a block (never after 45 s), 15 to 35 s away, on its way back by 75 s (85 s at the very latest): at the end of each block every bot is on its own place. */
const OUT_FROM = 8_000
const OUT_SPAN = 30_000
const OUT_LATEST = 45_000
const STAY_MIN = 15_000
const STAY_SPAN = 20_000
const BACK_LATEST = 75_000
/** Walking speed (tiles a second) and the longest a walk may last (s): a long way is walked faster. */
export const SPEED = 2.4
const WALK_MAX_S = 6.5
/** The shortest a walk lasts (s): the page looks once a second while nobody walks, a shorter hop would be over before it is seen (a jump). */
export const WALK_MIN_S = 1.6
/** How near (tiles) a walker passes a bot at rest. */
export const CLEAR = 0.45

/** What a bot does on a kind of place. `sofa` rests (no pose of its own: the seat says it) or naps. */
export const ACTIVITY = Object.freeze({ sofa: null, console: 'console', table: 'eat', bean: 'read', arm: 'board', foosball: 'foosball', coffee: 'coffee' })
/** Every pose of the common room (agent.js draws them). */
export const POSES = Object.freeze(['walk', 'console', 'eat', 'read', 'board', 'foosball', 'coffee', 'nap', 'doze'])
/** The poses that sleep: the only ones that carry the white zz. */
export const SLEEPING = Object.freeze(new Set(['nap', 'doze']))
/** The states of a bot that moves about the room and does something there. The others (new: a jacket on a chair; unknown: nothing is known) stay put. */
const LIVELY = new Set(['idle', 'queued'])

/**
 * What a bot does on a place: a pose, or null (it sits). Drawn from its name and `epoch`, never at random.
 * Sofa: a nap (more at night, 19 h - 7 h) or it sits back. A seat at night: it may doze, head down. Standing places never doze.
 */
export function activityOf(name, kind, night, epoch = 0) {
  const r = hash(`${name}|act|${kind}|${epoch}`) % 100
  if (kind === 'sofa') return r < (night ? 60 : 28) ? 'nap' : null
  if (night && r < 30 && kind !== 'foosball' && kind !== 'coffee') return 'doze'
  return ACTIVITY[kind] ?? null
}

/* ---------- the grid ---------- */

const GRIDS = new WeakMap()

/** Per kind of block: [x, y, w, d] in tiles from its corner, the strip between its screen or low table and its seats. */
const POCKETS = { console: [0.35, 0.65, 2.7, 0.8], arm: [0.35, 1.0, 2.7, 0.5] }

/**
 * The box of the chair of a desk when its bot is out of it (draw.js pulls it back from the desk by CHAIR_PULL): [x0, y0, x1, y1] in tiles, the seat and its back.
 * A chair that is pulled sticks out of the island's box: a bot that walks by keeps clear of it, and the page draws it as a piece of its own.
 * `pad` widens it on its sides and on the side of the aisle, never towards the wall behind the back row: a bot walks along the wall behind the chairs.
 */
export function pulledChairBox(s, pad = 0) {
  const cy = s.y + (s.row ? CHAIR_PULL : -CHAIR_PULL)
  return s.row ? [s.x - 0.28 - pad, cy - 0.28, s.x + 0.28 + pad, cy + 0.34 + pad] : [s.x - 0.28 - pad, cy - 0.34, s.x + 0.28 + pad, cy + 0.28]
}

/** The boxes nobody walks through (tiles): [x0, y0, x1, y1]. Walls, desks and their chairs, the furniture of the room, what stands in front of it. */
export function obstacles(layout, season = null) {
  const { X, Y, pods, you, lounge } = layout
  const B = [[-9, -9, 0.9, Y + 9], [-9, -9, X + 9, 0.9], [X - 0.6, -9, X + 9, Y + 9], [-9, Y - 0.6, X + 9, Y + 9]]
  for (const p of pods) {
    B.push([p.x0 - 0.2, p.y0 - 0.8, p.x0 + p.w + 0.2, p.y0 + TD + 0.8])
    // the chair of every desk that has an owner: whoever sits there may go for a visit at any time, and the chair then stands out of the island's box
    for (const s of p.seats) if (s.owner) B.push(pulledChairBox(s, 0.1))
  }
  for (const f of loungeFurniture(layout)) B.push([f.x - 0.1, f.y - 0.1, f.x + f.w + 0.1, f.y + f.d + 0.1])
  // the strip between a screen (or a low table) and the seats that face it: nobody goes in there, and a bot must not step out of its seat into it
  for (const b of lounge.blocks || []) { const q = POCKETS[b.kind]; if (q) B.push([b.x + q[0], b.y + q[1], b.x + q[0] + q[2], b.y + q[1] + q[3]]) }
  for (const f of floorProps(layout)) B.push(f.kind === 'table' ? [f.x - 0.9, f.y - 0.95, f.x + 0.9, f.y + 0.95] : [f.x - 0.35, f.y - 0.35, f.x + 0.35, f.y + 0.35])
  if (you) B.push([you.x - 0.8, you.y - 0.6, you.x + 0.8, you.y + 1.0])
  B.push([lounge.x0 + 2.65, 3.2, lounge.x0 + 3.45, 4.0])   // the mascot
  if (season) B.push([lounge.x0 + 3.4, 0.8, lounge.x0 + 4.4, 1.8])
  return B
}

/** The grid of a layout: { nx, ny, blocked } (1 = nobody walks there). Built once a layout. */
export function gridOf(layout, season = null) {
  const hit = GRIDS.get(layout)
  if (hit && hit.season === season) return hit
  const nx = Math.max(1, Math.ceil(layout.X / CELL))
  const ny = Math.max(1, Math.ceil(layout.Y / CELL))
  const blocked = new Uint8Array(nx * ny)
  const boxes = obstacles(layout, season)
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cx = (i + 0.5) * CELL
      const cy = (j + 0.5) * CELL
      if (boxes.some(b => cx > b[0] && cx < b[2] && cy > b[1] && cy < b[3])) blocked[j * nx + i] = 1
    }
  }
  // the free cells joined to the biggest free area: a pocket between two pieces of furniture is not a way out
  const area = new Int32Array(nx * ny).fill(-1)
  let main = -1
  let biggest = 0
  for (let s = 0; s < blocked.length; s++) {
    if (blocked[s] || area[s] >= 0) continue
    const todo = [s]
    area[s] = s
    let size = 0
    while (todo.length) {
      const c = todo.pop()
      size++
      const ci = c % nx
      const cj = Math.floor(c / nx)
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const i = ci + di
        const j = cj + dj
        if (i < 0 || j < 0 || i >= nx || j >= ny) continue
        const n = j * nx + i
        if (!blocked[n] && area[n] < 0) { area[n] = s; todo.push(n) }
      }
    }
    if (size > biggest) { biggest = size; main = s }
  }
  const g = { nx, ny, blocked, area, main, season, seats: layout.pods.flatMap(p => p.seats.filter(s => s.owner).map(s => ({ x: s.x, y: s.y, row: s.row }))) }
  GRIDS.set(layout, g)
  return g
}

const cellOf = (g, x, y) => Math.min(g.ny - 1, Math.max(0, Math.floor(y / CELL))) * g.nx + Math.min(g.nx - 1, Math.max(0, Math.floor(x / CELL)))
const cellX = (g, c) => ((c % g.nx) + 0.5) * CELL
const cellY = (g, c) => (Math.floor(c / g.nx) + 0.5) * CELL

/** The free cell nearest to a point (the cell of a bot's place is inside its furniture: it steps out of it), -1 if none within 2.5 tiles. */
export function accessOf(g, x, y, hard = null) {
  if (!hard) {   // the same few points are asked again at every step: answered once a grid
    const key = `${x}|${y}`
    const memo = g.accessAt || (g.accessAt = new Map())
    let c = memo.get(key)
    if (c === undefined) { c = accessNear(g, x, y, null); memo.set(key, c) }
    return c
  }
  return accessNear(g, x, y, hard)
}

function accessNear(g, x, y, hard) {
  const ci = Math.floor(x / CELL)
  const cj = Math.floor(y / CELL)
  let best = -1
  let bd = Infinity
  const R = 5
  for (let j = cj - R; j <= cj + R; j++) {
    for (let i = ci - R; i <= ci + R; i++) {
      if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) continue
      const c = j * g.nx + i
      if (g.blocked[c] || g.area[c] !== g.main || (hard && hard.has(c))) continue
      const d = Math.hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL - y)
      if (d < bd - 1e-9) { bd = d; best = c }
    }
  }
  return best
}

/* a binary heap of [priority, cell] */
function push(h, pr, c) {
  h.push([pr, c])
  let i = h.length - 1
  while (i > 0) {
    const p = (i - 1) >> 1
    if (h[p][0] <= h[i][0]) break
    ;[h[p], h[i]] = [h[i], h[p]]
    i = p
  }
}
function pop(h) {
  const top = h[0]
  const last = h.pop()
  if (h.length) {
    h[0] = last
    let i = 0
    for (;;) {
      const l = 2 * i + 1
      const r = l + 1
      let m = i
      if (l < h.length && h[l][0] < h[m][0]) m = l
      if (r < h.length && h[r][0] < h[m][0]) m = r
      if (m === i) break
      ;[h[m], h[i]] = [h[i], h[m]]
      i = m
    }
  }
  return top
}

/**
 * The shortest way from a cell to another over free cells, 8 directions, never cutting a corner: a list of cells, or null.
 * `dyn`: { hard: Set(cell) } cells nobody may use now (another bot's place, another walker's way), `soft`: cells that cost more (beside a bot): a Set (2 more) or a Map cell -> what it costs more.
 */
export function findPath(g, from, to, dyn = null) {
  if (from < 0 || to < 0 || g.blocked[from] || g.blocked[to]) return null
  const hard = dyn?.hard
  const soft = dyn?.soft
  if (hard && (hard.has(to) || hard.has(from))) return null
  const N = g.nx * g.ny
  // the work arrays are the grid's, used again by every search (a stamp tells which cells this search has reached): a search allocates nothing
  const sc = g.scratch || (g.scratch = { cost: new Float32Array(N), back: new Int32Array(N), seen: new Int32Array(N), stamp: 0 })
  const { cost, back, seen } = sc
  const stamp = ++sc.stamp
  const at = c => (seen[c] === stamp ? cost[c] : Infinity)
  const tx = to % g.nx
  const ty = Math.floor(to / g.nx)
  const hf = c => { const dx = Math.abs((c % g.nx) - tx); const dy = Math.abs(Math.floor(c / g.nx) - ty); return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy) }
  const open = []
  seen[from] = stamp
  cost[from] = 0
  back[from] = -1
  push(open, hf(from), from)
  const free = (i, j) => i >= 0 && j >= 0 && i < g.nx && j < g.ny && !g.blocked[j * g.nx + i] && !(hard && hard.has(j * g.nx + i))
  while (open.length) {
    const [, c] = pop(open)
    if (c === to) break
    const ci = c % g.nx
    const cj = Math.floor(c / g.nx)
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue
        const i = ci + di
        const j = cj + dj
        if (!free(i, j)) continue
        if (di && dj && !(free(ci + di, cj) && free(ci, cj + dj))) continue
        const n = j * g.nx + i
        const k = cost[c] + (di && dj ? 1.4142 : 1) + (soft ? (soft.get ? soft.get(n) || 0 : soft.has(n) ? 2 : 0) : 0)
        if (k < at(n) - 1e-9) { seen[n] = stamp; cost[n] = k; back[n] = c; push(open, k + hf(n), n) }
      }
    }
  }
  if (seen[to] !== stamp && from !== to) return null
  const out = [to]
  for (let c = to; c !== from; c = back[c]) out.push(back[c])
  return out.reverse()
}

/** True when the straight line between two points crosses only free cells (sampled every 0.1 tile). */
function sees(g, hard, x0, y0, x1, y1, keep = null) {
  const len = Math.hypot(x1 - x0, y1 - y0)
  if (keep) {   // a shortcut keeps CLEAR from every bot at rest: the cell of a bot is only the cell nearest to it, the bot itself may stand at its edge
    for (const o of keep) {
      const t = len ? Math.min(1, Math.max(0, ((o[0] - x0) * (x1 - x0) + (o[1] - y0) * (y1 - y0)) / (len * len))) : 0
      if (Math.hypot(x0 + (x1 - x0) * t - o[0], y0 + (y1 - y0) * t - o[1]) < CLEAR) return false
    }
  }
  const n = Math.max(1, Math.ceil(len / 0.1))
  const nx = len ? (y1 - y0) / len : 0   // the line's normal: a bot is not a point, the line keeps 0.2 tile clear on each side
  const ny = len ? (x0 - x1) / len : 0
  for (let k = 0; k <= n; k++) {
    const x = x0 + ((x1 - x0) * k) / n
    const y = y0 + ((y1 - y0) * k) / n
    for (const s of [0, 0.2, -0.2]) {
      const c = cellOf(g, x + nx * s, y + ny * s)
      if (g.blocked[c] || (hard && hard.has(c))) return false
    }
  }
  return true
}

/** How far to the side of its seat a bot steps to clear its own pulled chair (the chair is 0.56 wide: half of it, and a foot). */
const SIDE_STEP = 0.42

/**
 * Where a walk that starts or ends at `p` goes by when `p` is a desk (null otherwise, false when no cell is free to go on to): the point beside the seat (on the left: a box of the recruits stands on
 * the right of a chair) and the free cell, outwards from the desk, that it goes on to: the way behind the back row, the aisle in front of the front row.
 * Never the cell nearest to the seat, which may lie on the other side of the desk.
 */
function deskExit(g, p, hard) {
  const s = g.seats && g.seats.find(q => Math.abs(q.x - p[0]) < 1e-6 && Math.abs(q.y - p[1]) < 1e-6)
  if (!s) return null
  const side = [s.x - SIDE_STEP, s.y]
  const ci = Math.floor(side[0] / CELL)
  const cj = Math.floor(s.y / CELL)
  let best = -1
  let bd = Infinity
  for (let j = cj - 5; j <= cj + 5; j++) {
    for (let i = ci - 5; i <= ci + 5; i++) {
      if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) continue
      const c = j * g.nx + i
      const cy = (j + 0.5) * CELL
      if (g.blocked[c] || g.area[c] !== g.main || (hard && hard.has(c)) || (s.row ? cy < s.y + 1.0 : cy > s.y - 0.6)) continue
      const d = Math.hypot((i + 0.5) * CELL - side[0], cy - s.y)
      if (d < bd - 1e-9) { bd = d; best = c }
    }
  }
  return best < 0 ? false : { side, cell: best }
}

/**
 * The route of a walk: points in tiles from `a` = [x, y] to `b`, going by free cells. null when there is no way (the caller then does not walk).
 * The first and last hops (the chair, the sofa) are short and straight; everything between is on the grid, the corners cut where the line is free.
 */
export function routeOf(g, a, b, dyn = null) {
  // a desk: its chair is pulled back while its bot is away, right in front of it: the bot steps out of its seat sideways, beside the chair, and goes on from there
  const sa = deskExit(g, a, dyn?.hard)
  const sb = deskExit(g, b, dyn?.hard)
  if (sa === false || sb === false) return null   // no way out of this desk that keeps clear of what must be kept clear of: the caller tries a looser way
  const c0 = sa ? sa.cell : accessOf(g, a[0], a[1], dyn?.hard)
  const c1 = sb ? sb.cell : accessOf(g, b[0], b[1], dyn?.hard)
  const cells = findPath(g, c0, c1, dyn)
  if (!cells) return null
  const pts = cells.map(c => [cellX(g, c), cellY(g, c)])
  // beside the chair, then straight out to the cell it goes by (never across the chair), and the same the other way round at a desk it walks to
  if (sa) pts.unshift(sa.side, [sa.side[0], pts[0][1]])
  if (sb) pts.push([sb.side[0], pts[pts.length - 1][1]], sb.side)
  const keep = [pts[0]]
  let i = 0
  while (i < pts.length - 1) {
    let j = pts.length - 1
    while (j > i + 1 && !sees(g, dyn?.hard, pts[i][0], pts[i][1], pts[j][0], pts[j][1], dyn?.keep)) j--
    keep.push(pts[j])
    i = j
  }
  const route = [a, ...keep, b]
  const out = [route[0]]
  for (const p of route.slice(1)) { const q = out[out.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) out.push(p) }
  return out
}

/** A route -> { pts, cum, len }: the length run up to each point. */
function measure(pts) {
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  return { pts, cum, len: cum[cum.length - 1] }
}

/** Where a walk stands `d` tiles along: { x, y, dx, dy } (dx, dy: the direction of the segment). */
export function alongRoute(w, d) {
  const { pts, cum } = w
  if (pts.length === 1) return { x: pts[0][0], y: pts[0][1], dx: 0, dy: 0 }
  const t = Math.min(Math.max(d, 0), w.len)
  let k = 1
  while (k < pts.length - 1 && cum[k] < t) k++
  const [x0, y0] = pts[k - 1]
  const [x1, y1] = pts[k]
  const seg = cum[k] - cum[k - 1] || 1
  const f = Math.min(1, Math.max(0, (t - cum[k - 1]) / seg))
  return { x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f, dx: x1 - x0, dy: y1 - y0 }
}

/** The cells a route crosses (every 0.2 tile): another walker plans round them. */
function cellsOf(g, pts) {
  const out = new Set()
  for (let i = 1; i < pts.length; i++) {
    const n = Math.max(1, Math.ceil(Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) / 0.2))
    for (let k = 0; k <= n; k++) out.add(cellOf(g, pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / n, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / n))
  }
  return out
}

/* ---------- the step ---------- */

const spotPoint = sp => ({ x: sp.x, y: sp.y, z: sp.z, facing: sp.facing, seat: sp.seat })
const byName = (p, q) => (p.name < q.name ? -1 : p.name > q.name ? 1 : 0)
const at = (w, nowMs) => alongRoute(w, Math.min(w.len, (Math.max(0, nowMs - w.start) / 1000) * w.speed))
const over = (w, nowMs) => nowMs - w.start >= (w.len / w.speed) * 1000
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]

/** What a step reads from the layout and the team. */
function contextOf(agents, layout, season) {
  const spots = layout.lounge.spots || []
  const deskOf = new Map()   // name -> { x, y, row, here: whether it sits there }
  for (const p of layout.pods) for (const s of p.seats) if (s.owner) deskOf.set(s.owner.name, { x: s.x, y: s.y, row: s.row, here: Boolean(s.agent) })
  return {
    spots,
    g: gridOf(layout, season),
    spotBy: new Map(spots.map(s => [s.id, s])),
    homeOf: new Map(layout.lounge.seats.map(s => [s.agent.name, s.spot])),   // the place of each bot that is in the room by the rule of presence
    deskOf,
    list: [...agents].sort(byName)
  }
}

/** Everybody on their own place, nobody walks. `canonical`: the start of a time block, where every bot is about to take its turn of the block. */
function placeAll(ctx, nowMs, night, { still = false, canonical = false } = {}) {
  const { spotBy, homeOf, deskOf, list } = ctx
  const j = Math.floor(nowMs / BLOCK_MS)
  const ep = Math.floor(nowMs / EPOCH_MS)
  const out = new Map()
  for (const a of list) {
    const home = homeOf.get(a.name)
    if (home) out.set(a.name, { at: 'lounge', spot: home, block: canonical ? j - 1 : j, act: restPose(a, spotBy.get(home), night, still ? 0 : ep), nightOf: night, ep })
    else if (deskOf.get(a.name)?.here) out.set(a.name, { at: 'desk', spot: null, block: j })
  }
  return out
}

/**
 * True when no bot has anything to do at this step: the step would give the same memory back. Most steps are like that (a bot sits, another is on its way);
 * a step that is not is worked out in full. Every condition below is one the step itself tests: when in doubt, it answers false.
 */
function quiet(ctx, before, nowMs, night, j, ep) {
  const { spotBy, homeOf, deskOf, list } = ctx
  for (const a of list) {
    const home = homeOf.get(a.name)
    const desk = deskOf.get(a.name)
    if (!home && !(desk && desk.here)) continue
    const b = before.get(a.name)
    if (!b) return false
    if (b.walk) {
      if (over(b.walk, nowMs) || b.walk.kind === 'seat' || (b.walk.to === 'desk') !== !home) return false   // arrives; or a visitor may have to make way for it; or it changed its mind
      continue
    }
    if (!home) { if (b.at !== 'desk') return false; continue }
    if (b.at !== 'lounge' || !b.spot || !spotBy.has(b.spot) || b.nightOf !== night || b.ep !== ep) return false
    if (b.spot !== home) {
      if (!b.away || nowMs >= b.until) return false   // back from its visit; or put out of its place and waiting for it
      continue
    }
    if (!LIVELY.has(a.state)) { if (b.act) return false; continue }
    if (j > b.block) {
      if (nowMs > j * BLOCK_MS + OUT_LATEST) return false   // too late for this block
      if (nowMs >= j * BLOCK_MS + OUT_FROM + (hash(`${a.name}|turn|${j}`) % OUT_SPAN) && nowMs >= (b.retry || 0)) return false   // its turn
    }
  }
  return true
}

/**
 * One step of the planner at the instant `nowMs`, which is always a multiple of TICK_MS: what each bot is doing after it. Nothing is mutated.
 * The page asks for the room at any instant; the steps are taken on the ticks only, so the room does not depend on how often it was looked at.
 */
function advance(ctx, before, nowMs, night) {
  const { g, spots, spotBy, homeOf, deskOf, list } = ctx
  const j = Math.floor(nowMs / BLOCK_MS)
  const ep = Math.floor(nowMs / EPOCH_MS)
  if (quiet(ctx, before, nowMs, night, j, ep)) return before
  const next = new Map()

  // the places taken (a bot on it, or on its way to it), the homes of those who are away (nobody takes them) and the cells that are not free now
  const occ = new Map()   // spotId -> name
  const held = new Set()   // the home of a bot that went for a visit
  const hardBy = new Map()   // cell -> Set(names that hold it): a bot's own cell never stops it
  const soft = new Set()
  const reserved = new Map()   // name -> Set(cells of its walk)
  const claim = (name, spot) => { if (spot) occ.set(spot, name) }
  const block = (name, x, y) => {
    const c = accessOf(g, x, y)
    if (c < 0) return
    if (!hardBy.has(c)) hardBy.set(c, new Set())
    hardBy.get(c).add(name)
    for (const [di, dj] of AROUND) soft.add(c + dj * g.nx + di)
  }
  for (const a of list) {   // the bots at rest first, then those under way: a place that somebody walks to is theirs, even where a visitor still sits
    const b = before.get(a.name)
    if (!b || b.walk || b.at !== 'lounge' || !b.spot) continue
    claim(a.name, b.spot)
    const sp = spotBy.get(b.spot)
    if (sp) block(a.name, sp.x, sp.y)
    if (b.away) held.add(homeOf.get(a.name))
  }
  for (const a of list) {
    const b = before.get(a.name)
    if (!b?.walk) continue
    claim(a.name, b.walk.to !== 'desk' ? b.walk.to : null)
    reserved.set(a.name, b.walk.cells)
    if (b.walk.kind === 'out') held.add(homeOf.get(a.name))
  }
  // the bots a way keeps clear of: those at rest, where they sit, and the walkers, where they are going to sit
  const resting = []   // { name, x, y }
  for (const [n, b] of before) {
    const sp = spotBy.get(b.walk ? b.walk.to : b.at === 'lounge' ? b.spot : null)
    if (sp && occ.get(sp.id) === n) resting.push({ name: n, x: sp.x, y: sp.y })
  }
  for (const a of list) {   // the empty place of a visitor is kept clear too: its owner will be back
    const b = before.get(a.name)
    const h = spotBy.get(homeOf.get(a.name))
    if (h && b && (b.away || b.walk?.kind === 'out')) resting.push({ name: a.name, x: h.x, y: h.y })
  }
  const recall = new Set()   // the visitors that must go home now: the owner of the place they sit on is coming back
  // what a way must not use. wide: a bot at rest also keeps the cells around its own clear (a walker does not brush past it), and so does a walker's way;
  // narrow: the cell of each bot at rest and of each walker's way; walkers: only the other walkers' ways; room: the bots at rest and their surroundings, not the walkers; bots: only the cells of the bots at rest
  const hardSets = new Map()   // (name, mode) -> the cells: the same bot asks again for each place it tries
  const dynFor = (name, mode, dest) => {
    const memo = `${name}|${mode}`
    let m = hardSets.get(memo)
    if (!m) {
      const h = new Set()
      // wide ways go round: the cells around a bot at rest, and around a walker's way, cost much more instead of being shut (a search that cannot find a way
      // round would otherwise try every cell of the room before it gave up)
      const wide = mode === 'wide' || mode === 'room'
      const s = wide ? new Map(Array.from(soft, c => [c, 2])) : soft
      const near = (c, around, w) => { for (const [di, dj] of around) { const n = c + dj * g.nx + di; if (!h.has(n)) s.set(n, Math.max(s.get(n) || 0, w)) } }
      for (const [c, who] of hardBy) {
        if (mode === 'walkers' || who.has(name)) continue   // its own cell is where it starts (two bots on neighbouring places may share one)
        h.add(c)
        if (wide) near(c, AROUND, 8)
      }
      if (mode !== 'bots' && mode !== 'room') {
        for (const [n, cells] of reserved) {
          if (n === name) continue
          for (const c of cells) {
            h.add(c)
            if (mode === 'wide') near(c, AROUND.slice(0, 4), 8)
          }
        }
      }
      m = { hard: h, soft: s }
      hardSets.set(memo, m)
    }
    return { hard: m.hard, soft: m.soft, keep: othersOf(name, dest).map(o => [o.x, o.y]) }
  }
  // the bots a walk to `dest` keeps clear of: not the one who is on its goal and is sent home
  const othersOf = (name, dest) => resting.filter(o => o.name !== name && !(dest && Math.hypot(o.x - dest[0], o.y - dest[1]) < 0.05))
  // a route keeps `CLEAR` tiles from every bot at rest and from the place of every walker
  const clearOfBots = (name, route, dest) => {
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const [x, y] of route) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
    const others = othersOf(name, dest).filter(o => o.x > x0 - CLEAR && o.x < x1 + CLEAR && o.y > y0 - CLEAR && o.y < y1 + CLEAR)   // only those near the way
    if (!others.length) return true
    for (let i = 1; i < route.length; i++) {
      const [ax, ay] = route[i - 1]
      const [bx, by] = route[i]
      const k = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.1))
      for (let s = 0; s <= k; s++) {
        const x = ax + ((bx - ax) * s) / k
        const y = ay + ((by - ay) * s) / k
        for (const o of others) if (Math.hypot(x - o.x, y - o.y) < CLEAR) return false
      }
    }
    return true
  }
  // is another walker within 1.2 tiles of a point now?
  const walkerNear = (name, x, y) => {
    for (const [n, b] of before) {
      if (n === name || !b.walk) continue
      const p = at(b.walk, nowMs)
      if (Math.hypot(p.x - x, p.y - y) < 1.2) return true
    }
    return false
  }
  // does another walker's way go by a point (a place it could sit on), closer than CLEAR?
  const walkerPasses = (name, x, y) => {
    for (const [n, b] of before) {
      if (n === name || !b.walk) continue
      const { pts } = b.walk
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1]
        const [x1, y1] = pts[i]
        const len2 = (x1 - x0) ** 2 + (y1 - y0) ** 2
        const t = len2 ? Math.min(1, Math.max(0, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / len2)) : 0
        if (Math.hypot(x0 + (x1 - x0) * t - x, y0 + (y1 - y0) * t - y) < CLEAR) return true
      }
    }
    return false
  }
  // `kind`: out (a visit), home (back from a visit), seat (from its desk to a place of the room), desk. `sure`: a walk that must happen (a bot is never carried to
  // its goal): when no way keeps clear of the others, the shortest one is taken.
  const startWalk = (a, b, from, toSpot, kind, sure = false, modes = ['wide', 'narrow', 'walkers']) => {
    const dest = toSpot === 'desk' ? (() => { const d = deskOf.get(a.name); return d ? [d.x, d.y] : null })() : (() => { const sp = spotBy.get(toSpot); return sp ? [sp.x, sp.y] : null })()
    if (!dest) return null
    let route = null
    // wide, then narrow, then only the other walkers' ways (a bot between two neighbours on a sofa still gets out: `clearOfBots` keeps its distance)
    for (const mode of modes) {
      const r = routeOf(g, from, dest, dynFor(a.name, mode, dest))
      if (r && clearOfBots(a.name, r, dest)) { route = r; break }
    }
    // a walk that must happen goes round the bots at rest if it can, and across the other walkers' ways if it has to
    if (!route && sure) route = routeOf(g, from, dest, dynFor(a.name, 'room', dest)) || routeOf(g, from, dest, dynFor(a.name, 'bots', dest)) || routeOf(g, from, dest, null)
    if (!route) return null
    const m = measure(route)
    const speed = Math.max(Math.min(SPEED, m.len / WALK_MIN_S), m.len / WALK_MAX_S) || SPEED   // a way of no length: over at once
    return { ...b, walk: { ...m, start: nowMs, speed, to: toSpot, kind, cells: cellsOf(g, route) } }
  }
  const nearestFree = (a, from) => {
    const mine = spotBy.get(homeOf.get(a.name))
    let best = null
    let bd = Infinity
    for (const sp of spots) {
      if ((occ.has(sp.id) && occ.get(sp.id) !== a.name) || (held.has(sp.id) && !(mine && sp.id === mine.id))) continue
      const d = (mine && sp.id === mine.id ? -1 : 0) + Math.hypot(sp.x - from[0], sp.y - from[1])
      if (d < bd) { bd = d; best = sp }
    }
    return best
  }

  for (const a of list) {
    const home = homeOf.get(a.name)
    const lounging = Boolean(home)
    const desk = deskOf.get(a.name)
    const wantsDesk = !lounging && Boolean(desk && desk.here)
    if (!lounging && !wantsDesk) continue   // not placed (a layout without it)
    let b = before.get(a.name)
    const homeSp = spotBy.get(home)
    if (!b) {
      // a bot that was not there before: on its place, it does not walk to it
      b = lounging ? { at: 'lounge', spot: home, block: j, act: restPose(a, homeSp, night, ep), nightOf: night, ep } : { at: 'desk', spot: null, block: j }
      if (lounging) { claim(a.name, home); block(a.name, homeSp.x, homeSp.y) }
      next.set(a.name, b)
      continue
    }

    if (lounging) {
      if (b.at === 'desk' || b.walk?.to === 'desk') {
        // its card ended: from where it stands (its desk, or on its way there) to a place of the room
        const from = b.walk ? (() => { const p = at(b.walk, nowMs); return [p.x, p.y] })() : (desk ? [desk.x, desk.y] : [homeSp.x, homeSp.y])
        // its own place, even if a visitor sits there (the visitor is sent home); else the nearest free one; none: it waits where it is
        const sitter = occ.get(home)
        const visitor = sitter && sitter !== a.name && before.get(sitter)?.away ? sitter : null
        const target = !sitter || sitter === a.name || visitor ? homeSp : nearestFree(a, from)
        if (target) {
          if (visitor) {
            recall.add(visitor)
            // a visitor already handled in this step still sits there: it leaves now, or both would be drawn on the place
            const vb = next.get(visitor)
            const va = vb && !vb.walk ? list.find(x => x.name === visitor) : null
            const vsp = va ? spotBy.get(vb.spot) : null
            const vw = vsp ? startWalk(va, { ...vb, away: undefined, until: undefined }, [vsp.x, vsp.y], homeOf.get(visitor), 'home', true) : null
            if (vw) { claim(visitor, homeOf.get(visitor)); next.set(visitor, { ...vw, spot: null, at: 'lounge' }); reserved.set(visitor, vw.walk.cells) }
          }
          let nb = { at: 'lounge', spot: target.id, block: j, act: null, nightOf: night, ep, face: b.face }
          claim(a.name, target.id)
          if (LIVELY.has(a.state)) {
            const w = startWalk(a, nb, from, target.id, 'seat', true)
            if (w) nb = w
          }
          if (!nb.walk) nb.act = restPose(a, target, night, ep)
          b = nb
        }
      } else if (b.walk) {
        // on its way to a place: arrives. A visit lasts a few seconds more, then it goes home
        if (over(b.walk, nowMs)) {
          const sp = spotBy.get(b.walk.to) || homeSp
          const visit = b.walk.kind === 'out'
          b = { at: 'lounge', spot: sp.id, block: b.block, act: restPose(a, sp, night, ep), nightOf: night, ep, face: b.face, ...(visit ? { away: true, until: Math.min(nowMs + STAY_MIN + (hash(`${a.name}|stay|${b.block}`) % STAY_SPAN), b.block * BLOCK_MS + BACK_LATEST) } : {}) }
          claim(a.name, sp.id)
          block(a.name, sp.x, sp.y)
        }
      } else {
        const rest = b.spot && spotBy.has(b.spot) ? b.spot : home
        const sp = spotBy.get(rest)
        if (rest !== b.spot) b = { ...b, spot: rest, act: restPose(a, sp, night, ep) }
        if (b.nightOf !== night || b.ep !== ep) b = { ...b, nightOf: night, ep, act: restPose(a, sp, night, ep) }   // the light turns, or a new time slot: what it does is drawn again
        if (!LIVELY.has(a.state) && b.act) b = { ...b, act: null }
        if (b.spot !== home) {
          // away on a visit, or put out of its place by someone who sat there: it goes home when the time of its visit is over, or when its place is free
          const evicted = recall.has(a.name) || (occ.has(b.spot) && occ.get(b.spot) !== a.name)
          // a visitor whose time is up waits while somebody passes by its seat (but never past the end of its time: it is home before the block is over)
          const late = nowMs >= j * BLOCK_MS + BACK_LATEST + 10_000
          const back = b.away ? evicted || (nowMs >= b.until && (late || !walkerNear(a.name, sp.x, sp.y))) : !occ.has(home) || occ.get(home) === a.name
          if (back) {
            const w = startWalk(a, { ...b, away: undefined, until: undefined }, [sp.x, sp.y], home, 'home', evicted || late)
            if (w) { if (occ.get(b.spot) === a.name) occ.delete(b.spot); claim(a.name, home); b = { ...w, spot: null, at: 'lounge' } }
          }
        } else if (LIVELY.has(a.state) && j > b.block) {
          // its turn of the time block: it leaves its place for a free one, and is back before the block is over
          const at0 = j * BLOCK_MS + OUT_FROM + (hash(`${a.name}|turn|${j}`) % OUT_SPAN)
          if (nowMs > j * BLOCK_MS + OUT_LATEST) b = { ...b, block: j, tries: 0, retry: 0 }   // too late for this block: it stays
          else if (nowMs >= at0 && nowMs >= (b.retry || 0)) {
            if (walkerNear(a.name, sp.x, sp.y)) b = { ...b, retry: nowMs + 1500 }   // somebody is passing its seat: it waits
            else {
              // no free place or no way now: it tries again in 3 s
              const order = spots.filter(s => s.id !== b.spot && !occ.has(s.id) && !held.has(s.id) && !walkerPasses(a.name, s.x, s.y)).sort((p, q) => hash(`${a.name}|to|${j}|${p.id}`) - hash(`${a.name}|to|${j}|${q.id}`))
              let gone = null
              for (const mode of ['wide', 'narrow', 'walkers']) {   // a way that goes well round first, then ones that squeeze by, to fewer places
                for (const t of order.slice(0, mode === 'wide' ? 4 : 2)) {
                  const w = startWalk(a, { ...b, block: j }, [sp.x, sp.y], t.id, 'out', false, [mode])
                  if (w) { gone = { w, t }; break }
                }
                if (gone) break
              }
              // a visit is not a duty: after four tries it stays this block
              if (gone) { occ.delete(b.spot); held.add(home); claim(a.name, gone.t.id); b = { ...gone.w, spot: null, at: 'lounge', retry: 0, tries: 0 } } else b = { ...b, retry: nowMs + 3000, tries: (b.tries || 0) + 1, ...((b.tries || 0) >= 3 ? { block: j, tries: 0, retry: 0 } : {}) }
            }
          }
        }
        if (!b.walk) claim(a.name, b.spot)
      }
    } else if (wantsDesk) {
      if (b.at === 'lounge') {
        const sp = spotBy.get(b.spot)
        const from = b.walk ? (() => { const p = at(b.walk, nowMs); return [p.x, p.y] })() : (sp ? [sp.x, sp.y] : [desk.x, desk.y])
        if (b.walk && b.walk.to !== 'desk') occ.delete(b.walk.to)
        if (b.spot) occ.delete(b.spot)
        const nb = { at: 'desk', spot: null, block: j, face: b.face }
        b = startWalk(a, nb, from, 'desk', 'desk', true) || nb
      } else if (b.walk && over(b.walk, nowMs)) b = { at: 'desk', spot: null, block: j, face: b.face }
    }
    next.set(a.name, b)
    if (b.walk) reserved.set(a.name, b.walk.cells)
  }
  return next
}

/** Where each bot of `state` is at the instant `nowMs`: a walk is measured along its way by the real time, the rest comes from the steps. */
function present(ctx, state, nowMs, night) {
  const { spotBy, spots, deskOf, list } = ctx
  const ep = Math.floor(nowMs / EPOCH_MS)
  const bots = new Map()
  const walkers = []
  const seated = (a, b, spotId) => {
    const sp = spotBy.get(spotId) || spots[0]
    const act = b.act !== undefined && !b.walk ? b.act : restPose(a, sp, night, ep)
    return { name: a.name, at: 'lounge', spot: sp.id, ...spotPoint(sp), pose: act || null, sleeping: SLEEPING.has(act), walking: false, step: 0 }
  }
  const sitting = a => {
    const d = deskOf.get(a.name)
    return { name: a.name, at: 'desk', spot: null, x: d ? d.x : 0, y: d ? d.y : 0, z: SEAT_Z, facing: d && d.row ? 'back' : 'front', seat: 'sit', pose: null, sleeping: false, walking: false, step: 0 }
  }
  for (const a of list) {
    const b = state.get(a.name)
    if (!b) continue
    let p
    if (b.walk && !over(b.walk, nowMs)) {
      // under way
      const w = b.walk
      const d = Math.min(w.len, (Math.max(0, nowMs - w.start) / 1000) * w.speed)
      const q = alongRoute(w, d)
      const moving = Math.hypot(q.dx, q.dy) > 1e-6
      const facing = moving && Math.abs(q.dx + q.dy) > 1e-6 ? (q.dx + q.dy > 0 ? 'front' : 'back') : (b.face || 'front')
      p = { name: a.name, at: b.at, spot: null, x: q.x, y: q.y, z: SEAT_Z, facing, seat: 'stand', pose: 'walk', sleeping: false, walking: true, step: Math.floor(d * 2.2) % 4, to: w.to, face: facing }
    } else if (b.walk) p = b.walk.to === 'desk' ? sitting(a) : seated(a, { act: undefined }, b.walk.to)   // there, and the next step has not been taken yet
    else if (b.at === 'desk') p = sitting(a)
    else p = seated(a, b, b.spot)
    bots.set(a.name, p)
    if (p.walking) walkers.push(p)
  }
  // the key: where everybody stands (a walker by its goal), what each does; a step of the walk does not change it
  const key = [...bots.values()].map(p => `${p.name}:${p.walking ? `>${p.to}` : `${p.at}.${p.spot || ''}.${p.pose || ''}`}`).join(',')
  return { bots, walkers, key }
}

/**
 * The room at the instant `nowMs`. `prev` is what the last call returned (`.prev`), or null (the first image): everybody is on their own place, nobody walks.
 * The planner steps on the ticks (a multiple of TICK_MS) and never between: asked every 83 ms or every 5 s, from one page or another, it says the same
 * thing at the same instant. Only the length run along a walk comes from the real time.
 * Nothing is mutated: `prev` of the answer goes back in the next call.
 */
export function wanderStep(agents, layout, nowMs, prev, opt = {}) {
  const night = Boolean(opt.night)
  const lounge = layout.lounge
  const tick = Math.floor(nowMs / TICK_MS) * TICK_MS
  if (!lounge.blocks || !(lounge.spots || []).length) return { bots: new Map(), walkers: [], prev: { bots: new Map(), tick }, key: '', late: false }
  const ctx = contextOf(agents, layout, opt.season || null)
  let state
  let last = tick
  let late = false
  if (opt.still || !prev) state = placeAll(ctx, tick, night, { still: Boolean(opt.still), canonical: Boolean(opt.canonical) })
  else {
    state = prev.bots
    last = Math.max(prev.tick, tick - 3600_000)   // an hour of steps at most: an older memory is of no use
    let reached = last
    for (let k = last + TICK_MS; k <= tick; k += TICK_MS) {
      state = advance(ctx, state, k, night)
      reached = k
      if (k < tick && opt.clock && opt.until != null && opt.clock() >= opt.until) { late = true; break }   // the rest of the replay is for the next call
    }
    last = late ? reached : Math.max(prev.tick, tick)
  }
  const out = present(ctx, state, late ? last : nowMs, night)
  return { bots: out.bots, walkers: out.walkers, prev: { bots: state, tick: last }, key: out.key, late }
}

/** What a bot does when it settles on a place. A bot that does not move about does nothing in particular. */
export function restPose(a, sp, night, epoch = 0) {
  if (!sp || !LIVELY.has(a.state)) return null
  if (a.sleepy && sp.seat === 'sit') return sp.kind === 'sofa' ? 'nap' : 'doze'   // idle for a day: it sleeps (the eyes were already closed)
  return activityOf(a.name, sp.kind, night, epoch)
}

/**
 * The layout as it stands now: the bots on the places they occupy, the walkers set apart. The same object for the same result key (the page paints it
 * again and again; only `walkers` changes from one image to the next). A bot that walks is listed at its goal (labels and hit boxes are placed there,
 * `walking` tells them to move it) and is not drawn on it.
 */
const MOTIONS = new WeakMap()
export function withMotion(layout, res) {
  if (!res.bots.size) return layout   // no room to move in (the first drawing): the layout as it is
  let per = MOTIONS.get(layout)
  if (!per) { per = new Map(); MOTIONS.set(layout, per) }
  let eff = per.get(res.key)
  if (!eff) {
    if (per.size > 8) per.clear()
    const bots = res.bots
    const seats = []
    // the planner steps on the ticks, the layout follows the facts at once: between the two a bot may be in the room by the facts and still at
    // its desk for the planner (or the reverse). It is drawn where the planner has it, and walks from there at the next step.
    const atDesk = new Set()
    for (const s of layout.lounge.seats) {
      const p = bots.get(s.agent.name)
      if (!p) continue
      if (p.at === 'desk') { if (!p.walking) atDesk.add(s.agent.name); continue }   // at its desk, or on its way there (drawn as a walker below)
      if (p.walking) { const sp = p.to === 'desk' ? null : layout.lounge.spots.find(x => x.id === p.to); seats.push({ ...s, ...(sp ? { spot: sp.id, kind: sp.kind, x: sp.x, y: sp.y, z: sp.z, facing: sp.facing, seat: sp.seat } : {}), walking: true, pose: 'walk' }); continue }
      // the place is read on THIS layout, never on the result: the page also reads the result of the room before on a layout made again, and
      // the room may have moved since (a board added). A place this room does not have: the bot is on its own.
      const sp = layout.lounge.spots.find(x => x.id === p.spot)
      seats.push(sp ? { ...s, spot: sp.id, kind: sp.kind, ...spotPoint(sp), pose: p.pose, sleeping: p.sleeping } : s)
    }
    // a bot at its desk whose walk started at a seat of the room, and the ones that walk to their desk
    const pods = layout.pods.map(pod => {
      let touched = false
      const ps = pod.seats.map(s => {
        const p = s.owner ? bots.get(s.owner.name) : null
        if (p && p.walking && p.to === 'desk') { touched = true; return { ...s, agent: null, away: true, walkingBack: s.owner } }
        if (!s.agent && s.owner && atDesk.has(s.owner.name)) { touched = true; return { ...s, agent: s.owner, away: false } }
        if (s.agent && p && p.at === 'lounge') {
          const sp = layout.lounge.spots.find(x => x.id === (p.walking ? p.to : p.spot))
          if (sp) seats.push(p.walking ? { spot: sp.id, agent: s.agent, kind: sp.kind, ...spotPoint(sp), hall: false, walking: true, pose: 'walk' } : { spot: sp.id, agent: s.agent, kind: sp.kind, ...spotPoint(sp), hall: false, pose: p.pose, sleeping: p.sleeping })
          touched = true
          return { ...s, agent: null, away: true }
        }
        return s
      })
      return touched ? { ...pod, seats: ps } : pod
    })
    // those walking back to their desk are listed as walkers on a nominal place at the desk
    const extra = []
    for (const pod of pods) {
      for (const s of pod.seats) {
        if (!s.walkingBack) continue
        extra.push({ spot: null, agent: s.walkingBack, kind: 'walk', x: s.x, y: s.y, z: SEAT_Z, facing: s.row ? 'back' : 'front', seat: 'stand', hall: false, walking: true, pose: 'walk', toDesk: true })
      }
    }
    eff = { ...layout, pods, lounge: { ...layout.lounge, seats: [...seats, ...extra] }, walkers: [], motion: res, lounge0: layout.lounge }
    per.set(res.key, eff)
  }
  eff.walkers = res.walkers
  eff.motion = res
  return eff
}
