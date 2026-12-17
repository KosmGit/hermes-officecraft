/* Dynamic layer: furniture and characters in painter's order, on top of the baked base. */
import { agentSpriteKept, GREY_STATES } from './agent.js'
import { drawClockHands } from './clock.js'
import { E, hslc, hx, mulc } from './color.js'
import { CHAIR_PULL, DESK_Z, SEAT_Z, TD } from './constants.js'
import { beacon, bell, extinguisher, mascot, movingBox, nightLight, pumpkin, trophyCabinetLeft, xmasTree } from './decor.js'
import { floorProps } from './floorprops.js'
import { BLOCKS } from './lounge.js'
import { pulledChairBox, restPose } from './wander.js'
import { boardGame, foosTable, laidTable, teaBar, tvCorner } from './breakroom.js'
import { cupOff, drawPile, pileOf } from './pile.js'
import { deskProps, drawChairBack, drawChairSeat, drawMonitor, halo, haloOf, meetingTable, plant, screenGlow, screenLight, steam } from './furniture.js'
import { mailRoom, pendingDecisions, powerCut, powerPanel, shiftBoard, yourDesk } from './infra.js'
import { achievementIds, gatewayDown, hasAchievement, incidentBoardsOf } from './model.js'
import { PAL, lookOf } from './palette.js'
import { Px, box, shadeFor } from './raster.js'
import { setStyle } from './style.js'
import { hash } from './util.js'

/* The project filter washes what is NOT in that project towards the room's own neutral
   (light by day, dark by night). Only what a project owns is washed, in painter's order (an object drawn later, in front, stays vivid). */
const WASH = { day: [238, 240, 244], night: [16, 18, 26] }
export const WASH_ALPHA = 0.6

/**
 * Draw with `draw()` then wash every pixel of `box` it changed (and, when `inFloor` says so, the bare floor under it). `box` in art pixels.
 * The wash is a mix, so a washed object stays readable: dimmed, never hidden.
 */
function washed(px, box, inFloor, night, draw) {
  const s = washOpen(px, box, inFloor, night)
  draw()
  if (s) washClose(px, s)
}

/** Open a wash: remember the pixels of `box` as they are now (null when the box is outside the frame). `washClose` washes what has changed since. */
function washOpen(px, box, inFloor, night) {
  const x0 = Math.max(0, Math.floor(box.x0))
  const y0 = Math.max(0, Math.floor(box.y0))
  const x1 = Math.min(px.w, Math.ceil(box.x1))
  const y1 = Math.min(px.h, Math.ceil(box.y1))
  const w = x1 - x0
  if (w <= 0 || y1 <= y0) return null
  const before = new Uint8ClampedArray(w * (y1 - y0) * 4)
  for (let y = y0; y < y1; y++) before.set(px.d.subarray((y * px.w + x0) * 4, (y * px.w + x1) * 4), (y - y0) * w * 4)
  return { x0, y0, x1, y1, w, before, inFloor, c: night ? WASH.night : WASH.day }
}

function washClose(px, s) {
  const { x0, y0, x1, y1, w, before, inFloor, c } = s
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const j = (y * px.w + x) * 4
      if (!px.d[j + 3]) continue
      const k = ((y - y0) * w + (x - x0)) * 4
      const changed = px.d[j] !== before[k] || px.d[j + 1] !== before[k + 1] || px.d[j + 2] !== before[k + 2] || px.d[j + 3] !== before[k + 3]
      if (changed || (inFloor && inFloor(x + 0.5, y + 0.5))) px.mix(x, y, c, WASH_ALPHA)
    }
  }
}

/** Run `draw()` inside an open wash so that what it paints is not washed with the rest (a walker has its own wash): the pixels it changed become the wash's reference. */
function washApart(px, s, rect, draw) {
  const x0 = Math.max(s.x0, Math.floor(rect.x0))
  const y0 = Math.max(s.y0, Math.floor(rect.y0))
  const x1 = Math.min(s.x1, Math.ceil(rect.x1))
  const y1 = Math.min(s.y1, Math.ceil(rect.y1))
  if (x1 <= x0 || y1 <= y0) { draw(); return }
  const was = new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4)
  for (let y = y0; y < y1; y++) was.set(px.d.subarray((y * px.w + x0) * 4, (y * px.w + x1) * 4), (y - y0) * (x1 - x0) * 4)
  draw()
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const j = (y * px.w + x) * 4
      const k = ((y - y0) * (x1 - x0) + (x - x0)) * 4
      if (px.d[j] === was[k] && px.d[j + 1] === was[k + 1] && px.d[j + 2] === was[k + 2] && px.d[j + 3] === was[k + 3]) continue
      const m = ((y - s.y0) * s.w + (x - s.x0)) * 4
      s.before[m] = px.d[j]; s.before[m + 1] = px.d[j + 1]; s.before[m + 2] = px.d[j + 2]; s.before[m + 3] = px.d[j + 3]
    }
  }
}

/** Art-pixel box of a pod (rug + what stands on it, characters included) and its floor test. Pure geometry, shared with the page's hit tests. */
export function podArea(layout, p) {
  const { ox, oy } = layout.origin
  const P = (x, y, z) => [ox + (x - y) * 16, oy + (x + y) * 8 - z]
  const rx0 = p.x0 - 0.45
  const ry0 = p.y0 - 1.2
  const rw = p.w + 0.9
  const rd = TD + 2.4
  const pts = [P(rx0, ry0, 0), P(rx0 + rw, ry0, 0), P(rx0, ry0 + rd, 0), P(rx0 + rw, ry0 + rd, 0)]
  const box = { x0: Math.min(...pts.map(q => q[0])) - 2, x1: Math.max(...pts.map(q => q[0])) + 2, y0: Math.min(...pts.map(q => q[1])) - 56, y1: Math.max(...pts.map(q => q[1])) + 3 }
  const inFloor = (x, y) => {
    const a = (x - ox) / 16
    const b = (y - oy) / 8
    const u = (a + b) / 2
    const v = (b - a) / 2
    return u >= rx0 && u <= rx0 + rw && v >= ry0 && v <= ry0 + rd
  }
  return { box, inFloor }
}

/** Selection square of an agent at rest (no halo): a light neutral, readable on the floor by day and by night. */
const RING_REST = [226, 230, 238]

/** The frame buffers of the callers that paint frame after frame (`opts.reuse`): one per scene size (W x H), the last few sizes kept. A layout is made
 *  again at every walk of the common room, a size almost never changes: a buffer per layout would be a new 0.8 MB every few seconds. */
const FRAME_BUFFERS = new Map()
const FRAME_BUFFERS_KEPT = 3
function frameBuffer(w, h) {
  const k = `${w}x${h}`
  const have = FRAME_BUFFERS.get(k)
  if (have) { FRAME_BUFFERS.delete(k); FRAME_BUFFERS.set(k, have); return have }   // the most recently used goes last
  const d = new Uint8ClampedArray(w * h * 4)
  FRAME_BUFFERS.set(k, d)
  while (FRAME_BUFFERS.size > FRAME_BUFFERS_KEPT) FRAME_BUFFERS.delete(FRAME_BUFFERS.keys().next().value)
  return d
}

/**
 * One frame of the room: { W, H, d } (RGBA). `d` is a new buffer, owned by the caller. A caller that paints a scene again and again and
 * uses each frame before the next one (the page's animation) passes `{ reuse: true }`: the frame is then drawn into the buffer of that scene size,
 * the same one every time, whatever layout it is (a 756 KB buffer per frame at 12 bots is ~10 GB an hour for the collector). Such a caller must copy `d` to keep it.
 */
export function drawScene(layout, base, model, frame = 0, opts = null) {
  const { pods, lounge, X, Y } = layout
  const night = !!model.night
  const art = !model.classic   // the second art pass (base.js); false = the first art direction, kept pixel for pixel
  const sprOpt = art ? { art: true, marker: model.markers !== false } : undefined
  const decor = model.decor
  setStyle(decor.style || null)   // furniture colours follow the decorator's fiche, whatever was drawn before
  const sober = !!decor.sober
  const ops = model.ops
  const selected = model.selected
  const accent = model.accent
  const px = new Px(layout.W, layout.H, layout.origin.ox, layout.origin.oy, opts?.reuse ? frameBuffer(layout.W, layout.H) : null)
  px.d.set(base.d)
  px.L = base.L
  const P = (x, y, z) => px.P(x, y, z)
  const agents = model.agents || []
  const anyWorking = agents.some(a => a.state === 'working')
  const incidents = incidentBoardsOf(decor)
  const has = id => hasAchievement(decor, id)
  // the selection square takes the agent's state hue (same as its floor halo); a state without halo (resting, new) gets a neutral light grey.
  // classic keeps the accent ring of the first art direction, pixel for pixel.
  const ring = (x, y, state) => {
    const c = E(art ? haloOf(state) || RING_REST : accent)
    const pts = [P(x - 0.42, y - 0.42), P(x + 0.42, y - 0.42), P(x + 0.42, y + 0.42), P(x - 0.42, y + 0.42)]
    for (let i = 0; i < 4; i++) px.line(pts[i], pts[(i + 1) % 4], c)
  }
  let lastSprite = null   // the sprite the last spriteAt put down: drawWalker keeps its pixels (see `shown`)
  const spriteAt = (a, x, y, z, facing, kind, wash = false, pose = null, step = 0, seat = null) => {
    const [ax, ay] = P(x, y, z)
    const spr = agentSpriteKept(a, facing, frame, kind, (pose || seat) && sprOpt ? { ...sprOpt, ...(pose ? { pose, step } : {}), ...(seat ? { seat } : {}) } : sprOpt)
    const X0 = Math.round(ax)
    const Y0 = Math.round(ay)
    lastSprite = { spr, X0, Y0 }
    // at night, who sits before a lit screen has its light on the face and the chest (front row: the screen is between it and us)
    const lit = art && night && facing === 'front' && !kind ? screenLight(a.state) : null
    const put = () => {
      if (haloOf(a.state, art)) spr.aura(px, X0, Y0, haloOf(a.state, art), a.state === 'active' || a.state === 'queued' || frame % 4 < 2)
      spr.blit(px, X0, Y0, GREY_STATES.has(a.state) && !(art && a.state === 'new'), lit ? { c: lit, a: 0.1, y0: -30, y1: -8 } : undefined)
    }
    if (wash) washed(px, { x0: X0 - 24, y0: Y0 - 50, x1: X0 + 24, y1: Y0 + 12 }, null, night, put)
    else put()
  }
  // the pose of a bot at rest: what the page's planner says (layout.lounge.seats[].pose), else what it does on a place of that kind (the layout alone,
  // a replay, the postcard: nobody has walked, every bot does the thing of its place)
  const poseOf = (a, s) => (art ? (s.pose !== undefined ? s.pose : restPose(a, s, night)) : null)
  // the bots that walk, in painter's order among what stands in the room: a walker is behind a box when it lies wholly at smaller x or y
  const agentBy = new Map((model.agents || []).map(a => [a.name, a]))
  const walkers = art && layout.walkers?.length ? [...layout.walkers].sort((p, q) => p.x + p.y - (q.x + q.y)) : []
  const walked = new Set()
  let washing = null   // the wash of the island being drawn (project filter), when a walker is drawn between two of its pieces
  const drawWalker = w => {
    const a = agentBy.get(w.name)
    if (!a) return
    const go = () => {
      halo(px, w.x, w.y, a.state, frame, art)
      if (a.name === selected) ring(w.x, w.y, a.state)
      spriteAt(a, w.x, w.y, SEAT_Z, w.facing, undefined, Boolean(model.dim) && a.home !== model.dim.project, 'walk', w.step)
    }
    if (!washing) go()
    else {
      const [fx, fy] = P(w.x, w.y, 0)
      washApart(px, washing, { x0: fx - 32, y0: fy - 64, x1: fx + 32, y1: fy + 18 }, go)
    }
    if (lastSprite) shownOf(w, lastSprite)
  }
  // `box` = [x0, y0, x1, y1], what is about to be drawn, in tiles. The foot of a walker is behind a box when it lies at smaller x or y than the box's near
  // corner and is not also past its far side on the other axis (then the two do not overlap on the screen): a walker that is not behind it is drawn after it.
  // A walker that is drawn takes with it the walkers behind it that its sprite overlaps (they are drawn first: one that waited for a later piece would be drawn over it).
  const drawBefore = w => {
    for (const u of walkers) {
      if (u === w) break
      if (!walked.has(u) && Math.abs((u.x - u.y) - (w.x - w.y)) * 16 < 24 && (w.x + w.y) - (u.x + u.y) < 5.5) drawBefore(u)
    }
    walked.add(w)
    drawWalker(w)
  }
  // A walker is drawn before the first piece that stands in front of it, and the pieces of the room come in a fixed order, not in depth order: a piece that
  // comes later and stands behind it (the walker is in front of that piece) may be drawn over its pixels where the two overlap on the screen, by a pixel or
  // three (a piece paints a little past its footprint: a rim, a shadow). The pixels of each walker's sprite are kept as they were drawn; the piece behind
  // it that comes next gives back what it changed of them, and only that (a pixel that a piece in front had covered stays covered).
  const shown = []   // { w, idx: the pixels of the sprite, rgb: what they were, cx: its column on the screen, was }: the walkers drawn so far
  const shownOf = (w, { spr, X0, Y0 }) => {
    const idx = []
    for (const k of spr.m.keys()) {
      const x = X0 + (k & 511) - 256
      const y = Y0 + (k >> 9) - 128
      if (x >= 0 && y >= 0 && x < px.w && y < px.h) idx.push(y * px.w + x)
    }
    const rgb = new Uint8ClampedArray(idx.length * 4)
    for (let i = 0; i < idx.length; i++) for (let c = 0; c < 4; c++) rgb[i * 4 + c] = px.d[idx[i] * 4 + c]
    shown.push({ w, idx: Int32Array.from(idx), rgb, cx: px.ox + (w.x - w.y) * 16, was: null })
  }
  const sameAs = (e, i) => {
    const j = e.idx[i] * 4
    return px.d[j] === e.rgb[i * 4] && px.d[j + 1] === e.rgb[i * 4 + 1] && px.d[j + 2] === e.rgb[i * 4 + 2] && px.d[j + 3] === e.rgb[i * 4 + 3]
  }
  // before a piece: the walkers in front of it that it comes near on the screen, with the pixels that are still theirs
  const watch = box => {
    for (const e of shown) {
      const { w } = e
      if (!(w.x >= box[2] || w.y >= box[3])) continue   // not in front of this piece: it is meant to hide it
      if (e.cx + 20 < px.ox + (box[0] - box[3]) * 16 - 20 || e.cx - 20 > px.ox + (box[2] - box[1]) * 16 + 20) continue   // far from it on the screen (the sprite, its glow; the piece and what it paints past its footprint)
      const mine = new Uint8Array(e.idx.length)
      for (let i = 0; i < mine.length; i++) mine[i] = sameAs(e, i) ? 1 : 0
      e.was = mine
    }
  }
  // after a piece: what it changed of those pixels is the walker's again
  const restore = () => {
    for (const e of shown) {
      if (!e.was) continue
      for (let i = 0; i < e.was.length; i++) {
        if (!e.was[i] || sameAs(e, i)) continue
        const j = e.idx[i] * 4
        for (let c = 0; c < 4; c++) px.d[j + c] = e.rgb[i * 4 + c]
      }
      e.was = null
    }
  }
  const flush = (box = null) => {
    restore()   // the piece drawn since the last call
    if (opts?.trace) opts.trace(box, px.d)   // a test reads the frame between two pieces
    for (const w of walkers) if (!walked.has(w) && (box == null || ((w.x <= box[0] || w.y <= box[1]) && !(w.x >= box[2] || w.y >= box[3])))) drawBefore(w)
    if (box) watch(box)
  }
  const flushThen = (box, fn) => { flush(box); fn() }
  // the clock hands: per frame, over the baked face, so the base never depends on the minute
  drawClockHands(px, layout, model.nowMs)
  // back-wall furniture
  box(px, 0.2, 0.15, 0, 0.7, 0.55, 44, { t: PAL.rackT, l: PAL.rack, r: mulc(PAL.rack, 0.8) })
  for (let i = 0; i < 6; i++) {
    const [lx, ly] = P(0.32 + (i % 3) * 0.18, 0.7, 36 - Math.floor(i / 3) * 9)
    const on = !anyWorking || (frame + i) % 3 !== 0
    px.put(Math.round(lx), Math.round(ly), E(i === 5 ? PAL.ledB : on ? PAL.ledG : mulc(PAL.ledG, 0.35)), true)
  }
  const spots = layout.furniture || []
  spots.forEach((ax, i) => {
    if (i === 0 && spots.length > 1) {
      box(px, ax - 0.65, 0.05, 0, 1.3, 0.4, 38, { t: PAL.woodT, l: PAL.wood, r: PAL.woodD })
      for (let k = 0; k < 3; k++) {
        for (let j = 0; j < 6; j++) {
          const [bx, by] = P(ax - 0.6 + j * 0.2, 0.45, 6 + k * 11)
          const c = hslc(hash('book' + k + j) % 360, 45, 52)
          for (let t = 0; t < 7; t++) { px.put(Math.round(bx), Math.round(by) - t, c); px.put(Math.round(bx) + 1, Math.round(by) - t + 1, mulc(c, 0.8)) }
        }
      }
    } else plant(px, ax, 0.45, true)
  })
  if (!sober) trophyCabinetLeft(px, layout.cabinetY, achievementIds(decor), decor.medals?.length ? decor.medals : null)
  // kitchenette + door side
  const L0 = lounge.x0
  powerPanel(px, 0, 2.2, frame, ops)
  mailRoom(px, L0 + 4.3, ops)
  shiftBoard(px, L0 + 5.35, night, ops)
  box(px, L0 + 0.25, 0.05, 0, 2.3, 0.55, 15, { t: PAL.counterT, l: PAL.cab, r: PAL.cabD, hi: hx('#ffffff') })
  if (has('thrifty')) {
    box(px, L0 + 0.4, 0.1, 15, 0.5, 0.36, 12, { t: hx('#e9edf1'), l: hx('#c3cbd3'), r: hx('#9aa5b0'), hi: hx('#ffffff') })
    box(px, L0 + 0.48, 0.44, 19, 0.3, 0.06, 4, { t: hx('#2b2f36'), l: hx('#b3261e'), r: hx('#8a1d17') })
  } else box(px, L0 + 0.45, 0.12, 15, 0.35, 0.3, 9, { t: hx('#3a3f48'), l: hx('#2b2f36'), r: hx('#22252b') })
  if (has('quick')) bell(px, L0 + 1.8, 0.35, 15)
  px.put(...P(L0 + 0.62, 0.42, 20).map(Math.round), E(anyWorking ? hx('#ff5a4a') : hx('#7a2a24')), true)
  box(px, L0 + 1.1, 0.15, 15, 0.18, 0.18, 4, shadeFor(hx('#f2efe9')))
  if (art) { steam(px, L0 + 1.19, 0.24, 19, frame); steam(px, L0 + (has('thrifty') ? 0.65 : 0.62), 0.3, has('thrifty') ? 27 : 24, frame + 2) }   // the coffee is hot
  box(px, L0 + 2.7, 0.1, 0, 0.4, 0.4, 16, shadeFor(hx('#e9edf1')))
  box(px, L0 + 2.74, 0.14, 16, 0.32, 0.32, 13, { t: E(hx('#b9e2f7')), l: E(hx('#9fd3f0')), r: E(hx('#86c3e6')) })
  // pods
  const dim = model.dim || null   // { boards: [slug], hall: bool }: what the project filter washes (absent = nothing)
  const dimPods = new Set(dim?.boards || [])
  // a desk whose bot is in the common room stays: its chair is pushed back, its screen is off, nobody stands on its ring. The chair then sticks out of the
  // island's box: it is a piece of its own, drawn after the walkers behind it and before the ones in front of it (back row before the island, front row after it)
  const pulledChair = (p, s) => {
    flush(pulledChairBox(s))
    if (s.row) { drawChairSeat(px, s.x, s.y + CHAIR_PULL); drawChairBack(px, s.x, s.y + CHAIR_PULL, 1, art ? p.hue : null) } else { drawChairBack(px, s.x, s.y - CHAIR_PULL, -1, art ? p.hue : null); drawChairSeat(px, s.x, s.y - CHAIR_PULL) }
  }
  for (const p of pods) {
    // the project filter washes the whole island in one go, the walkers who pass between its pieces excepted
    const a = dimPods.has(p.b.slug) ? podArea(layout, p) : null
    washing = a ? washOpen(px, a.box, a.inFloor, night) : null
    for (const s of p.seats) if (s.away && !s.row) pulledChair(p, s)
    const TY = p.y0
    const r0 = p.seats.filter(s => s.row === 0)
    const r1 = p.seats.filter(s => s.row === 1)
    // each piece of the island is drawn after the walkers behind it: the seats of the back row, the desk, the seats of the front row
    for (const s of r0) {
      if (s.away) continue
      flush([s.x - 0.4, s.y - 0.4, s.x + 0.4, s.y + 0.3])
      if (s.agent) halo(px, s.x, s.y, s.agent.state, frame, art)
      drawChairBack(px, s.x, s.y, -1, art ? p.hue : null)
      drawChairSeat(px, s.x, s.y)
      if (s.agent && s.agent.name === selected) ring(s.x, s.y, s.agent.state)
      if (s.agent) spriteAt(s.agent, s.x, s.y, SEAT_Z, 'front')
    }
    flush([p.x0, TY, p.x0 + p.w, TY + TD])
    for (const [lx, ly] of [[p.x0 + 0.08, TY + 0.08], [p.x0 + p.w - 0.16, TY + 0.08], [p.x0 + 0.08, TY + TD - 0.16], [p.x0 + p.w - 0.16, TY + TD - 0.16]]) box(px, lx, ly, 0, 0.08, 0.08, DESK_Z - 2, shadeFor(PAL.leg))
    box(px, p.x0, TY, DESK_Z - 2, p.w, TD, 2, { t: PAL.deskT, l: PAL.deskL, r: PAL.deskR, hi: hx('#ffffff') })
    if (art && night) {
      // a lit screen lights the desk top before it, on its agent's side (what stands on the desk is drawn over it)
      for (const s of p.seats) {
        const c = s.agent ? screenLight(s.agent.state) : null
        if (c) screenGlow(px, Math.max(p.x0, s.x - 0.55), s.row ? TY + TD / 2 + 0.16 : TY + 0.02, Math.min(p.x0 + p.w, s.x + 0.55), s.row ? TY + TD - 0.02 : TY + 0.5, DESK_Z, c, s.agent.state === 'working' ? 0.22 : 0.13)
      }
    }
    for (const s of r0) {
      deskProps(px, s.x, TY + 0.12, s.owner, 0, sober, art ? frame : null)
      const L = s.owner ? lookOf(s.owner.name) : null
      if (L && L.dual) { drawMonitor(px, s.x - 0.62, TY + 0.5, 0.58, false); drawMonitor(px, s.x + 0.02, TY + 0.5, 0.58, false) } else drawMonitor(px, s.x - 0.36, TY + 0.5, 0.72, false)
    }
    box(px, p.x0 + 0.05, TY + TD / 2 - 0.03, DESK_Z, p.w - 0.1, 0.06, 9, { t: hslc(p.hue, 30, 70), l: hslc(p.hue, 34, 55), r: hslc(p.hue, 34, 44) })
    for (const s of r1) {
      const L = s.owner ? lookOf(s.owner.name) : null
      if (L && L.dual) { drawMonitor(px, s.x - 0.6, TY + TD / 2 + 0.1, 0.58, true, s.agent, frame, night); drawMonitor(px, s.x + 0.02, TY + TD / 2 + 0.1, 0.58, true, s.agent, frame, night) } else drawMonitor(px, s.x - 0.36, TY + TD / 2 + 0.1, 0.72, true, s.agent, frame, night)
      if (art) drawPile(px, s.x, TY, 1, pileOf(s.owner))   // the pile of folders, between its screens and its keyboard (front row only)
      deskProps(px, s.x, TY + TD - 0.36, s.owner, 1, sober, art ? frame : null, art && cupOff(pileOf(s.owner)))   // no cup beside the pile
    }

    for (const s of r1) {
      if (s.away) continue
      flush([s.x - 0.4, s.y - 0.3, s.x + 0.4, s.y + 0.45])
      if (s.agent) halo(px, s.x, s.y, s.agent.state, frame, art)
      drawChairSeat(px, s.x, s.y)
      if (s.agent && s.agent.name === selected) ring(s.x, s.y, s.agent.state)
      const hung = art && s.agent?.state === 'new'   // the jacket hangs on the chair's back, not behind it
      if (s.agent && !hung) spriteAt(s.agent, s.x, s.y, SEAT_Z, 'back')
      drawChairBack(px, s.x, s.y, 1, art ? p.hue : null)
      if (hung) spriteAt(s.agent, s.x, s.y + 0.3, SEAT_Z + 3, 'back')
    }
    if (has('owl') && decor.owlBoard === p.b.slug) nightLight(px, p.x0 + p.w - 0.2, TY + TD - 0.25, night)
    if (incidents.includes(p.b.slug)) beacon(px, p.x0 + p.w / 2, TY + TD / 2, frame)
    if (!sober) for (const s of p.seats) if (s.owner && (decor.recruits || []).includes(s.owner.name)) movingBox(px, s.x + 0.62, s.y + (s.row ? 0.15 : -0.1))
    for (const s of p.seats) if (s.away && s.row) pulledChair(p, s)
    if (washing) washClose(px, washing)
    washing = null
  }
  // the common room's other corners (src/scene/lounge.js): each block's furniture and its places, in painter's order (the blocks from the back to the front)
  function drawBlocks() {
    const seatBy = new Map(lounge.seats.filter(s => !s.walking).map(s => [s.spot, s]))   // a bot on its way is drawn by the walkers' pass
    const spotBy = new Map(lounge.spots.map(s => [s.id, s]))
    const wood = { t: PAL.woodT, l: PAL.wood, r: PAL.woodD, hi: mulc(PAL.woodT, 1.15) }
    const cush = { t: PAL.sofaT, l: PAL.sofa, r: PAL.sofaD }
    // one place: its seat, the bot's ring and the bot
    const place = id => {
      const sp = spotBy.get(id)
      const s = seatBy.get(id)
      const a = s ? s.agent : null
      const pose = a ? poseOf(a, s && s.pose !== undefined ? s : sp) : null
      const upright = art && sp.seat === 'stand' && pose   // it stands: no stool under it
      if (a) halo(px, sp.x, sp.y, a.state, frame, art)
      const rimmed = sp.kind === 'arm' || sp.kind === 'console'   // an armchair has a back behind the bot
      if (rimmed) box(px, sp.x - 0.35, sp.y - 0.3, 0, 0.7, 0.6, 7, cush)
      else if (sp.kind === 'bean') box(px, sp.x - 0.38, sp.y - 0.3, 0, 0.76, 0.6, 5, shadeFor(hslc(hash(sp.id) % 360, 42, 52)))
      else if (!upright && !(art && sp.kind === 'foosball')) { box(px, sp.x - 0.04, sp.y - 0.04, 0, 0.08, 0.08, sp.z - 2, shadeFor(PAL.chairBase)); box(px, sp.x - 0.2, sp.y - 0.2, sp.z - 2, 0.4, 0.4, 2, { t: PAL.cushion, l: mulc(PAL.cushion, 0.84), r: mulc(PAL.cushion, 0.7) }) }
      const hung = rimmed && art && a?.state === 'new'
      if (a) {
        if (a.name === selected) ring(sp.x, sp.y, a.state)
        if (!hung) spriteAt(a, sp.x, sp.y, sp.z, sp.facing, undefined, washHall(a), pose, 0, sp.kind)   // the kind of seat: the legs, a book on a bean bag
      }
      if (rimmed) box(px, sp.x - 0.35, sp.y + 0.25, 0, 0.7, 0.18, 15, cush)
      if (hung) spriteAt(a, sp.x, sp.y + 0.3, 9, 'back', undefined, washHall(a))
    }
    const prop = (b, name) => {
      const X0 = b.x
      const Y0 = b.y
      switch (name) {
        case 'tv':
          tvCorner(px, X0, Y0, frame, night)
          break
        case 'table':
          laidTable(px, X0, Y0)
          break
        case 'shelf':
          box(px, X0 + 0.5, Y0 + 0.25, 0, 2.4, 0.4, 28, { t: PAL.woodT, l: PAL.wood, r: PAL.woodD })
          for (let k = 0; k < 3; k++) {
            for (let j = 0; j < 11; j++) {
              const [bx, by] = P(X0 + 0.58 + j * 0.2, Y0 + 0.65, 4 + k * 8)
              const c = hslc(hash('lb' + k + j) % 360, 45, 52)
              for (let t = 0; t < 6; t++) { px.put(Math.round(bx), Math.round(by) - t, c); px.put(Math.round(bx) + 1, Math.round(by) - t + 1, mulc(c, 0.8)) }
            }
          }
          break
        case 'low':
          boardGame(px, X0, Y0)
          break
        case 'fb':
          foosTable(px, X0, Y0, frame)
          break
        case 'bar':
          teaBar(px, X0, Y0, frame, steam)
          break
        default: break
      }
    }
    const ORDER = { console: ['tv', 0, 1, 2], table: [0, 1, 'table', 2, 3], bean: ['shelf', 0, 1, 2], arm: ['low', 0, 1, 2], foosball: [0, 'fb', 1], coffee: ['bar', 0, 1] }
    // each piece is drawn after the walkers behind it: its own footprint, not the corner of its block (a walker goes through the block's aisles)
    for (const b of [...lounge.blocks].sort((p, q) => p.y - q.y || p.x - q.x)) {
      for (const step of ORDER[b.kind] || []) {
        if (typeof step === 'number') {
          const sp = spotBy.get(b.spots[step])
          flush([sp.x - 0.35, sp.y - 0.3, sp.x + 0.35, sp.y + (sp.kind === 'arm' || sp.kind === 'console' ? 0.45 : 0.3)])
          place(sp.id)
        } else {
          const f = BLOCKS[b.kind].foot[0]
          flush([b.x + f.x, b.y + f.y, b.x + f.x + f.w, b.y + f.y + f.d])
          prop(b, step)
        }
      }
    }
  }
  // lounge: sofa (faces +y), coffee table, armchairs (face -y)
  flush([L0 + 0.35, 1.4, L0 + 3.45, 2.45])
  box(px, L0 + 0.5, 1.4, 0, 2.8, 0.3, 21, { t: PAL.sofaT, l: PAL.sofa, r: PAL.sofaD })
  box(px, L0 + 0.5, 1.75, 0, 2.8, 0.7, 7, { t: PAL.sofaT, l: PAL.sofa, r: PAL.sofaD })
  box(px, L0 + 0.35, 1.45, 0, 0.18, 1.0, 11, { t: PAL.sofaT, l: PAL.sofa, r: PAL.sofaD })
  box(px, L0 + 3.27, 1.45, 0, 0.18, 1.0, 11, { t: PAL.sofaT, l: PAL.sofa, r: PAL.sofaD })
  // the project filter washes the bots of the common room that are not of that project (their furniture is the room's: it stays)
  const washHall = a => Boolean(dim?.hall) && (dim.project == null || a.home !== dim.project)
  const sofaSeats = lounge.seats.filter(s => s.kind === 'sofa' && !s.walking)
  for (const s of lounge.blocks ? sofaSeats : lounge.seats) halo(px, s.x, s.y + (s.kind === 'sofa' ? 0.35 : 0), s.agent.state, frame, art)
  for (const s of sofaSeats) {
    if (!lounge.blocks && s.agent.name === selected) ring(s.x, s.y, s.agent.state)
    spriteAt(s.agent, s.x, s.y, 6, 'front', 'sofa', washHall(s.agent), poseOf(s.agent, s))
  }
  box(px, L0 + 0.5, 2.38, 0, 2.8, 0.07, 5, { t: PAL.sofaT, l: PAL.sofaD, r: PAL.sofaD })
  // the selection square of a bot on the sofa: on the floor in front of its place (the bots and the sofa hide it where it sits)
  if (lounge.blocks) for (const s of sofaSeats) if (s.agent.name === selected) ring(s.x, s.y + 0.6, s.agent.state)
  if (!lounge.seats.length) box(px, L0 + 1.3, 1.6, 7, 0.4, 0.25, 6, shadeFor(PAL.cushion))
  flush([L0 + 1.1, 3.0, L0 + 2.7, 3.8])
  box(px, L0 + 1.1, 3.0, 0, 1.6, 0.8, 6, { t: PAL.woodT, l: PAL.wood, r: PAL.woodD, hi: mulc(PAL.woodT, 1.15) })
  box(px, L0 + 1.4, 3.2, 6, 0.3, 0.22, 2, shadeFor(hx('#d9644c')))
  // your desk stands at the door side, behind the first row of blocks (its y is smaller): drawn before it, so that a walker who passes in front of it
  // (and behind the blocks) is drawn between
  const yours = () => {
    flush([layout.you.x - 0.6, layout.you.y - 0.35, layout.you.x + 0.6, layout.you.y + 1.1])
    yourDesk(px, layout, pendingDecisions(model))
  }
  // the door side (extinguisher, season's piece, mascot: back to front) stands behind your desk (smaller x) and the first row of blocks (smaller y):
  // drawn before both, or a walker in front of the tree or the mascot, already drawn with the desk or the blocks, would be painted over
  const doorSide = () => {
    // against the back wall under the pigeon-holes, by the door (not alone at the open right edge, far from any wall)
    if (has('fire')) extinguisher(px, L0 + 4.5, 0.22)
    if (!sober) {
      if (decor.season === 'halloween') { flush([L0 + 3.5, 0.9, L0 + 4.3, 1.7]); pumpkin(px, L0 + 3.9, 1.3) }
      if (decor.season === 'xmas') { flush([L0 + 3.35, 0.75, L0 + 4.35, 1.75]); xmasTree(px, L0 + 3.85, 1.25, frame) }
      const mood = decor.mascotMood === 'hidden' ? 'hide' : decor.mascotMood
      if (mood) { flush([L0 + 2.65, 3.2, L0 + 3.45, 4.0]); mascot(px, L0 + 3.05, lounge.blocks ? 3.6 : 4.15, mood, frame) }
    }
  }
  if (lounge.blocks) { doorSide(); yours(); drawBlocks() }
  else for (const s of lounge.seats.filter(s => s.kind === 'arm')) {
    box(px, s.x - 0.35, s.y - 0.3, 0, 0.7, 0.6, 7, { t: PAL.sofaT, l: PAL.sofa, r: PAL.sofaD })
    if (s.agent.name === selected) ring(s.x, s.y, s.agent.state)
    const hung = art && s.agent.state === 'new'
    if (!hung) spriteAt(s.agent, s.x, s.y, 7, 'back', undefined, washHall(s.agent))
    box(px, s.x - 0.35, s.y + 0.25, 0, 0.7, 0.18, 15, { t: PAL.sofaT, l: PAL.sofa, r: PAL.sofaD })
    if (hung) spriteAt(s.agent, s.x, s.y + 0.3, 9, 'back', undefined, washHall(s.agent))
  }
  // front corners: the plant grows with the current streak of runs without a crash (sober: a plain plant)
  flush([0.25, Y - 0.9, 0.85, Y - 0.3])
  if (sober) plant(px, 0.55, Y - 0.6, true)
  else {
    const st = decor.streak || 0
    const stage = Math.min(4, Math.floor(st / 5))
    const wilt = st === 0 && decor.lastFailMs != null
    plant(px, 0.55, Y - 0.6, true, { n: 3 + stage * 2, H: 10 + stage * 5, wilt, flowers: stage >= 4 })
  }
  if (!lounge.blocks) { yours(); doorSide() }
  // the front of the common room is furnished when it is empty: each piece after the walkers behind it, then whoever is left walks in front of everything
  if (art) {
    for (const f of floorProps(layout)) {
      flush(f.kind === 'table' ? [f.x - 1.0, f.y - 0.95, f.x + 1.0, f.y + 0.95] : [f.x - 0.3, f.y - 0.3, f.x + 0.3, f.y + 0.3])
      if (f.kind === 'table') meetingTable(px, f.x, f.y)
      else plant(px, f.x, f.y, true, { n: 8, H: 22 })
    }
  }
  flush()
  if (gatewayDown(ops)) powerCut(px, frame, Y)
  return { W: layout.W, H: layout.H, d: px.d }
}
