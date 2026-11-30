/* Room layout: one pod per board, sized by its members, rows chosen for a pleasant aspect. Every bot keeps its desk on the island of its
   board; a bot that is not at work is in the common room (src/scene/lounge.js), a bot without a board always is. The islands never
   depend on who is at work. Works from 0 to 30 agents and 0 to 8 boards (and beyond). */
import { CAP, SEAT_Z, SLAB, SW, TD, TW2, TH2, TY, WH, projectAt } from './constants.js'
import { BLOCK_W, footprints, hallFront, loungeShape, presenceOf, slotsOf } from './lounge.js'
import { seatOrder } from './seating.js'
import { hueOfSlug, projectRanks } from './projects.js'

const localeName = (p, q) => p.name.localeCompare(q.name, 'en')
const SIZE_WEIGHT = 1.5

export function layoutScene(model) {
  const agents = model.agents || []
  const classic = Boolean(model.classic)   // the first art direction: every bot with a board sits at its desk, the common room is the old column
  const boards = model.boards || []
  const known = new Set(boards.map(b => b.slug))
  // 1. one pod per board, sized by its members
  const pods = []
  const ranks = projectRanks(boards)   // an island's hue is its board's creation rank (8 fixed hues), the same as every project chip of the interface
  for (const b of boards) {
    const members = seatOrder(agents.filter(a => a.home === b.slug).sort(localeName), model.seating)   // seating: by name unless the user chose hand-offs or a model order; every owner of a desk, at work or not
    const n = Math.max(2, members.length)
    const cols = Math.ceil(n / 2)
    const w = Math.max(2.6, cols * SW)
    pods.push({ b, w, n, cols, members, hue: hueOfSlug(b.slug, ranks) })
  }
  // 2. rows of pods: keep the room close to a pleasant aspect whatever the number of boards (1 row for a small setup).
  // The common room is sized for the whole team: a strip on the right, then rows of corners under the islands' floor. How many corners a row of
  // that hall holds (`c`) and how many rows of islands are chosen together.
  const GAP = 1.7
  const PITCH = TD + 3.6
  const LOUNGE_W = 4.4 + 2.4 + 0.4
  const pack = r => {
    const target = pods.reduce((s, p) => s + p.w + GAP, 0) / r
    const rows = [[]]
    let acc = 0
    for (const p of pods) {
      if (acc > 0 && acc + p.w / 2 > target && rows.length < r) { rows.push([]); acc = 0 }
      rows[rows.length - 1].push(p)
      acc += p.w + GAP
    }
    return rows
  }
  let rows = pack(1)
  let shape = null
  let bestScore = Infinity
  for (let r = 1; r <= Math.max(1, Math.min(4, pods.length)); r++) {
    const rs = pack(r)
    const podsW = Math.max(...rs.map(row => row.reduce((s, p) => s + p.w + GAP, GAP)))
    const podsD = TY + (rs.length - 1) * PITCH + TD + 1.9
    // a row of the hall reaches left under the islands' floor, never past the left wall
    const maxCols = classic ? 2 : Math.max(2, Math.floor((podsW - 0.4 + 2 * BLOCK_W - 0.6) / BLOCK_W))
    let hall = null   // the hall that makes the shallowest room (the fewest corners a row that does it)
    for (let c = 2; c <= maxCols; c++) {
      const sh = classic ? null : loungeShape(agents.length, c, hallFront(podsD))
      if (!hall || (!classic && sh.d < hall.d)) hall = sh
      if (classic) break
    }
    // the aspect is the islands' own (what the rooms always were); on top, what the common room adds to the room counts, since the art grows
    // with wide + deep (an isometric room): a room bigger than it must be costs its scale
    const score = Math.abs(Math.log((podsW + LOUNGE_W) / podsD / 2.6)) + (r - 1) * 0.12   // slight preference for fewer rows
      + (classic ? 0 : SIZE_WEIGHT * Math.log((podsW + 2 * BLOCK_W + 0.4 + Math.max(podsD, hall.d + 1.2)) / (podsW + LOUNGE_W + podsD)))
    if (score < bestScore) { bestScore = score; rows = rs; shape = hall }
  }
  rows.forEach((row, ri) => {
    let x = GAP
    const y0 = TY + ri * PITCH
    for (const p of row) {
      p.x0 = x; p.y0 = p.yc = y0; p.row = ri; p.seats = []
      for (let i = 0; i < p.n; i++) {
        const sr = i < p.cols ? 0 : 1
        const col = sr ? i - p.cols : i
        const sx = x + (p.w - p.cols * SW) / 2 + col * SW + SW / 2
        const owner = p.members[i] || null
        const away = Boolean(owner) && !classic && presenceOf(owner, known) === 'lounge'   // its desk stays, empty: screen off, chair pushed back, nobody on the floor ring
        p.seats.push({ row: sr, x: sx, y: sr ? y0 + TD + 0.5 : y0 - 0.5, agent: away ? null : owner, owner, away })
      }
      x += p.w + GAP
    }
  })
  const ordered = rows.flat()
  const podsEnd = Math.max(GAP, ...rows.map(row => row.reduce((s, p) => s + p.w + GAP, GAP)))
  // whiteboards: one per board on the back wall, spread evenly when there are several rows
  const wallFrom = 1.3
  const wallTo = podsEnd - 0.6
  const slot = (wallTo - wallFrom) / Math.max(1, ordered.length)
  // back-wall furniture (bookshelf, plants, trophy cabinet) goes in the gaps BETWEEN whiteboards, never in front of one
  const furniture = []
  ordered.forEach((p, i) => {
    if (rows.length === 1) { p.wx0 = p.x0; p.ww = p.w; furniture.push(p.x0 + p.w + 0.85); return }
    const roomy = slot >= 3.1
    p.wx0 = wallFrom + i * slot
    p.ww = Math.min(slot - (roomy ? 1.6 : 0.25), 4.5)
    if (roomy && i < ordered.length - 1) furniture.push(p.wx0 + p.ww + (slot - p.ww) / 2)
  })
  // 3. common room
  const L0 = podsEnd - 0.4
  const lounge = classic ? classicLounge(agents, known, L0) : loungeOf(agents, known, shape, L0)
  const podsY = TY + (rows.length - 1) * PITCH + TD + 1.9
  const X = L0 + 4.4 + 2.4
  const Y = classic
    ? Math.max(podsY, lounge.armRows ? 4.1 + (lounge.armRows - 1) * 1.25 + 1.4 : 0, TY + TD + 1.9)
    : Math.max(podsY, lounge.d + 1.2)
  delete lounge.armRows
  lounge.you = { x: L0 + 4.4 + 1.35, y: 2.6 }
  const ox = Math.ceil((Y + CAP) * TW2) + 10
  const oy = WH + 46
  const W = Math.ceil(ox + (X + CAP) * TW2) + 10
  const H = Math.ceil(oy + (X + Y) * TH2 + SLAB) + 6
  return { W, H, pods: ordered, lounge, rows: rows.length, furniture, cabinetY: Math.max(4, Y - 2.2), X, Y, you: lounge.you, origin: { ox, oy } }
}

/** The first art direction's common room, pixel for pixel: a sofa for 3, then armchairs in rows of 3 (the bots whose board is not in the list). */
function classicLounge(agents, known, L0) {
  const hall = agents.filter(a => !a.home || !known.has(a.home))
  const lounge = { x0: L0, w: 4.4, seats: [] }
  hall.forEach((a, i) => {
    if (i < 3) lounge.seats.push({ kind: 'sofa', x: L0 + 1.1 + i * 0.8, y: 1.95, z: 6, facing: 'front', agent: a, hall: true })
    else { const k = i - 3; lounge.seats.push({ kind: 'arm', x: L0 + 0.9 + (k % 3) * 1.1, y: 4.1 + Math.floor(k / 3) * 1.25, z: 7, facing: 'back', agent: a, hall: true }) }
  })
  lounge.armRows = Math.ceil(Math.max(0, hall.length - 3) / 3)
  lounge.d = 0
  // the common room ends under its coffee table (y 3.8), its mascot (4.15) and its label (5.2), or under the last row of armchairs
  lounge.front = Math.max(5.9, ...lounge.seats.filter(s => s.kind === 'arm').map(s => s.y + 1.5))
  return lounge
}

/** The common room of the team: blocks and places for everybody (src/scene/lounge.js), and every bot that is away from its desk on its own place. */
function loungeOf(agents, known, shape, L0) {
  const spots = shape.spots.map(s => ({ ...s, x: L0 + s.x }))
  const blocks = shape.blocks.map(b => ({ ...b, x: L0 + b.x }))
  const slots = slotsOf(agents.map(a => a.name))
  const seats = []
  for (const a of agents) {
    if (presenceOf(a, known) !== 'lounge') continue
    const index = slots.get(a.name)
    const sp = spots[index]
    seats.push({ index, spot: sp.id, agent: a, kind: sp.kind, x: sp.x, y: sp.y, z: sp.z, facing: sp.facing, seat: sp.seat, hall: !a.home || !known.has(a.home) })
  }
  seats.sort((p, q) => p.index - q.index)
  for (const s of seats) delete s.index
  const used = shape.blocks.length > 1
  // where the label « common room » hangs: the middle of the front edge of the corners (the hall's, else the strip's)
  const lx = L0 + (used && shape.left < 0 ? (shape.left + shape.w) / 2 : shape.w / 2)
  return { x0: L0, w: shape.w, left: L0 + shape.left, d: shape.d, cols: shape.cols, front: Math.max(5.9, shape.d + 0.9), label: { x: lx, y: shape.d - 0.1, span: Math.max(1.6, (shape.w - shape.left) / 2 - 1.2) }, blocks, spots, seats }
}

/** Tile coordinates -> art pixels of this layout (to place the HUD over the canvas). */
export function project(layout, x, y, z = 0) {
  return projectAt(layout.origin.ox, layout.origin.oy, x, y, z)
}

/** Every placed agent: where its label hangs (art pixels), on which side, in which pod (null = common room). A bot away from its desk is where it sits now. */
export function anchors(layout) {
  const out = []
  for (const p of layout.pods) {
    for (const s of p.seats) {
      if (!s.agent) continue
      const [sx, sy] = project(layout, s.x, s.y, SEAT_Z)
      out.push({ name: s.agent.name, sx, sy, below: s.row === 1, pod: p.b.slug })
    }
  }
  for (const s of layout.lounge.seats) {
    const [sx, sy] = project(layout, s.x, s.y, 7)
    out.push({ name: s.agent.name, sx, sy, below: s.facing === 'back', pod: null })
  }
  return out
}

/** The furniture of the common room's blocks as boxes in tiles (shadows, label placer): [{ kind, x, y, w, d, h }]. None for the first art direction's room. */
export const loungeFurniture = layout => footprints(layout.lounge.blocks || [])

/**
 * Two label spots per board island: (sx, sy) the middle of its rug's front edge (floor), (wx, wy) the middle of the top edge of its whiteboard on
 * the back wall, with the half-width of each along its edge (art pixels, along the x axis: a tile is 16 across).
 */
export function boardAnchors(layout) {
  return layout.pods.map(p => {
    const [sx, sy] = project(layout, p.x0 + p.w / 2, p.y0 + TD + 1.2, 0)
    const [wx, wy] = project(layout, p.wx0 + p.ww / 2, 0, 67)
    return { slug: p.b.slug, sx, sy, span: (p.w / 2) * TW2, wx, wy, wspan: (p.ww / 2) * TW2 }
  })
}
