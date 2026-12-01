/* The common room: who is in it, how big it is, where each bot sits. Pure: no DOM, no clock, no random. Same team -> same room.

   PRESENCE. A bot is at its desk (it works, a session is open, a decision waits for it, a run went silent) or in the common room
   (it rests, never ran, waits for a colleague's work, nothing is known about it). A bot with no board is always in the common room.
   The desk of an absent bot stays where it is (src/scene/layout.js): presence never moves an island.

   THE ROOM. It is sized for the whole team, not for who is absent right now: the room must not grow or shrink each time a bot
   starts or ends a card. It is made of BLOCKS (a corner of the room each, 3.4 x 3.0 tiles) laid out on a grid: the sofa block first
   (against the kitchenette), then, as many as the team needs, the others in a fixed cycle. A block has SPOTS where a bot sits.

   layout.lounge = { x0, w, d, front, cols, blocks, spots, seats, you }
     blocks  [{ id, kind, x, y, spots: [spotId] }]   corner of the room, `x, y` in tiles (its top-left corner)
     spots   [{ id, kind, x, y, z, facing, seat, block }]   every place of the room, empty or not, in a stable order
               id      'sofa.0', 'console-1.2' : the block's id, a dot, the place in the block. A block that is added later never renames the others.
               kind    what the place is: sofa | arm | console (a screen in front) | table (a meal, a coffee: 4 places) |
                       foosball (2) | bean (bean bags, reading) | coffee (2, at the bar). The list is open: a drawing must ignore a kind it does not know.
               x, y    tiles, the middle of the bot (where the sprite is anchored); z: height of its seat in art pixels
               facing  'front' (towards the viewer) | 'back' (the bot turns its back to the viewer)
               seat    'sit' | 'stand': what the bot does there. This module draws a stand place with a bar stool.
     seats   [{ spot: spotId, agent, kind, x, y, z, facing, seat, hall }]   who sits where: only the bots in the common room
               hall    true when the bot has no board of the room (it is listed under « common room », not under a project)
   A bot has ONE place for as long as the team is the same (`slotsOf`): it keeps it when it leaves for its desk and comes back, and
   the arrival of another bot in the room moves nobody. */
import { hash } from './util.js'

/** The states that put a bot at its desk (when it has a board). Everything else rests in the common room. */
export const DESK_STATES = Object.freeze(new Set(['working', 'active', 'waiting', 'stale']))

/**
 * 'desk' | 'lounge'. `boards`: the slugs of the boards of the room (a Set); a bot whose board is not in it has no desk.
 * working, active, waiting, stale -> desk; idle, new, queued, unknown (and any state not known yet) -> lounge.
 */
export function presenceOf(agent, boards = null) {
  if (!agent || !agent.home) return 'lounge'
  if (boards && !boards.has(agent.home)) return 'lounge'
  return DESK_STATES.has(agent.state) ? 'desk' : 'lounge'
}

export const BLOCK_W = 3.4
export const BLOCK_D = 3.0
/** The row of blocks under the sofa corner starts here (tiles from the back wall). */
export const BAND_Y = 4.2
/** The bottom of the sofa corner (its coffee table). */
const SOFA_BOTTOM = 3.8

const sit = (kind, dx, dy, facing, z = 7) => ({ kind, dx, dy, facing, seat: 'sit', z })
const stand = (kind, dx, dy, facing) => ({ kind, dx, dy, facing, seat: 'stand', z: 9 })

/** The kinds of block, with their places (offsets from the block's corner) and the boxes of their furniture (for shadows and the label placer). */
export const BLOCKS = Object.freeze({
  sofa: { spots: [0, 1, 2].map(i => sit('sofa', 1.1 + i * 0.8, 1.95, 'front', 6)), foot: [{ x: 0.5, y: 1.4, w: 2.8, d: 1.05, h: 22 }, { x: 1.1, y: 3.0, w: 1.6, d: 0.8, h: 9 }] },
  console: { spots: [0.7, 1.7, 2.7].map(dx => sit('console', dx, 1.75, 'back')), foot: [{ x: 0.75, y: 0.2, w: 1.9, d: 0.45, h: 22 }, ...[0.7, 1.7, 2.7].map(dx => ({ x: dx - 0.35, y: 1.45, w: 0.7, d: 0.75, h: 16 }))] },
  table: { spots: [sit('table', 1.25, 0.55, 'front'), sit('table', 2.15, 0.55, 'front'), sit('table', 1.25, 2.45, 'back'), sit('table', 2.15, 2.45, 'back')], foot: [{ x: 0.95, y: 1.1, w: 1.5, d: 0.8, h: 14 }] },
  bean: { spots: [0.8, 1.7, 2.6].map(dx => sit('bean', dx, 1.55, 'front', 5)), foot: [{ x: 0.5, y: 0.25, w: 2.4, d: 0.4, h: 28 }] },
  arm: { spots: [0.7, 1.7, 2.7].map(dx => sit('arm', dx, 1.8, 'back')), foot: [{ x: 1.1, y: 0.45, w: 1.2, d: 0.55, h: 7 }, ...[0.7, 1.7, 2.7].map(dx => ({ x: dx - 0.35, y: 1.5, w: 0.7, d: 0.75, h: 16 }))] },
  foosball: { spots: [stand('foosball', 1.7, 0.5, 'front'), stand('foosball', 1.7, 2.5, 'back')], foot: [{ x: 0.85, y: 1.1, w: 1.7, d: 0.8, h: 13 }] },
  coffee: { spots: [1.3, 2.3].map(dx => stand('coffee', dx, 1.7, 'back')), foot: [{ x: 0.6, y: 0.3, w: 2.4, d: 0.55, h: 22 }] }
})

/** The blocks after the sofa corner, in the order they are added to the room (then the cycle starts again). 17 places a cycle. */
export const CYCLE = Object.freeze(['console', 'table', 'bean', 'arm', 'foosball', 'coffee'])

/** The kinds of the blocks a team of `n` needs, the sofa corner first: enough places for all of them and one more (a bot can always go for a visit). */
export function loungeKinds(n) {
  const kinds = ['sofa']
  let cap = BLOCKS.sofa.spots.length
  for (let i = 0; cap < n + 1; i++) { const k = CYCLE[i % CYCLE.length]; kinds.push(k); cap += BLOCKS[k].spots.length }
  return kinds
}

/**
 * The first row of the hall (y, tiles): the first grid row under the islands (their desks, rugs and labels end at `podsD`). Above it the common
 * room is a strip of two columns on the right (the sofa corner and the door side); from it down the rows reach left, under the islands' floor.
 */
export const hallFront = podsD => BAND_Y + BLOCK_D * Math.max(1, Math.ceil((podsD + 1.0 - BAND_Y) / BLOCK_D))

/** The k-th corner of the grid (after the sofa corner): the strip's rows first (two corners a row), then the hall's rows from the right edge to the left. Offsets from the lounge origin. */
function cellAt(k, cols, front) {
  const strip = 2 * Math.max(0, Math.round((front - BAND_Y) / BLOCK_D))
  if (k < strip) return { x: (k % 2) * BLOCK_W, y: BAND_Y + Math.floor(k / 2) * BLOCK_D }
  const q = k - strip
  return { x: 2 * BLOCK_W - ((q % cols) + 1) * BLOCK_W, y: front + Math.floor(q / cols) * BLOCK_D }
}

/**
 * The room of a team of `n`: { w, left, d, blocks, spots, cols } (offsets from the lounge origin, `x0`, tiles). `cols` = corners a row of the hall
 * (2 at least), `front` = where the hall starts (hallFront). Blocks and spots are listed in a stable order; a larger team only appends.
 * The strip is 2 corners wide (`w`); the hall reaches `left` (<= 0) to the left of the origin.
 */
export function loungeShape(n, cols, front) {
  const c = Math.max(2, cols)
  const blocks = []
  const spots = []
  const seen = {}
  let d = SOFA_BOTTOM
  let left = 0
  loungeKinds(n).forEach((kind, i) => {
    const o = i === 0 ? { x: 0, y: 0 } : cellAt(i - 1, c, front)
    seen[kind] = (seen[kind] || 0) + 1
    const id = kind === 'sofa' ? 'sofa' : `${kind}-${seen[kind]}`
    const def = BLOCKS[kind]
    const ids = def.spots.map((s, j) => {
      const sp = { id: `${id}.${j}`, kind: s.kind, x: o.x + s.dx, y: o.y + s.dy, z: s.z, facing: s.facing, seat: s.seat, block: id }
      spots.push(sp)
      return sp.id
    })
    if (i > 0) { d = Math.max(d, o.y + BLOCK_D); left = Math.min(left, o.x) }
    blocks.push({ id, kind, x: o.x, y: o.y, spots: ids })
  })
  return { w: 2 * BLOCK_W, left, d, blocks, spots, cols: c }
}

/** The furniture boxes of a room's blocks, in tiles from the lounge origin: [{ kind, x, y, w, d, h }]. */
export function footprints(blocks) {
  return blocks.flatMap(b => BLOCKS[b.kind].foot.map(f => ({ kind: b.kind, x: b.x + f.x, y: b.y + f.y, w: f.w, d: f.d, h: f.h })))
}

/**
 * The permanent place of each bot of a team: name -> index in the spot list. The order is by a hash of the name (then the name), so that
 * who sits next to whom looks mixed, never alphabetical; it depends on the team only, never on who is in the room.
 */
export function slotsOf(names) {
  const list = [...new Set(names)].map(n => ({ n, h: hash(String(n)) }))
  list.sort((p, q) => p.h - q.h || (p.n < q.n ? -1 : p.n > q.n ? 1 : 0))
  return new Map(list.map((e, i) => [e.n, i]))
}
