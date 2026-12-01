// The common room (src/scene/lounge.js, layout.js, draw.js): who is at a desk and who is in the room, the desks that never move,
// the places of the room, the labels, the project filter, the replay.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { listZones, sceneFacts } from '../../src/core/hud.js'
import { buildOffice } from '../../src/core/office.js'
import { officeAt, toReplay } from '../../src/core/replay.js'
import {
  DECOR_OFF, DOT, anchors, buildBase, decorMap, dimOf, drawScene, labelOf, layoutScene, onCharacters, overlappingPairs, placeLabels, project, spriteBoxes, toSceneModel
} from '../../src/scene/index.js'
import { BLOCKS, CYCLE, DESK_STATES, loungeKinds, loungeShape, presenceOf, slotsOf } from '../../src/scene/lounge.js'

const NOW = 1_800_000_000_000
const STATES = ['working', 'active', 'waiting', 'stale', 'idle', 'new', 'queued', 'unknown']
const KINDS = ['sofa', 'arm', 'console', 'table', 'foosball', 'bean', 'coffee']

function team(n, { boards = ['alpha', 'beta'], states = STATES, homeless = 5 } = {}) {
  const bs = boards.map(slug => ({ slug, counts: { todo: 1, done: 2 }, total: 3, blocked: [] }))
  const agents = Array.from({ length: n }, (_, i) => ({
    name: `bot${String(i).padStart(2, '0')}`, state: states[i % states.length],
    home: boards.length && i % homeless !== homeless - 1 ? boards[i % boards.length] : null, description: '', lastActivityMs: 1, officeMeta: {}
  }))
  return { agents, boards: bs, ops: null }
}
const modelOf = (office, extra = {}) => toSceneModel(office, { nowMs: NOW, decor: DECOR_OFF, ...extra })

/* ---------- the rule ---------- */

test('presenceOf: working, active, waiting, stale -> desk; idle, new, queued, unknown -> lounge; a bot without a board always in the lounge', () => {
  const boards = new Set(['alpha'])
  const want = { working: 'desk', active: 'desk', waiting: 'desk', stale: 'desk', idle: 'lounge', new: 'lounge', queued: 'lounge', unknown: 'lounge' }
  for (const [state, presence] of Object.entries(want)) {
    assert.equal(presenceOf({ state, home: 'alpha' }, boards), presence, `${state} with a board`)
    assert.equal(presenceOf({ state, home: 'alpha' }), presence, `${state}, boards not given`)
    assert.equal(presenceOf({ state, home: null }, boards), 'lounge', `${state} without a board`)
    assert.equal(presenceOf({ state, home: 'ghost' }, boards), 'lounge', `${state} on a board the room does not have`)
  }
  assert.equal(presenceOf({ state: 'something-new', home: 'alpha' }, boards), 'lounge', 'a state not known yet rests')
  assert.equal(presenceOf(null), 'lounge')
  assert.deepEqual([...DESK_STATES].sort(), ['active', 'stale', 'waiting', 'working'])
})

test('the layout seats every bot once: at its desk when presenceOf says desk, else on a place of the common room', () => {
  const o = team(13)
  const layout = layoutScene(modelOf(o))
  const known = new Set(o.boards.map(b => b.slug))
  const deskNames = layout.pods.flatMap(p => p.seats).filter(s => s.agent).map(s => s.agent.name)
  const roomNames = layout.lounge.seats.map(s => s.agent.name)
  for (const a of o.agents) {
    const where = presenceOf(a, known)
    assert.equal(deskNames.includes(a.name), where === 'desk', `${a.name} (${a.state})`)
    assert.equal(roomNames.includes(a.name), where === 'lounge', `${a.name} (${a.state})`)
  }
  assert.equal(deskNames.length + roomNames.length, 13)
  assert.equal(anchors(layout).length, 13)
})

/* ---------- the desks stay ---------- */

const geometry = layout => JSON.stringify({ W: layout.W, H: layout.H, X: layout.X, Y: layout.Y, pods: layout.pods.map(p => [p.b.slug, p.x0, p.y0, p.w, p.seats.map(s => [s.x, s.y, s.row, s.owner?.name ?? null])]), spots: layout.lounge.spots })

test('islands, desks and the room do not depend on who is at work: any state of any bot gives the same geometry', () => {
  for (const n of [7, 13, 30]) {
    const base = geometry(layoutScene(modelOf(team(n))))
    for (const state of STATES) {
      const o = team(n)
      for (const a of o.agents) a.state = state
      assert.equal(geometry(layoutScene(modelOf(o))), base, `${n} bots, all ${state}`)
    }
    for (let i = 0; i < n; i += 3) {   // one bot goes from work to rest and back
      for (const [from, to] of [['working', 'idle'], ['idle', 'working'], ['waiting', 'queued']]) {
        const o = team(n)
        o.agents[i].state = from
        const a = geometry(layoutScene(modelOf(o)))
        o.agents[i].state = to
        assert.equal(geometry(layoutScene(modelOf(o))), a, `${n} bots, bot ${i} ${from} -> ${to}`)
      }
    }
  }
})

test('the desk of a bot in the common room stays: its seat is kept for it (owner), nobody else sits there, nothing else on the island changes', () => {
  const o = team(7, { boards: ['alpha'], homeless: 99 })
  o.agents.forEach(a => { a.state = 'working' })
  const at = layoutScene(modelOf(o))
  o.agents[2].state = 'idle'
  const rest = layoutScene(modelOf(o))
  const name = o.agents[2].name
  const seatAt = layout => layout.pods[0].seats.find(s => s.owner?.name === name)
  assert.equal(seatAt(at).away, false)
  assert.equal(seatAt(rest).away, true)
  assert.equal(seatAt(rest).agent, null, 'no character at its desk')
  assert.equal(rest.pods[0].seats.filter(s => s.agent).length, 6)
  assert.equal(rest.pods[0].seats.filter(s => s.owner).length, 7, 'the seat is still reserved')
  assert.deepEqual(rest.pods[0].seats.map(s => s.owner?.name), at.pods[0].seats.map(s => s.owner?.name), 'nobody moved')
  assert.equal(rest.lounge.seats.length, 1)
  assert.equal(rest.lounge.seats[0].agent.name, name)
  // what the island says is the board's: counts, hue
  assert.equal(rest.pods[0].hue, at.pods[0].hue)
  assert.deepEqual(rest.pods[0].b.counts, at.pods[0].b.counts)
})

test('the first art direction keeps its placement: every bot with a board sits at its desk, resting or not; the room is the old column', () => {
  const o = team(13)
  const layout = layoutScene(modelOf(o, { classic: true }))
  assert.equal(layout.lounge.blocks, undefined)
  assert.equal(layout.lounge.spots, undefined)
  for (const a of o.agents.filter(a => a.home)) {
    const seat = layout.pods.flatMap(p => p.seats).find(s => s.owner?.name === a.name)
    assert.equal(seat.agent?.name, a.name, `${a.name} (${a.state}) at its desk`)
    assert.equal(seat.away, false)
  }
  assert.deepEqual(layout.lounge.seats.map(s => s.agent.name).sort(), o.agents.filter(a => !a.home).map(a => a.name).sort())
  assert.ok(layout.lounge.seats.every(s => s.kind === 'sofa' || s.kind === 'arm'))
  assert.ok(Math.abs(layout.X - layout.lounge.x0 - 6.8) < 1e-9)
})

/* ---------- the places ---------- */

test('the common room is sized for the whole team, 0 to 30: enough places, distinct, inside the room, kinds of the contract', () => {
  for (const n of [0, 1, 3, 4, 7, 10, 13, 17, 20, 25, 30, 40]) {
    const layout = layoutScene(modelOf(team(n)))
    const { spots, seats, blocks } = layout.lounge
    assert.ok(spots.length >= n + (n ? 1 : 0), `${n} bots: ${spots.length} places`)
    assert.ok(spots.length - n < 5, `${n} bots: not more than a corner too many (${spots.length})`)
    assert.equal(new Set(spots.map(s => s.id)).size, spots.length, 'ids are unique')
    for (const s of spots) {
      assert.ok(KINDS.includes(s.kind), s.kind)
      assert.ok(s.facing === 'front' || s.facing === 'back')
      assert.ok(s.seat === 'sit' || s.seat === 'stand')
      assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z))
      const [px, py] = project(layout, s.x, s.y, 0)
      assert.ok(px > 0 && px < layout.W && py > 0 && py < layout.H, `${s.id} inside the art`)
      assert.ok(s.x > 0.3 && s.x < layout.X - 0.3 && s.y > 0.3 && s.y < layout.Y - 0.3, `${s.id} inside the room (${s.x}, ${s.y}) of ${layout.X} x ${layout.Y}`)
    }
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) assert.ok(Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y) > 0.6, `${spots[i].id} and ${spots[j].id} apart`)
    assert.equal(blocks.flatMap(b => b.spots).length, spots.length)
    // nobody on an island
    for (const s of spots) for (const p of layout.pods) assert.ok(!(s.x > p.x0 - 0.3 && s.x < p.x0 + p.w + 0.3 && s.y > p.y0 - 1.0 && s.y < p.y0 + 2.3), `${s.id} on an island`)
    // every seat is a place of the room, once
    assert.equal(new Set(seats.map(s => s.spot)).size, seats.length)
    for (const s of seats) assert.ok(spots.some(p => p.id === s.spot && p.x === s.x && p.y === s.y && p.kind === s.kind && p.facing === s.facing))
  }
})

test('the room grows by corners, in a fixed order: a larger team only appends (the places that exist keep their id)', () => {
  const ids = n => layoutScene(modelOf(team(n))).lounge.spots.map(s => s.id)
  let prev = ids(0)
  for (let n = 1; n <= 30; n++) {
    const now = ids(n)
    assert.deepEqual(now.slice(0, prev.length), prev, `${n} bots`)
    prev = now
  }
  assert.deepEqual(loungeKinds(0), ['sofa'])
  assert.deepEqual(loungeKinds(4), ['sofa', 'console'])
  assert.deepEqual(loungeKinds(30).slice(0, 7), ['sofa', ...CYCLE])
  assert.equal(BLOCKS.table.spots.length, 4)
  assert.equal(BLOCKS.foosball.spots.length, 2)
  assert.equal(BLOCKS.coffee.spots.every(s => s.seat === 'stand'), true)
  assert.equal(BLOCKS.console.spots.length, 3)
  assert.equal(loungeShape(30, 4, 7.2).spots.length >= 30, true)
})

test('a bot keeps its place: 20 readings give the same places; a bot that arrives, or leaves, moves nobody; its place is the same coming back from its desk', () => {
  const placesOf = o => new Map(layoutScene(modelOf(o)).lounge.seats.map(s => [s.agent.name, s.spot]))
  for (const n of [7, 13, 30]) {
    const o = team(n)
    const first = placesOf(o)
    for (let i = 0; i < 20; i++) assert.deepEqual([...placesOf(team(n))], [...first], `reading ${i}`)
    // an arrival: a bot that worked rests now; the others did not move
    const worker = o.agents.find(a => a.home && a.state === 'working')
    worker.state = 'idle'
    const after = placesOf(o)
    for (const [name, spot] of first) assert.equal(after.get(name), spot, `${name} stays when ${worker.name} arrives`)
    assert.equal(after.size, first.size + 1)
    // it leaves for its desk and comes back: the same place
    worker.state = 'working'
    assert.deepEqual([...placesOf(o)], [...first])
    worker.state = 'queued'
    assert.equal(placesOf(o).get(worker.name), after.get(worker.name), 'the place does not depend on the state of the bot')
  }
  // the order of the roster does not matter, the names do
  const o = team(13)
  const rev = { ...o, agents: [...o.agents].reverse() }
  assert.deepEqual([...placesOf(rev)].sort(), [...placesOf(o)].sort())
  assert.equal(slotsOf(['b', 'a', 'b']).size, 2)
})

test('the bots of the common room are not two on one place and sit where the room says, at 0, 7, 13 and 30 bots', () => {
  for (const n of [0, 7, 13, 30]) {
    const layout = layoutScene(modelOf(team(n)))
    const at = new Set(layout.lounge.seats.map(s => `${s.x}:${s.y}`))
    assert.equal(at.size, layout.lounge.seats.length)
    const sprites = spriteBoxes(layout)
    assert.equal(sprites.length, n)
    for (const s of layout.lounge.seats) assert.ok(sprites.some(b => b.name === s.agent.name))
  }
})

/* ---------- drawing ---------- */

test('every state in every corner draws, day and night, with 0 to 30 bots and the project filter; the base is rebuilt when a bot leaves its desk', () => {
  for (const night of [false, true]) {
    for (const n of [0, 7, 13, 30]) {
      for (const states of [STATES, ['idle'], ['working'], ['queued', 'new']]) {
        const o = team(n, { states })
        const model = modelOf(o, { night, selected: n ? 'bot00' : null })
        const layout = layoutScene(model)
        const base = buildBase(layout, model)
        const out = drawScene(layout, base, { ...model, dim: dimOf('alpha', layout) }, 3)
        assert.equal(out.d.length, layout.W * layout.H * 4)
      }
    }
  }
})

test('an empty desk is dark: the screen of a bot that left is off, its floor ring and its character are gone, the chair is pushed back', () => {
  const o = team(2, { boards: ['alpha'], states: ['working'], homeless: 99 })
  const render = states => {
    o.agents.forEach((a, i) => { a.state = states[i] })
    const model = modelOf(o, { night: true })
    const layout = layoutScene(model)
    return { layout, d: drawScene(layout, buildBase(layout, model), model, 0).d }
  }
  const work = render(['working', 'working'])
  const rest = render(['idle', 'working'])
  const seat = work.layout.pods[0].seats.find(s => s.owner.name === 'bot00')
  const [sx, sy] = project(work.layout, seat.x, seat.y, 0)
  // under the seat: the ring and the character of a bot at work are gone, so the pixels there changed
  let changed = 0
  for (let y = sy - 50; y < sy + 10; y++) for (let x = sx - 14; x < sx + 14; x++) { const i = (y * work.layout.W + x) * 4; if (work.d[i] !== rest.d[i] || work.d[i + 1] !== rest.d[i + 1] || work.d[i + 2] !== rest.d[i + 2]) changed++ }
  assert.ok(changed > 300, `${changed} pixels changed under the seat`)
  const away = rest.layout.pods[0].seats.find(s => s.owner.name === 'bot00')
  assert.equal(away.away, true)
  // the bluish light of a lit screen is gone from the desk top before the seat: count the blue-dominant pixels on the island
  const blue = (r) => { let n = 0; for (let i = 0; i < r.d.length; i += 4) if (r.d[i + 3] && r.d[i + 2] > r.d[i] + 60 && r.d[i + 2] > 200) n++; return n }
  assert.ok(blue(rest) < blue(work), `lit blue ${blue(rest)} < ${blue(work)}`)
})

test('an empty desk shows nothing of its bot: no lit screen, no glow at night, whatever its state; its chair stands back from the desk', () => {
  const o = team(4, { boards: ['alpha'], states: ['idle'], homeless: 99 })
  const model = modelOf(o, { night: true })
  const layout = layoutScene(model)
  const away = layout.pods[0].seats.filter(s => s.away)
  assert.equal(away.length, 4)
  assert.deepEqual(away.map(s => s.row).sort(), [0, 0, 1, 1], 'both rows: the front row faces the viewer with its screens')
  const render = l => { const b = buildBase(l, model); return Buffer.concat([Buffer.from(b.d), Buffer.from(drawScene(l, b, model, 0).d)]) }
  const withSeats = patch => ({ ...layout, pods: layout.pods.map(p => ({ ...p, seats: p.seats.map(s => (s.away ? { ...s, ...patch(s) } : s)) })) })
  const plain = render(layout)
  // the same desks, their owners in a lit state (a decision waits: an amber screen and an amber glow at a desk in use)
  assert.ok(render(withSeats(s => ({ owner: { ...s.owner, state: 'waiting' } }))).equals(plain), 'the screens stay off and unlit')
  // the same desks with the chairs in place: the drawing differs, the chairs of an empty desk are pushed back
  assert.ok(!render(withSeats(() => ({ away: false }))).equals(plain), 'the chairs are pushed back')
})

/* ---------- labels, list, filter ---------- */

const chip = name => ({ w: Math.ceil(7 + 5 + 5 + name.length * 6.5 + 4), h: 20 })

test('labels follow the bot: 0, 7, 13 and 30 bots, most of them in the common room: no label on a character, none on another label', () => {
  for (const [n, states] of [[0, STATES], [7, ['idle', 'working', 'idle', 'queued']], [13, ['idle', 'idle', 'new', 'working']], [30, ['idle', 'queued', 'idle', 'unknown', 'waiting']]]) {
    for (const S of [1, 2]) {
      const o = team(n, { states })
      const model = modelOf(o)
      const layout = layoutScene(model)
      const base = buildBase(layout, model)
      const byName = new Map(o.agents.map(a => [a.name, a]))
      const agents = anchors(layout).map(a => ({ name: a.name, ...chip(a.name), state: byName.get(a.name).state, selected: false, lab: labelOf(byName.get(a.name), null) }))
      assert.equal(agents.length, n)
      const hall = layout.lounge.label
      const [hx, hy] = project(layout, hall.x, hall.y, 0)
      const islands = [
        ...layout.pods.map(p => { const [sx, sy] = project(layout, p.x0 + p.w / 2, p.y0 + 1.5 + 1.2, 0); return { key: p.b.slug, sizes: [{ w: 90, h: 24, mode: 'full' }, { w: 60, h: 24, mode: 'short' }, { w: DOT + 8, h: 20, mode: 'dot' }], a: [sx, sy], span: p.w / 2 * 16 } }),
        { key: 'hall', sizes: [{ w: 118, h: 24, mode: 'full' }, { w: DOT + 8, h: 20, mode: 'dot' }], a: [hx, hy], span: hall.span * 16 }
      ]
      const sprites = spriteBoxes(layout)
      const res = placeLabels({ agents, islands, sprites, frac: decorMap(layout, base.d), S, size: { w: layout.W * S, h: layout.H * S } })
      const rects = [...res.placed]
      assert.deepEqual(overlappingPairs(rects), [], `${n} bots, scale ${S}: no overlap`)
      assert.deepEqual(onCharacters(rects, sprites, S), [], `${n} bots, scale ${S}: no label on a character`)
      // every bot has its label (or its dot) next to ITS character, wherever it sits
      for (const a of agents) assert.ok(res.agents.has(a.name), a.name)
    }
  }
})

test('anchors: a bot in the common room is anchored where it sits, never at its empty desk; labels on the sofa and on the back-facing places hang on their own side', () => {
  const layout = layoutScene(modelOf(team(13)))
  const byName = new Map(anchors(layout).map(a => [a.name, a]))
  for (const s of layout.lounge.seats) {
    const a = byName.get(s.agent.name)
    const [sx, sy] = project(layout, s.x, s.y, 7)
    assert.deepEqual([a.sx, a.sy, a.pod, a.below], [sx, sy, null, s.facing === 'back'], s.agent.name)
  }
  for (const p of layout.pods) for (const s of p.seats) if (s.away) assert.equal(byName.get(s.owner.name).pod, null, `${s.owner.name} is in the common room, not at its desk`)
})

test('the list keeps a bot that rests in the common room under its own project, with its state; the common room of the list is for bots with no project', () => {
  const o = team(13)
  const layout = layoutScene(modelOf(o))
  const zones = listZones(layout)
  const listed = zones.flatMap(z => z.agents.map(a => a.name)).sort()
  assert.deepEqual(listed, o.agents.map(a => a.name).sort(), 'nobody lost, nobody twice')
  for (const z of zones) {
    for (const a of z.agents) {
      const agent = o.agents.find(x => x.name === a.name)
      assert.equal(z.board ? z.board.slug : null, agent.home, `${a.name} under ${agent.home ?? 'the common room'}`)
    }
  }
  const resting = o.agents.filter(a => a.home && ['idle', 'new', 'queued', 'unknown'].includes(a.state))
  assert.ok(resting.length > 3)
  for (const a of resting) assert.ok(zones.find(z => z.board?.slug === a.home).agents.some(x => x.name === a.name), `${a.name} listed under ${a.home}`)
})

test('the scene facts follow the presence (a bot that leaves its desk redraws the base) and not the heartbeats', () => {
  const o = team(7)
  const facts = office => sceneFacts(modelOf(office))
  const a = facts(o)
  const worker = o.agents.find(x => x.home && x.state === 'working')
  const p = JSON.parse(JSON.stringify(o))
  p.agents.find(x => x.name === worker.name).state = 'idle'
  assert.notEqual(facts(p), a)
  const q = JSON.parse(JSON.stringify(o))
  q.boards[0].tasks = [{ id: 't', heartbeatMs: 123 }]
  assert.equal(facts(q), a)
})

test('the project filter: a bot in the common room belongs to its project (not washed when its project is chosen); the others, and a bot with no project, are', () => {
  const inBox = (layout, plain, washed) => {
    const box = spriteBoxes(layout)[0]
    let n = 0
    for (let y = Math.max(0, Math.floor(box.y0)); y < Math.min(layout.H, Math.ceil(box.y1)); y++) for (let x = Math.max(0, Math.floor(box.x0)); x < Math.min(layout.W, Math.ceil(box.x1)); x++) { const i = (y * layout.W + x) * 4; if (plain[i] !== washed[i] || plain[i + 1] !== washed[i + 1]) n++ }
    return n
  }
  const washOf = (home, project) => {
    const o = team(2, { states: ['idle'] })
    o.agents = [{ ...o.agents[0], home }]   // one bot, at rest, in the common room
    const model = modelOf(o)
    const layout = layoutScene(model)
    assert.equal(layout.lounge.seats.length, 1)
    const base = buildBase(layout, model)
    return inBox(layout, drawScene(layout, base, model, 0).d, drawScene(layout, base, { ...model, dim: dimOf(project, layout) }, 0).d)
  }
  assert.equal(dimOf('alpha', layoutScene(modelOf(team(2)))).project, 'alpha')
  assert.equal(washOf('alpha', 'alpha'), 0, 'its project is chosen: vivid')
  assert.ok(washOf('alpha', 'beta') > 100, 'another project is chosen: washed')
  assert.ok(washOf(null, 'beta') > 100, 'no project: washed whichever project is chosen')
  assert.equal(washOf('alpha', null), 0, 'no filter, nothing washed')
})

/* ---------- replay ---------- */

const T = 1_700_000_000   // seconds
/** An invented /replay body (the shapes of the agent half): two boards; `facts` and `runs` of alpha as given. */
const replayBody = (alpha = {}) => ({
  ok: true, at: T + 7200, from: T, to: T + 7200,
  boards: [
    { slug: 'alpha', since: T - 1000, start: [], cards: {}, facts: [], runs: [], silences: [], ...alpha },
    { slug: 'beta', since: T - 1000, start: [], cards: {}, facts: [], runs: [], silences: [] }
  ],
  orders: [], sessions: [], crons: [], truncated: null, partial: []
})
const rosterOf = names => names.map(name => ({ name, label: name, state: 'idle', lastActivityMs: 1, description: '', officeMeta: {}, lastSession: null, workerSession: null }))

test('replay: the same team at T and live give the same islands and the same desks; who sits there comes from the state at T', () => {
  const names = ['ann', 'bob', 'cy', 'dee', 'eve', 'fay', 'gus']
  const desks = rosterOf(names)
  // live: cards for everyone (the home board of each bot is the board of its newest card)
  const card = (id, who, status = 'done') => ({ id, title: id, status, assignee: who, createdAt: (NOW / 1000) - 8000, completedAt: (NOW / 1000) - 7000 })
  const live = buildOffice(desks, { ok: true, boards: [
    { slug: 'alpha', createdAt: T - 1000, tasks: names.slice(0, 4).map((n, i) => card(`a${i}`, n)) },
    { slug: 'beta', createdAt: T - 1000, tasks: names.slice(4).map((n, i) => card(`b${i}`, n)) }
  ] }, NOW)
  const liveLayout = layoutScene(modelOf(live))
  const homes = new Map(live.agents.map(a => [a.name, a.home]))
  // the window holds no card of anyone: only the homes of now say where the desks are
  const replay = toReplay(replayBody())
  const past = officeAt(desks, replay, (T + 3600) * 1000, homes)
  const pastLayout = layoutScene(modelOf(past))
  assert.equal(geometry(pastLayout), geometry(liveLayout), 'the same room, the same islands, the same desks')
  assert.ok(past.agents.every(a => a.home === homes.get(a.name)))
  // nobody works at T: everybody is in the common room, the desks stand empty
  assert.equal(pastLayout.lounge.seats.length, 7)
  assert.ok(pastLayout.pods.every(p => p.seats.every(s => !s.agent)))
  // a run is open for cy at T: cy is at its desk, the others are not
  const busy = toReplay(replayBody({
    start: [['t1', 'running', 'cy']], cards: { t1: 'card' },
    runs: [{ start: T, end: null, profile: 'cy', task: 't1', outcome: null, usage: null }]
  }))
  const busyLayout = layoutScene(modelOf(officeAt(desks, busy, (T + 3600) * 1000, homes)))
  assert.equal(geometry(busyLayout), geometry(liveLayout), 'a bot that starts works does not reshape the room')
  assert.deepEqual(busyLayout.pods.flatMap(p => p.seats).filter(s => s.agent).map(s => s.agent.name), ['cy'])
  assert.equal(busyLayout.lounge.seats.length, 6)
})

test('officeAt: a bot the window cannot place keeps the island of the live office; one the window places is where the window says', () => {
  const replay = toReplay(replayBody({ cards: { a1: 'x' }, facts: [[T + 100, 'a1', 'created', 'todo', 'ann']] }))
  const desks = rosterOf(['ann', 'bob', 'cy'])
  const homes = new Map([['ann', 'beta'], ['bob', 'beta'], ['cy', 'gone']])
  const o = officeAt(desks, replay, (T + 500) * 1000, homes)
  const home = n => o.agents.find(a => a.name === n).home
  assert.equal(home('ann'), 'alpha', 'the window says where ann worked')
  assert.equal(home('bob'), 'beta', 'the window says nothing: the island of now')
  assert.equal(home('cy'), null, 'a board that is not there has no desk')
  assert.deepEqual(o.hall.map(a => a.name), ['cy'])
  assert.equal(officeAt(desks, replay, (T + 500) * 1000).agents.find(a => a.name === 'bob').home, null, 'no homes given: as before')
  const layout = layoutScene(modelOf(o))
  assert.deepEqual(layout.pods.map(p => [p.b.slug, p.seats.filter(s => s.owner).length]), [['alpha', 1], ['beta', 1]])
  assert.equal(layout.lounge.seats.length, 3, 'all three rest: idle at T')
})
