/* The poses of the common room (src/scene/wander.js says which one a bot takes). Pure: layers of coloured cells, no clock (the frame comes in).
   Coordinates are the sprite's own (x right, y down, 0 on the anchor), as in agent.js: the head's centre is near (0, -22), the shoulders at y = -14.
   A pose changes the arms and what is in the hands, the head's set, and nothing else: the outfit, the outline, the ring and the label are the state's. */
import { hx, mulc } from './color.js'
import { Lay } from './raster.js'
import { hash } from './util.js'

/** The poses on its feet: the sprite is drawn on its legs (agent.js STAND). */
export const STANDING = Object.freeze(new Set(['walk', 'foosball', 'coffee']))
export const SLEEP_POSES = Object.freeze(new Set(['nap', 'doze']))

const PAD = hx('#2c3040')
const MUG = hx('#f4f1ea')
const COFFEE = hx('#5a3a24')
const PAGE = hx('#f3eedd')

/**
 * How the head sits in a pose: { dx, dy, eyes: null | 'closed' | 'down' }. `frame`: the animation frame (a slow one, 260 ms).
 */
export function headOf(pose, frame) {
  switch (pose) {
    case 'nap': return { dx: 2, dy: 2, eyes: 'closed' }
    case 'doze': return { dx: 1, dy: 3, eyes: 'closed' }
    case 'read': return { dx: 0, dy: 1, eyes: 'down' }
    case 'board': return { dx: 0, dy: 1 + (frame % 12 === 5 ? 1 : 0), eyes: 'down' }
    case 'foosball': return { dx: 0, dy: 1, eyes: null }
    case 'console': return { dx: 0, dy: frame % 6 === 3 ? 1 : 0, eyes: null }
    case 'coffee': return { dx: 0, dy: frame % 12 >= 9 ? -1 : 0, eyes: null }
    default: return { dx: 0, dy: 0, eyes: null }
  }
}

/** The poses whose arms, seen from behind, are only sleeves on the edges of the back: drawn without an outline of their own (an outlined block
 *  out at the side read as a hand behind the back). */
export const BACK_SLEEVES = Object.freeze(new Set(['console', 'read', 'nap', 'doze']))

/**
 * Arms, hands and what they hold, for a pose. `arms`, `hands`, `held` are Lay (the caller adds them in that order: arms, hands, then what is held,
 * over the torso). `sl`: sleeve colour, `sk`: skin, `facing`: 'front' | 'back', `step`: the phase of a walking step (0..3), `name`: for a stable choice
 * (the colour of a book).
 */
export function armsOf(pose, { facing, frame, step = 0, sl, sk, name = '' }) {
  const arms = new Lay()
  const hands = new Lay()
  const held = new Lay()
  const front = facing === 'front'
  const A = (x0, y0, x1, y1) => arms.rect(x0, y0, x1, y1, sl[1])
  switch (pose) {
    case 'walk': {
      // arms swing against the legs: one forward while the other goes back
      const sw = [0, -1, 0, 1][step & 3]
      A(-8, -14, -7, -9 + sw); A(6, -14, 7, -9 - sw)
      hands.rect(-8, -8 + sw, -7, -7 + sw, sk[0]).rect(6, -8 - sw, 7, -7 - sw, sk[0])
      break
    }
    case 'console': {
      // both hands on a pad, thumbs busy: the hands jump by a pixel, not together
      const j = frame % 3 === 0 ? -1 : 0
      const k = frame % 4 === 1 ? -1 : 0
      if (front) {
        A(-8, -14, -7, -10); A(6, -14, 7, -10); A(-7, -10, -3, -9); A(2, -10, 6, -9)
        hands.rect(-4, -9 + j, -2, -8 + j, sk[0]).rect(1, -9 + k, 3, -8 + k, sk[0])
        held.rect(-3, -8, 2, -6, PAD).set(-2, -7, hx('#e0525a')).set(1, -7, hx('#4d8cff'))
      } else {
        // from behind the pad and the thumbs are hidden: the sleeves show on the edges of the back and bob with the thumbs (hands at the
        // waist read as hands clasped behind the back)
        A(-6, -14, -5, -11 + j); A(4, -14, 5, -11 + k)
      }
      break
    }
    case 'eat': {
      // one hand to the mouth, then back to the table: a cup in it
      const up = frame % 12 < 6
      A(-8, -14, -7, -9)
      hands.rect(-8, -8, -6, -7, sk[0])
      if (front) {
        if (up) { A(6, -18, 7, -14); hands.rect(4, -20, 6, -18, sk[0]); held.rect(6, -22, 8, -19, MUG).set(7, -22, COFFEE) } else { A(6, -14, 7, -10); hands.rect(5, -9, 7, -8, sk[0]); held.rect(6, -12, 8, -9, MUG).set(7, -12, COFFEE) }
      } else if (up) { A(6, -19, 7, -14); hands.rect(6, -22, 8, -20, sk[0]); held.rect(8, -24, 10, -21, MUG).set(9, -24, COFFEE) } else { A(6, -14, 7, -10); hands.rect(6, -9, 8, -8, sk[0]); held.rect(8, -12, 10, -9, MUG).set(9, -12, COFFEE) }
      break
    }
    case 'read': {
      // a book held open before the chest; the page turns now and then. From behind the back hides the book and the hands
      const cover = coverOf(name)
      if (!front) { A(-6, -14, -5, -11); A(4, -14, 5, -11); break }   // from behind: the sleeves on the edges of the back
      A(-8, -14, -7, -10); A(6, -14, 7, -10)
      hands.rect(-7, -10, -6, -9, sk[0]).rect(5, -10, 6, -9, sk[0])
      held.rect(-6, -15, 5, -9, cover).rect(-5, -14, 4, -10, PAGE).rect(-1, -14, 0, -10, hx('#c9c1a8'))
      if (frame % 12 < 2) held.rect(1, -14, 3, -13, hx('#ffffff')).rect(2, -13, 4, -11, hx('#e9e4d2'))
      for (let y = -13; y <= -11; y += 2) held.rect(-4, y, -2, y, hx('#9aa0aa')).rect(2, y, 3, y, hx('#9aa0aa'))
      break
    }
    case 'board': {
      // leaning over a low table: one hand moves a piece
      const m = frame % 12 < 6 ? 0 : 1
      A(-8, -14, -7, -10); A(6, -17, 7, -14)
      hands.rect(-8, -9, -6, -8, sk[0]).rect(5 + m, -19, 8 + m, -17, sk[0])
      held.rect(7 + m, -20, 8 + m, -19, hx('#d9644c'))
      break
    }
    case 'foosball': {
      // standing at the end of the table, a hand on each rod: they push and pull in turn
      const a = frame % 4 < 2 ? -1 : 0
      const b = frame % 4 < 2 ? 0 : -1
      A(-9, -14, -8, -10); A(7, -14, 8, -10)
      hands.rect(-10, -9 + a, -8, -8 + a, sk[0]).rect(7, -9 + b, 9, -8 + b, sk[0])
      held.rect(-12, -9 + a, -11, -9 + a, hx('#cfd6df')).rect(10, -9 + b, 11, -9 + b, hx('#cfd6df'))
      break
    }
    case 'coffee': {
      // a hot cup at the lips now and then; the other arm down
      const sip = frame % 12 >= 9
      A(-8, -14, -7, -9)
      hands.rect(-8, -8, -7, -7, sk[0])
      if (front) { A(6, sip ? -18 : -14, 7, sip ? -14 : -10); hands.rect(4, sip ? -20 : -10, 6, sip ? -18 : -8, sk[0]); held.rect(5, sip ? -23 : -13, 7, sip ? -20 : -10, MUG).set(6, sip ? -23 : -13, COFFEE) } else { A(6, sip ? -19 : -14, 7, sip ? -14 : -10); hands.rect(6, sip ? -22 : -10, 8, sip ? -20 : -8, sk[0]); held.rect(8, sip ? -25 : -13, 10, sip ? -22 : -10, MUG).set(9, sip ? -25 : -13, COFFEE) }
      break
    }
    case 'nap': {
      // arms crossed on the belly (the blanket is drawn over them); from behind, only the sleeves show, on the edges of the back
      if (!front) { A(-6, -14, -5, -11); A(4, -14, 5, -11); break }
      A(-7, -13, -6, -9); A(5, -13, 6, -9)
      hands.rect(-3, -9, 2, -8, sk[0])
      break
    }
    case 'doze': {
      // arms folded, the head on its chest; from behind, the folded forearms and the hands are hidden by the back, the sleeves show on its edges
      // (the upper arms used to come down to the waist, in a light sleeve they read as hands clasped behind the back)
      if (!front) { A(-6, -14, -5, -11); A(4, -14, 5, -11); break }
      A(-7, -13, -6, -9); A(5, -13, 6, -9)
      A(-6, -10, 5, -9); hands.rect(-4, -9, -2, -8, sk[0]).rect(1, -9, 3, -8, sk[0])
      break
    }
    default: break
  }
  return { arms, hands, held }
}

/** The colour of the cover of the book a bot reads (stable per name). */
export const coverOf = name => [hx('#3f6fb8'), hx('#b8503f'), hx('#4f8a56'), hx('#8a5aa8'), hx('#c08a2e')][hash(name) % 5]

/** The book of who fell asleep reading on a bean bag: open, face down on its lap, under the folded hands. Front only (the back hides the lap). */
export function lapBook(name) {
  const c = coverOf(name)
  const l = new Lay().rect(-4, -8, 3, -6, c)
  l.rect(-1, -8, 0, -6, mulc(c, 0.7))   // the spine, in the fold
  l.rect(-4, -5, -2, -5, PAGE).rect(1, -5, 3, -5, PAGE)   // the edges of the pages, under the covers
  return l
}

/** The blanket of a nap: over the lap, in a colour of its own, a hem of light along its top. `facing` 'back': the back hides it (null). */
export function blanket(name, facing = 'front') {
  if (facing === 'back') return null
  const c = [hx('#b8503f'), hx('#3f6fb8'), hx('#4f8a56'), hx('#8a5aa8')][hash(`${name}|b`) % 4]
  const l = new Lay().rect(-6, -8, 5, -3, c)
  l.shade((x, y, k) => (y === -8 ? hx('#e8e2d4') : ((x + y) & 3) === 0 ? hx('#2a2a30') : k))
  return l
}

/** The white zz of a sleeper, by its head (`dx`: where it sits). Still: a sleeping bot is not animated. */
export function zzOf(dx = 0) {
  const Z = hx('#dfe6f5')
  const z = new Lay()
  z.rect(7 + dx, -33, 9 + dx, -33, Z).set(8 + dx, -32, Z).rect(7 + dx, -31, 9 + dx, -31, Z)
  z.rect(10 + dx, -40, 13 + dx, -40, Z).set(12 + dx, -39, Z).set(11 + dx, -38, Z).rect(10 + dx, -37, 13 + dx, -37, Z)
  return z
}
