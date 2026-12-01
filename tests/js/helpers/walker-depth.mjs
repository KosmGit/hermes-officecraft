// A bench of the walkers' depth: a bot that walks in front of a piece of furniture is drawn over it, a bot that walks behind it is hidden by it.
// The room is drawn without any walker and cut into pieces (drawScene's `trace` hook is called before each piece with the box the piece stands in); what a
// piece paints is read off the frame before and after it. A piece whose box is wholly in front of the walker (isometric depth, `relation`) must hide the
// walker's pixels where it paints; any other piece must not. Then the frame with the walker is compared with that: a pixel hidden by a piece that is not
// in front is a defect, a pixel shown where a piece in front paints is a defect.
import { SEAT_Z } from '../../../src/scene/constants.js'
import { agentSprite, GREY_STATES } from '../../../src/scene/agent.js'
import { Px, Spr } from '../../../src/scene/raster.js'
import { obstacles } from '../../../src/scene/wander.js'
import { buildBase, drawScene, layoutScene, roomStep, toSceneModel, DECOR_OFF } from '../../../src/scene/index.js'

export const NOW0 = 1_800_000_000_000
export const BOARDS = ['alpha', 'beta', 'gamma', 'delta', 'omega', 'sigma', 'theta', 'zeta']
const MIX = ['working', 'idle', 'idle', 'queued', 'idle', 'working', 'idle', 'idle', 'new', 'idle']

/** A model of `p` projects and `n` bots (the mix of states keeps most of them in the common room). */
export function sceneOf(p, n, { night = false, season = null, states = null, prefix = 'bot' } = {}) {
  const slugs = BOARDS.slice(0, p)
  const boards = slugs.map(slug => ({ slug, counts: { todo: 1, done: 2 }, total: 3, blocked: [] }))
  const agents = Array.from({ length: n }, (_, i) => ({ name: `${prefix}${String(i).padStart(2, '0')}`, state: states ? states(i) : MIX[i % MIX.length], home: i % 5 !== 4 ? slugs[i % p] : null, description: '', lastActivityMs: 1, officeMeta: {} }))
  const decor = season ? { ...DECOR_OFF, season } : DECOR_OFF
  const model = toSceneModel({ agents, boards, ops: null }, { nowMs: NOW0, night, decor })
  model.markers = false
  const layout = layoutScene(model)
  return { model, layout, base: buildBase(layout, model) }
}

/** The walker against a box [x0, y0, x1, y1] (tiles): 'front' (the box is in front of it and hides it), 'behind' (the walker is in front), 'in' (its foot is in the box). */
export function relation(w, b) {
  const nearer = w.x <= b[0] || w.y <= b[1]   // the box is nearer to us than the foot, on one axis at least
  const farther = w.x >= b[2] || w.y >= b[3]   // and the foot is nearer than the box on the other (the two do not overlap on the screen): the walker is in front
  return farther ? 'behind' : nearer ? 'front' : 'in'
}

/** The pixels of a walker's sprite: Map y*W+x -> [r, g, b], as drawScene puts them (same anchor, same light). */
export function spritePixels(layout, base, model, a, w) {
  const px = new Px(layout.W, layout.H, layout.origin.ox, layout.origin.oy)
  px.L = base.L
  const [ax, ay] = px.P(w.x, w.y, SEAT_Z)
  const spr = agentSprite(a, w.facing, 0, 'walk', { art: true, marker: false, pose: 'walk', step: w.step })
  spr.blit(px, Math.round(ax), Math.round(ay), GREY_STATES.has(a.state) && a.state !== 'new')
  const out = new Map()
  const [x0, x1] = [Math.max(0, Math.round(ax) - 40), Math.min(layout.W, Math.round(ax) + 40)]
  const [y0, y1] = [Math.max(0, Math.round(ay) - 70), Math.min(layout.H, Math.round(ay) + 20)]
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * layout.W + x; if (px.d[i * 4 + 3]) out.set(i, [px.d[i * 4], px.d[i * 4 + 1], px.d[i * 4 + 2]]) }
  return out
}

/**
 * The room as it stands (`eff`) drawn with the walkers `list`, whatever the planner said. `trace`: drawScene's hook. `mark`: the walker to paint in a colour
 * nothing else has (a pixel of it that survives is the walker's, not another sprite's with the same outline).
 */
export const MARK = Object.assign([255, 0, 254], { e: true })
export function renderWith(eff, base, model, list, frame = 0, trace = null, mark = null, draw = drawScene) {
  const keep = eff.walkers
  eff.walkers = list
  const blit = Spr.prototype.blit
  if (mark) {
    const [mx, my] = new Px(eff.W, eff.H, eff.origin.ox, eff.origin.oy).P(mark.x, mark.y, SEAT_Z).map(Math.round)
    Spr.prototype.blit = function (px, ax, ay, grey, glow) {
      if (ax !== mx || ay !== my) return blit.call(this, px, ax, ay, grey, glow)
      const solid = new Spr()
      for (const k of this.m.keys()) solid.m.set(k, MARK)
      return blit.call(solid, px, ax, ay, false)
    }
  }
  try { return draw(eff, base, model, frame, trace ? { trace } : null) } finally { Spr.prototype.blit = blit; eff.walkers = keep }
}

/**
 * The room without walkers, cut into pieces: { boxes: [box | null], paint: [Uint8Array], size } where `paint[k][i]` says that piece k wrote pixel i
 * (every write goes through Px.put / mix / dim: they are watched while the room is drawn). Piece k stands in `boxes[k]`, the flush before it.
 */
export function piecesOf(eff, base, model) {
  const size = eff.W * eff.H
  const boxes = []
  const paint = [new Uint8Array(size)]   // what is drawn before the first flush belongs to the back of the room
  const { put, mix, dim } = Px.prototype
  const mark = (px, x, y) => { if (x >= 0 && y >= 0 && x < px.w && y < px.h) paint[paint.length - 1][y * px.w + x] = 1 }
  Px.prototype.put = function (x, y, c, e) { mark(this, x, y); return put.call(this, x, y, c, e) }
  Px.prototype.mix = function (x, y, c, a) { mark(this, x, y); return mix.call(this, x, y, c, a) }
  Px.prototype.dim = function (x, y, k) { mark(this, x, y); return dim.call(this, x, y, k) }
  try { renderWith(eff, base, model, [], 0, box => { boxes.push(box); paint.push(new Uint8Array(size)) }) } finally { Px.prototype.put = put; Px.prototype.mix = mix; Px.prototype.dim = dim }
  return { boxes, paint, size }
}

const marked = (d, i) => d[i * 4] === 255 && d[i * 4 + 1] === 0 && d[i * 4 + 2] === 254

/**
 * Audit one walker `w` (a bot of `model.agents`, at tile (x, y)). `frame`: the room drawn with it (and with `others`), `pieces`: piecesOf(), `others`: the other
 * walkers in the frame.
 * -> { shown, covered, behind, ghost, inside, atSeat, at }
 *   covered  pixels of the walker's sprite the frame does not show      behind  of these, hidden by something that is not in front of the walker (a defect)
 *   shown    pixels of the sprite the frame shows                       ghost   of these, where a piece in front of the walker paints (a defect)
 *   inside   the walker's foot is in a box the planner keeps clear (a way through furniture)
 *   atSeat   the bot is on its seat, or has just left it: it is in the seat's own boxes, the drawing decides there (looked at by eye, not counted)
 */
export function audit(layout, base, model, w, frame, pieces, others = [], from = null) {
  const a = model.agents.find(x => x.name === w.name)
  const S = spritePixels(layout, base, model, a, w)
  const { boxes, paint } = pieces   // paint[0]: the back of the room, paint[k + 1]: the piece in boxes[k]
  const rel = boxes.map(box => (box ? relation(w, box) : 'behind'))
  const goal = layout.lounge.spots.find(sp => sp.id === w.to) || null
  const nearSeat = [from, goal].some(e => e && Math.hypot(w.x - e.x, w.y - e.y) < 1.0)
  // (the boxes the planner keeps clear are the furniture plus 0.1 tile or more: a foot that grazes one by less than 0.05 is not in the furniture)
  const wayIn = obstacles(layout, model.decor?.season || null).filter(b => w.x > b[0] + 0.05 && w.x < b[2] - 0.05 && w.y > b[1] + 0.05 && w.y < b[3] - 0.05).length
  const res = { shown: 0, covered: 0, behind: 0, ghost: 0, inside: nearSeat || w.to === 'desk' ? 0 : wayIn, atSeat: nearSeat && rel.includes('in'), at: [] }
  if (res.atSeat) return res
  const mates = others.map(o => ({ o, S: spritePixels(layout, base, model, model.agents.find(x => x.name === o.name), o) }))
  const W = layout.W
  for (const [i, c] of S) {
    // the pieces that paint this pixel, in order (the frame before a piece against the frame after it)
    let hides = null
    let lastPainter = null
    for (let k = 0; k < boxes.length; k++) if (paint[k + 1][i]) { lastPainter = k; if (rel[k] === 'front' && hides === null) hides = k }
    const shown = marked(frame.d, i)
    if (shown) {
      res.shown++
      if (hides !== null) { res.ghost++; res.at.push({ kind: 'ghost', x: i % W, y: Math.floor(i / W), by: boxes[hides] }) }
    } else {
      res.covered++
      // another walker in front of this one (or side by side with it) may hide it
      // (a mate's glow reaches two pixels past its sprite, and its ring lies on the floor round its feet)
      const near = (m, x, y) => {
        const [fx, fy] = [layout.origin.ox + (m.o.x - m.o.y) * 16, layout.origin.oy + (m.o.x + m.o.y) * 8]
        if (Math.abs(x - fx) <= 17 && Math.abs(y - fy) <= 9) return true
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (m.S.has((y + dy) * W + x + dx)) return true
        return false
      }
      const byMate = mates.find(m => (m.o.x + m.o.y > w.x + w.y || Math.abs(m.o.x + m.o.y - w.x - w.y) < 0.6) && near(m, i % W, Math.floor(i / W)))
      if (hides !== null || byMate) continue
      res.behind++
      res.at.push({ kind: 'covered', x: i % W, y: Math.floor(i / W), by: lastPainter === null ? null : boxes[lastPainter] })
    }
  }
  return res
}

/**
 * Walk the room of a scene for `seconds` from `from` (s) and audit every walker at every sample (`dt` ms apart while somebody walks), alone in the room
 * and, when `together`, with the walkers of that instant. -> { samples, walks, shown, covered, behind, ghost, inside, atSeat, defects: [...] }
 */
export function benchScene(s, { seconds = 600, dt = 83, alone = true, together = true, maxSamples = 1e9, from = 0, onDefect = null, draw = drawScene, then = null } = {}) {
  const ends = new Map()   // 'name|goal' -> where the walk was first seen (its seat, or near it)
  let { model, layout, base } = s
  const night = Boolean(model.night)
  let st = null
  const out = { samples: 0, walks: 0, shown: 0, covered: 0, behind: 0, ghost: 0, inside: 0, atSeat: 0, defects: [] }
  const rests = new Map()
  const seen = new Set()
  let t = NOW0 + from * 1000
  const end = NOW0 + (from + seconds) * 1000
  while (t < end && out.samples < maxSamples) {
    if (then && t >= NOW0 + then.at * 1000 && model !== then.scene.model) { ({ model, layout, base } = then.scene); rests.clear() }   // the facts change: bots leave the room for their desks and the other way
    const r = roomStep(st, { agents: model.agents, layout, nowMs: t, night, season: model.decor?.season || null })
    st = r.state
    const ws = r.res.walkers
    if (!ws.length) { t += 1000; continue }
    const eff = r.eff
    let pieces = rests.get(r.key)
    if (!pieces) { pieces = piecesOf(eff, base, model); if (rests.size > 2) rests.clear(); rests.set(r.key, pieces) }
    // where each walk began: a walk is the same while it is seen again within two seconds
    for (const w of ws) { const k = `${w.name}|${w.to}`; const e = ends.get(k); if (!e || t - e.t > 2000) ends.set(k, { x: w.x, y: w.y, t }); else e.t = t }
    const sets = []
    if (alone) for (const w of ws) sets.push([w, [w]])
    if (together && ws.length > 1) for (const w of ws) sets.push([w, ws])
    for (const [w, list] of sets) {
      const others = list.filter(o => o !== w)
      const frame = renderWith(eff, base, model, list, 0, null, w, draw)
      const a = audit(eff, base, model, w, frame, pieces, others, ends.get(`${w.name}|${w.to}`))
      out.samples++
      if (a.atSeat) out.atSeat++
      for (const k of ['shown', 'covered', 'behind', 'ghost', 'inside']) out[k] += a[k]
      const key = `${w.name}|${w.to}`
      if (!seen.has(key)) { seen.add(key); out.walks++ }
      if (a.behind || a.ghost || a.inside) {
        out.defects.push({ t: t - NOW0, name: w.name, to: w.to, x: +w.x.toFixed(2), y: +w.y.toFixed(2), facing: w.facing, behind: a.behind, ghost: a.ghost, inside: a.inside, with: list.length, at: a.at.slice(0, 3) })
        if (onDefect) onDefect({ t: t - NOW0, w, a, frame, layout: eff })
      }
    }
    t += dt
  }
  return out
}
