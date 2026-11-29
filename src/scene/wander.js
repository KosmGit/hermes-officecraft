/* The common room's life: who walks where, and what each bot does where it is. Pure: no DOM, no clock, no random generator.
   Same input -> same output; every draw comes from a hash of the bot's name and the time block (src/scene/util.js).

   WHAT IS A FACT AND WHAT IS AMBIANCE. Where a bot is (desk or common room) is the only fact: it comes from the state (lounge.js presenceOf).
   The walk, the places a bot visits, what it does there are ambiance: they say nothing about the bot and are never written anywhere.

   THE WALK. Two things make a bot walk, both only when the page is live:
     - its presence changes (a card starts: common room -> desk; the card ends: desk -> common room): it walks from one to the other;
     - it is in the common room and a time block draws its turn (every 30 s to 3 min): it goes to another free place, stays, starts again.
   The way is a shortest path on a grid of free tiles (half a tile a cell): never through a desk, a wall, a piece of furniture or another bot.
   Nothing walks in a replay, under reduced motion or in sober mode: every bot is on its own place of the room (lounge.js), as drawn.

   wanderStep(agents, layout, nowMs, prev, opt) -> { bots, walkers, prev, key }
     agents   the scene's agents (name, state)               layout  layoutScene(model)
     prev     what the last call returned (`.prev`), or null: a bot appears on its place, it does not walk to it
     opt      { night, still, season }   still: nobody moves (replay, reduced motion, sober mode)
     bots     Map name -> where the bot is: { name, at: 'lounge' | 'desk', spot, x, y, z, facing, seat, pose, sleeping, walking, step }
     walkers  the bots that walk now (the subset of `bots` with walking = true), in name order
     key      a string that changes when a bot starts or ends a walk or changes place or activity (the page re-places its labels then)
   withMotion(layout, result) -> the layout as it stands now (bots on the places they occupy, walkers set apart): draw.js, labels.js and the page read it. */
import { SEAT_Z, TD } from './constants.js'
import { floorProps } from './floorprops.js'
import { loungeFurniture } from './layout.js'
import { hash } from './util.js'

/** One grid cell = half a tile. */
export const CELL = 0.5
/** The time block a bot may leave in (ms): one turn at most a block, at a moment of the block drawn from its name. 30 s to 3 min between two turns. */
export const BLOCK_MS = 105_000
/** What a bot does on its place is drawn again every slot (ms), so that nobody plays the same game all day. */
export const EPOCH_MS = 1_200_000
const TURN_FROM = 15_000
const TURN_SPAN = 75_000
/** Walking speed (tiles a second) and the longest a walk may last (s): a long way is walked faster. */
export const SPEED = 2.4
const WALK_MAX_S = 6.5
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

/** The boxes nobody walks through (tiles): [x0, y0, x1, y1]. Walls, desks and their chairs, the furniture of the room, what stands in front of it. */
export function obstacles(layout, season = null) {
  const { X, Y, pods, you, lounge } = layout
  const B = [[-9, -9, 0.9, Y + 9], [-9, -9, X + 9, 0.9], [X - 0.6, -9, X + 9, Y + 9], [-9, Y - 0.6, X + 9, Y + 9]]
  for (const p of pods) B.push([p.x0 - 0.2, p.y0 - 0.8, p.x0 + p.w + 0.2, p.y0 + TD + 0.8])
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
  const g = { nx, ny, blocked, area, main, season }
  GRIDS.set(layout, g)
  return g
}

const cellOf = (g, x, y) => Math.min(g.ny - 1, Math.max(0, Math.floor(y / CELL))) * g.nx + Math.min(g.nx - 1, Math.max(0, Math.floor(x / CELL)))
const cellX = (g, c) => ((c % g.nx) + 0.5) * CELL
const cellY = (g, c) => (Math.floor(c / g.nx) + 0.5) * CELL

/** The free cell nearest to a point (the cell of a bot's place is inside its furniture: it steps out of it), -1 if none within 2.5 tiles. */
export function accessOf(g, x, y, hard = null) {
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
 * `dyn`: { hard: Set(cell) } cells nobody may use now (another bot's place, another walker's way), `soft: Set(cell)` cells that cost more (beside a bot).
 */
export function findPath(g, from, to, dyn = null) {
  if (from < 0 || to < 0 || g.blocked[from] || g.blocked[to]) return null
  const hard = dyn?.hard
  const soft = dyn?.soft
  if (hard && (hard.has(to) || hard.has(from))) return null
  const N = g.nx * g.ny
  const cost = new Float32Array(N).fill(Infinity)
  const back = new Int32Array(N).fill(-1)
  const tx = to % g.nx
  const ty = Math.floor(to / g.nx)
  const hf = c => { const dx = Math.abs((c % g.nx) - tx); const dy = Math.abs(Math.floor(c / g.nx) - ty); return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy) }
  const open = []
  cost[from] = 0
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
        const k = cost[c] + (di && dj ? 1.4142 : 1) + (soft && soft.has(n) ? 2 : 0)
        if (k < cost[n] - 1e-9) { cost[n] = k; back[n] = c; push(open, k + hf(n), n) }
      }
    }
  }
  if (back[to] < 0 && from !== to) return null
  const out = [to]
  for (let c = to; c !== from; c = back[c]) out.push(back[c])
  return out.reverse()
}

/** True when the straight line between two points crosses only free cells (sampled every 0.1 tile). */
function sees(g, hard, x0, y0, x1, y1) {
  const len = Math.hypot(x1 - x0, y1 - y0)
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

/**
 * The route of a walk: points in tiles from `a` = [x, y] to `b`, going by free cells. null when there is no way (the caller then does not walk).
 * The first and last hops (the chair, the sofa) are short and straight; everything between is on the grid, the corners cut where the line is free.
 */
export function routeOf(g, a, b, dyn = null) {
  const c0 = accessOf(g, a[0], a[1], dyn?.hard)
  const c1 = accessOf(g, b[0], b[1], dyn?.hard)
  const cells = findPath(g, c0, c1, dyn)
  if (!cells) return null
  const pts = cells.map(c => [cellX(g, c), cellY(g, c)])
  const keep = [pts[0]]
  let i = 0
  while (i < pts.length - 1) {
    let j = pts.length - 1
    while (j > i + 1 && !sees(g, dyn?.hard, pts[i][0], pts[i][1], pts[j][0], pts[j][1])) j--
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

/**
 * One step of the room. `prev` null (first image, or a page that just showed a replay): everybody on their place, nobody walks.
 * Nothing is mutated: `prev` of the answer goes back in the next call.
 */
export function wanderStep(agents, layout, nowMs, prev, opt = {}) {
  const night = !!opt.night
  const lounge = layout.lounge
  const spots = lounge.spots || []
  const bots = new Map()
  const next = new Map()
  const walkers = []
  if (!lounge.blocks || !spots.length) return { bots, walkers, prev: { bots: next }, key: '' }
  const g = gridOf(layout, opt.season || null)
  const spotBy = new Map(spots.map(s => [s.id, s]))
  const homeOf = new Map(lounge.seats.map(s => [s.agent.name, s.spot]))
  const deskOf = new Map()   // name -> { x, y, row, at: whether it sits there }
  for (const p of layout.pods) for (const s of p.seats) if (s.owner) deskOf.set(s.owner.name, { x: s.x, y: s.y, row: s.row, here: Boolean(s.agent) })
  const still = Boolean(opt.still) || !prev
  const before = prev?.bots || new Map()
  const list = [...agents].sort((p, q) => (p.name < q.name ? -1 : p.name > q.name ? 1 : 0))
  const j = Math.floor(nowMs / BLOCK_MS)
  const ep = Math.floor(nowMs / EPOCH_MS)

  // the places taken (a bot on it, or on its way to it) and the cells that are not free now
  const occ = new Map()   // spotId -> name
  const hardBy = new Map()   // cell -> Set(names that hold it): a bot's own cell never stops it
  const soft = new Set()
  const reserved = new Map()   // name -> Set(cells of its walk)
  const claim = (name, spot) => { if (spot) occ.set(spot, name) }
  const block = (name, x, y) => {
    const c = accessOf(g, x, y)
    if (c < 0) return
    if (!hardBy.has(c)) hardBy.set(c, new Set())
    hardBy.get(c).add(name)
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) soft.add(c + dj * g.nx + di)
  }
  if (!still) {
    for (const a of list) {
      const b = before.get(a.name)
      if (!b) continue
      if (b.walk) { claim(a.name, b.walk.to !== 'desk' ? b.walk.to : null); reserved.set(a.name, b.walk.cells) } else if (b.at === 'lounge' && b.spot) { claim(a.name, b.spot); const sp = spotBy.get(b.spot); if (sp) block(a.name, sp.x, sp.y) }
    }
  }
  // wide: a bot at rest also keeps the cells around its own clear (a walker does not brush past it); tried first, the narrow one when no way is left
  const dynFor = (name, wide = false) => {
    const h = new Set()
    for (const [c, who] of hardBy) {
      if (wide === null || who.size <= (who.has(name) ? 1 : 0)) continue
      h.add(c)
      if (wide) for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) h.add(c + dj * g.nx + di)
    }
    for (const [n, cells] of reserved) {
      if (n === name) continue
      for (const c of cells) {
        h.add(c)
        if (wide) for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) h.add(c + dj * g.nx + di)
      }
    }
    return { hard: h, soft }
  }

  const finish = (a, b, extra = {}) => {
    const out = { ...b, ...extra }
    next.set(a.name, out)
    return out
  }
  const posOf = (a, b) => {
    // -> the bot's place now
    if (b.walk) {
      const w = b.walk
      const t = Math.max(0, nowMs - w.start)
      const d = Math.min(w.len, (t / 1000) * w.speed)
      const p = alongRoute(w, d)
      const moving = Math.hypot(p.dx, p.dy) > 1e-6
      const facing = moving && Math.abs(p.dx + p.dy) > 1e-6 ? (p.dx + p.dy > 0 ? 'front' : 'back') : (b.face || 'front')
      return { name: a.name, at: b.at, spot: null, x: p.x, y: p.y, z: SEAT_Z, facing, seat: 'stand', pose: 'walk', sleeping: false, walking: true, step: Math.floor(d * 2.2) % 4, to: w.to, face: facing }
    }
    if (b.at === 'desk') {
      const d = deskOf.get(a.name)
      return { name: a.name, at: 'desk', spot: null, x: d ? d.x : 0, y: d ? d.y : 0, z: SEAT_Z, facing: d && d.row ? 'back' : 'front', seat: 'sit', pose: null, sleeping: false, walking: false, step: 0 }
    }
    const sp = spotBy.get(b.spot) || spots[0]
    return { name: a.name, at: 'lounge', spot: sp.id, ...spotPoint(sp), pose: b.act || null, sleeping: SLEEPING.has(b.act), walking: false, step: 0 }
  }
  // a route keeps `CLEAR` tiles from every bot at rest (the ends of the route, where the walker is at home, are not asked: they are its own place)
  const clearOfBots = (name, route) => {
    const others = []
    for (const [n, b] of before) {
      if (n === name || b.walk || b.at !== 'lounge' || !b.spot) continue
      const sp = spotBy.get(b.spot)
      if (sp && occ.get(b.spot) === n) others.push(sp)
    }
    for (let i = 1; i < route.length; i++) {
      const [x0, y0] = route[i - 1]
      const [x1, y1] = route[i]
      const k = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.1))
      for (let s = 0; s <= k; s++) {
        const x = x0 + ((x1 - x0) * s) / k
        const y = y0 + ((y1 - y0) * s) / k
        for (const o of others) if (Math.hypot(x - o.x, y - o.y) < CLEAR) return false
      }
    }
    return true
  }
  // is another walker within 1.2 tiles of a point now?
  const walkerNear = (name, x, y) => {
    for (const [n, b] of before) {
      if (n === name || !b.walk) continue
      const p = alongRoute(b.walk, Math.min(b.walk.len, (Math.max(0, nowMs - b.walk.start) / 1000) * b.walk.speed))
      if (Math.hypot(p.x - x, p.y - y) < 1.2) return true
    }
    return false
  }
  const startWalk = (a, b, from, toSpot) => {
    // from: [x, y]; toSpot: spotId | 'desk' -> the bot with a walk, or null when there is no way
    const dest = toSpot === 'desk' ? (() => { const d = deskOf.get(a.name); return d ? [d.x, d.y] : null })() : (() => { const sp = spotBy.get(toSpot); return sp ? [sp.x, sp.y] : null })()
    if (!dest) return null
    let route = null
    // wide, then narrow, then only the other walkers' ways (a bot between two neighbours on a sofa still gets out: `clearOfBots` keeps its distance)
    for (const wide of [true, false, null]) {
      const r = routeOf(g, from, dest, dynFor(a.name, wide))
      if (r && clearOfBots(a.name, r)) { route = r; break }
    }
    if (!route) return null
    const m = measure(route)
    const speed = Math.max(SPEED, m.len / WALK_MAX_S)
    const cells = cellsOf(g, route)
    return { ...b, walk: { ...m, start: nowMs, speed, to: toSpot, cells } }
  }
  const nearestFree = (a, from) => {
    const mine = spotBy.get(homeOf.get(a.name))
    let best = null
    let bd = Infinity
    for (const sp of spots) {
      if (occ.has(sp.id) && occ.get(sp.id) !== a.name) continue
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
    const rest = lounging ? (b && b.at === 'lounge' && b.spot && spotBy.get(b.spot) ? b.spot : home) : null

    if (still || !b) {
      // first image, a replay, reduced motion, sober mode: on its place, no walk
      b = lounging ? { at: 'lounge', spot: home, block: j, act: null, nightOf: night, ep } : { at: 'desk', spot: null, block: j }
      if (lounging) { b.act = restPose(a, homeSp, night, still ? 0 : ep); claim(a.name, home) }
      bots.set(a.name, posOf(a, finish(a, b)))
      continue
    }

    if (lounging) {
      if (b.at === 'desk' || b.walk?.to === 'desk') {
        // its card ended: from where it stands (its desk, or on its way there) to a place of the room
        const from = b.walk ? (() => { const p = alongRoute(b.walk, Math.min(b.walk.len, ((nowMs - b.walk.start) / 1000) * b.walk.speed)); return [p.x, p.y] })() : (desk ? [desk.x, desk.y] : [homeSp.x, homeSp.y])
        const target = nearestFree(a, from)
        let nb = { at: 'lounge', spot: target.id, block: j, act: null, nightOf: night, ep, face: b.face }
        claim(a.name, target.id)
        if (LIVELY.has(a.state)) {
          const w = startWalk(a, nb, from, target.id)
          if (w) nb = w
        }
        if (!nb.walk) nb.act = restPose(a, target, night, ep)
        b = nb
      } else if (b.walk) {
        // on its way to a place: arrives
        if (nowMs - b.walk.start >= (b.walk.len / b.walk.speed) * 1000) {
          const sp = spotBy.get(b.walk.to) || homeSp
          b = { at: 'lounge', spot: sp.id, block: b.block, act: restPose(a, sp, night, ep), nightOf: night, ep, face: b.face }
          claim(a.name, sp.id)
          block(a.name, sp.x, sp.y)
        }
      } else {
        const sp = spotBy.get(rest)
        if (rest !== b.spot) b = { ...b, spot: rest, act: restPose(a, sp, night, ep) }
        if (b.nightOf !== night || b.ep !== ep) b = { ...b, nightOf: night, ep, act: restPose(a, sp, night, ep) }   // the light turns, or a new time slot: what it does is drawn again
        if (!LIVELY.has(a.state)) { if (b.act) b = { ...b, act: null } } else if (j > b.block) {
          // its time block: it may leave for another free place
          const at = j * BLOCK_MS + TURN_FROM + (hash(`${a.name}|turn|${j}`) % TURN_SPAN)
          if (nowMs >= at && nowMs >= (b.retry || 0) && walkerNear(a.name, sp.x, sp.y)) b = { ...b, retry: nowMs + 1500 }   // somebody is passing its seat: it waits
          else if (nowMs >= at && nowMs >= (b.retry || 0)) {
            // no free place or no way now: it tries again in 3 s, and gives up for this block after 20 tries
            const order = spots.filter(s => s.id !== b.spot && !occ.has(s.id)).sort((p, q) => hash(`${a.name}|to|${j}|${p.id}`) - hash(`${a.name}|to|${j}|${q.id}`))
            let gone = null
            for (const t of order.slice(0, 10)) {
              const w = startWalk(a, { ...b, block: j }, [sp.x, sp.y], t.id)
              if (w) { gone = { w, t }; break }
            }
            if (gone) { occ.delete(b.spot); claim(a.name, gone.t.id); b = { ...gone.w, spot: null, at: 'lounge', retry: 0, tries: 0 } } else b = { ...b, retry: nowMs + 3000, tries: (b.tries || 0) + 1, ...((b.tries || 0) >= 19 ? { block: j, tries: 0 } : {}) }
          }
        }
        if (!b.walk) claim(a.name, b.spot)
      }
    } else if (wantsDesk) {
      if (b.at === 'lounge') {
        const sp = spotBy.get(b.spot)
        const from = b.walk ? (() => { const p = alongRoute(b.walk, Math.min(b.walk.len, ((nowMs - b.walk.start) / 1000) * b.walk.speed)); return [p.x, p.y] })() : (sp ? [sp.x, sp.y] : [desk.x, desk.y])
        if (b.walk && b.walk.to !== 'desk') occ.delete(b.walk.to)
        if (b.spot) occ.delete(b.spot)
        let nb = { at: 'desk', spot: null, block: j, face: b.face }
        const w = startWalk(a, nb, from, 'desk')
        b = w || nb
      } else if (b.walk && nowMs - b.walk.start >= (b.walk.len / b.walk.speed) * 1000) b = { at: 'desk', spot: null, block: j, face: b.face }
    }
    const done = finish(a, b)
    const p = posOf(a, done)
    bots.set(a.name, p)
    if (p.walking) walkers.push(p)
    if (done.walk) reserved.set(a.name, done.walk.cells)
  }
  // the key: where everybody stands (a walker by its goal), what each does; a step of the walk does not change it
  const key = [...bots.values()].map(p => `${p.name}:${p.walking ? `>${p.to}` : `${p.at}.${p.spot || ''}.${p.pose || ''}`}`).join(',')
  return { bots, walkers, prev: { bots: next }, key }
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
    const mine = new Set()
    for (const s of layout.lounge.seats) {
      const p = bots.get(s.agent.name)
      mine.add(s.agent.name)
      if (!p || p.at === 'desk') continue   // gone to its desk: not in the room
      if (p.walking) { const sp = p.to === 'desk' ? null : layout.lounge.spots.find(x => x.id === p.to); seats.push({ ...s, ...(sp ? { spot: sp.id, kind: sp.kind, x: sp.x, y: sp.y, z: sp.z, facing: sp.facing, seat: sp.seat } : {}), walking: true, pose: 'walk' }); continue }
      const sp = layout.lounge.spots.find(x => x.id === p.spot)
      seats.push({ ...s, spot: p.spot, kind: sp ? sp.kind : s.kind, x: p.x, y: p.y, z: p.z, facing: p.facing, seat: p.seat, pose: p.pose, sleeping: p.sleeping })
    }
    // a bot at its desk whose walk started at a seat of the room, and the ones that walk to their desk
    const pods = layout.pods.map(pod => {
      let touched = false
      const ps = pod.seats.map(s => {
        const p = s.owner ? bots.get(s.owner.name) : null
        if (p && p.walking && p.to === 'desk') { touched = true; return { ...s, agent: null, away: true, walkingBack: s.owner } }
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
