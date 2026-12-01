/* What the page does with the common room's planner (wander.js), as a pure function: the page only calls it and applies the answer.
   Pure: no DOM, no clock (the page passes the time). Same state + same input -> same answer.

   roomStep(state, input) -> { state, res, eff, key, names }
     state   what the last call returned (`.state`), or null: nothing is known yet (the first image, a page that was hidden, motion that was off)
     input   { agents, layout, nowMs, night, season, budgetMs, clock }   agents: the scene's agents; layout: layoutScene(model); season: the decor's season (its piece stands in the room, nobody walks through it)
     res     the planner's answer (wander.js wanderStep)      eff   the layout as the room stands now (wander.js withMotion)
     key     changes when somebody starts or ends a walk, changes place or changes activity    names   the walkers, 'a|b', sorted
     late    true while a long replay is still on (input.budgetMs): the room is a past instant of the true room and the next call goes on from it; false = the room of nowMs

   THE LAYOUT IS BUILT AGAIN OFTEN. It is a new object every minute (the clock is in the scene's facts) and each time a fact changes, though nearly
   always with the same geometry. The planner's memory (`state.prev`) must outlive it: a walk in flight goes on, a bot that sits stays seated.
   When the geometry really changes (a bot added or removed, a place gone) what is still valid is kept by name; a walk in flight is over
   (its way may cross something new: the bot is on its goal), and a bot whose place no longer exists is on its own place of the room. */
import { BLOCK_MS, gridOf, obstacles, wanderStep, withMotion } from './wander.js'

/** A string that is the same for two layouts with the same walls, furniture and places, and differs as soon as one of them moves. */
export function geometrySig(layout, season = null) {
  const g = gridOf(layout, season)
  const round = n => Math.round(n * 1000) / 1000
  return JSON.stringify([
    g.nx, g.ny,
    obstacles(layout, season).map(b => b.map(round)),
    (layout.lounge.spots || []).map(s => [s.id, round(s.x), round(s.y), s.kind, s.seat])
  ])
}

/** What of the planner's memory is still true on a layout whose geometry changed: a bot keeps its place if it still exists; a walk in flight ends on its goal. */
export function carryOver(prev, layout) {
  const have = new Set((layout.lounge.spots || []).map(s => s.id))
  const bots = new Map()
  for (const [name, b] of prev.bots) {
    if (b.walk) {
      if (b.walk.to === 'desk') bots.set(name, { at: 'desk', spot: null, block: b.block, face: b.face })
      else if (have.has(b.walk.to)) bots.set(name, { ...b, at: 'lounge', spot: b.walk.to, walk: undefined })
    } else if (b.at === 'desk' || (b.spot && have.has(b.spot))) bots.set(name, b)
  }
  return { ...prev, bots }
}

/** The room is asked again at least this often (ms); a page that was asleep longer (a throttled tab, a frozen machine) works the room out again. */
export const RESYNC_MS = 30_000

/**
 * The room as it stands at `nowMs`, worked out from the start of its time block: every bot is on its own place at the start of a block (a bot goes
 * for a visit and is back before the block is over), so this is the room that every page shows at that instant, whenever it was opened.
 */
export function syncedPrev(agents, layout, nowMs, night = false, season = null) {
  const origin = Math.floor(nowMs / BLOCK_MS) * BLOCK_MS
  return wanderStep(agents, layout, origin, null, { night: Boolean(night), canonical: true, season }).prev
}

/** `season`: the season's object that stands in the room (the tree, the pumpkin: model.decor.season), which nobody walks through; null = none. */
export function roomStep(state, { agents, layout, nowMs, night = false, season = null, budgetMs = Infinity, clock = defaultClock }) {
  const sig = geometrySig(layout, season)
  let prev = state?.prev || null
  // a replay that was cut short (`late`) goes on from where it stopped, however far that is behind: it is the memory of this very replay
  if (prev && !(state.late && prev.tick <= nowMs && nowMs - prev.tick <= BLOCK_MS * 2) && (nowMs - prev.tick > RESYNC_MS || prev.tick > nowMs)) prev = null
  if (prev && state.sig !== sig) prev = carryOver(prev, layout)
  if (!prev) prev = syncedPrev(agents, layout, nowMs, night, season)
  // a replay of many steps is shared between calls when the caller gives a budget: each call ends at the first step past it
  const opt = { night: Boolean(night), season }
  if (budgetMs !== Infinity) { opt.until = clock() + budgetMs; opt.clock = clock }
  const res = wanderStep(agents, layout, nowMs, prev, opt)
  return { state: { prev: res.prev, sig, late: Boolean(res.late) }, res, eff: withMotion(layout, res), key: res.key, names: res.walkers.map(w => w.name).sort().join('|'), late: Boolean(res.late) }
}

const defaultClock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
