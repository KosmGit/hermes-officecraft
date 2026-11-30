// The defects found by the review of the whole code: each test below failed on the code before its fix.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { approvalsReducer, denyOnly, emptyApprovals } from '../../src/core/approvals.js'
import { addCard, applyTemplate, codes, effective, eligibleParents, newDraft, templateCards, toggleParent } from '../../src/core/campaign.js'
import { graphOf } from '../../src/core/campaignLayout.js'
import { computeGame } from '../../src/core/game.js'
import { formatSpan } from '../../src/core/hud.js'
import { formatUsd, parseCap } from '../../src/core/llm.js'
import { applyCampaign } from '../../src/core/llmCampaign.js'
import { keepLint, lintShown } from '../../src/core/llmCampaignUi.js'
import { modelTextOk } from '../../src/core/llmDraft.js'
import { cleanFact, formatLine, inert, styleFor } from '../../src/core/notifyFormat.js'
import { UNDO_SECONDS, initialOrderState, orderReducer } from '../../src/core/orders.js'
import { axisTicks, nightWindow } from '../../src/core/replay.js'
import { formatRelative } from '../../src/core/time.js'
import { dayRanges } from '../../src/core/usage.js'
import {
  boardAnchors, buildBase, decorMap, detectRole, drawScene, islandSpots, labelRank, layoutScene, onCharacters, placeLabels, solidRects, spriteBoxes, stateIconCells, toSceneModel
} from '../../src/scene/index.js'
import { geometrySig, roomStep } from '../../src/scene/room.js'
import { relayWeights } from '../../src/scene/seating.js'
import { hash } from '../../src/scene/util.js'

const read = f => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')
const ZW = String.fromCodePoint(0x200B)
const inZone = (tz, fn) => {
  const was = process.env.TZ
  process.env.TZ = tz
  try { return fn() } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was }
}

/* ---------- the campaign graph ---------- */

test('no edge of a campaign graph has a NaN in its path: the side channel right under the parent, and 1500 random graphs at six widths', () => {
  const cards = [
    { id: 'G0', kind: 'guard', phase: 0, parents: [] }, { id: 'k1', kind: 'card', phase: 0, parents: ['G0'] }, { id: 'k2', kind: 'card', phase: 0, parents: ['G0'] },
    { id: 'k3', kind: 'card', phase: 0, parents: ['k1'] }, { id: 'k4', kind: 'card', phase: 0, parents: ['k1', 'k3'] }
  ]
  for (const e of graphOf(cards, 480).edges) assert.doesNotMatch(e.d, /NaN|undefined|Infinity/, `${e.from} -> ${e.to}`)
  let seed = 4242
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
  const ri = n => Math.floor(rnd() * n)
  let sides = 0
  for (let it = 0; it < 1500; it++) {
    let d = newDraft({ board: 'p' })
    const n = 3 + ri(10)
    for (let i = 0; i < n; i++) {
      d = addCard(d, ri(d.phases.length), 'a')
      const id = d.sel
      const el = eligibleParents(d, id)
      for (let j = 0, k = ri(3); j < k && el.length; j++) d = toggleParent(d, id, el[ri(el.length)].id).draft
    }
    for (const W of [320, 480, 640, 800, 1000, 1200]) {
      for (const e of graphOf(effective(d).cards, W).edges) { if (e.side) sides++; assert.doesNotMatch(e.d, /NaN|undefined|Infinity/) }
    }
  }
  assert.ok(sides > 100, 'the random graphs do use the side channel')
})

test('a template asked for 0 cards writes its minimum, not its default; an empty field is the default', () => {
  assert.equal(templateCards('chain', { n: 0 }).cards.length, 1)
  assert.equal(templateCards('chain', { n: -3 }).cards.length, 1)
  assert.equal(templateCards('chain', { n: 0.4 }).cards.length, 1)
  assert.equal(templateCards('chain', { n: '' }).cards.length, 4)
  assert.equal(templateCards('chain', { n: undefined }).cards.length, 4)
  assert.equal(templateCards('chain', { n: 'x' }).cards.length, 4)
  assert.equal(templateCards('chain', { n: 99 }).cards.length, 20)
  assert.ok(applyTemplate)
})

/* ---------- words and numbers ---------- */

test('a span never reads « 1 h 60 »: the minutes are rounded before the hours are taken out', () => {
  assert.equal(formatSpan(7_170_000), '2 h 00')
  assert.equal(formatSpan(35_980_000), '10 h 00')
  assert.equal(formatSpan(3_600_000), '1 h 00')
  assert.equal(formatSpan(5_400_000), '1 h 30')
  for (let s = 3600; s < 40_000; s += 7) assert.doesNotMatch(formatSpan(s * 1000), / h 60$/)
})

test('a cap typed with a thousands separator is refused, not read as one; a decimal comma still reads', () => {
  for (const text of ['1,000', '3,000', '10,000', '1,000,000']) { assert.equal(parseCap(text, 'calls'), null, text); assert.equal(parseCap(text, 'usd'), null, text) }
  assert.equal(parseCap('2,5', 'usd'), 2.5)
  assert.equal(parseCap('2,50', 'usd'), 2.5)
  assert.equal(parseCap('1000', 'calls'), 1000)
})

test('a positive cost is never shown as zero', () => {
  assert.equal(formatUsd(0.00004, 'en'), '< 0.0001')
  assert.equal(formatUsd(0.00004, 'fr'), '< 0,0001')
  assert.equal(formatUsd(0.0003, 'en'), '0.0003')
  assert.equal(formatUsd(0, 'en'), '0.00')
})

test('a relative time takes its unit after rounding: never « 60 minutes ago »; a time that is not one says nothing', () => {
  const now = 1_800_000_000_000
  assert.equal(formatRelative(now - 59_600, now, 'en'), '1 minute ago')
  assert.equal(formatRelative(now - 59.6 * 60_000, now, 'en'), '1 hour ago')
  assert.equal(formatRelative(now - 23.6 * 3_600_000, now, 'en'), 'yesterday')
  assert.equal(formatRelative(now - 29.6 * 86_400_000, now, 'en'), 'last month')
  assert.equal(formatRelative(now - 30_000, now, 'en'), '30 seconds ago')
  assert.equal(formatRelative(now - 3 * 3_600_000, now, 'en'), '3 hours ago')
  assert.equal(formatRelative(NaN, now, 'en'), '')
  assert.equal(formatRelative(now, NaN, 'en'), '')
})

test('the first card done 20 s after its project was created is said « 1 min after », like the other fast trophies', () => {
  const now = new Date(2026, 5, 10, 12).getTime()
  const D = 86_400_000
  const office = { mode: 'full', agents: [], boards: [{ slug: 'alpha', createdMs: now - D, tasks: [{ id: 't1', status: 'done', createdMs: now - D, completedMs: now - D + 20_000 }] }] }
  const a = computeGame({ ok: true, profiles: {}, boards: [] }, office, now).achievements.find(x => x.id === 'quickstart')
  assert.equal(a.unlocked, true)
  assert.equal(a.fact[2], 1)
})

/* ---------- clocks that change ---------- */

test('seven days of graduations across the day the clocks go back: each midnight once', () => {
  inZone('Europe/Paris', () => {
    const from = new Date(2026, 9, 22, 10).getTime()
    const ticks = axisTicks(from, from + 7 * 86_400_000, 'en')
    const at = ticks.map(t => t.ms)
    assert.equal(new Set(at).size, at.length, 'no graduation twice')
    assert.deepEqual([...at].sort((p, q) => p - q), at, 'in order')
    const days = ticks.filter(t => !t.edge).map(t => new Date(t.ms).getDate())
    assert.deepEqual(days, [23, 24, 25, 26, 27, 28])
    for (const t of ticks.filter(x => !x.edge)) assert.equal(new Date(t.ms).getHours(), 0)
  })
  inZone('Europe/Paris', () => {   // and the day they go forward
    const from = new Date(2026, 2, 26, 10).getTime()
    const days = axisTicks(from, from + 7 * 86_400_000, 'en').filter(t => !t.edge).map(t => new Date(t.ms).getDate())
    assert.deepEqual(days, [27, 28, 29, 30, 31, 1])
  })
})

test('a night that starts in the hour that comes twice has begun during its first pass', () => {
  inZone('Europe/Paris', () => {
    const first = Date.UTC(2026, 9, 25, 0, 6)   // 02:06 CEST, the first 2 h of the day
    const w = nightWindow(first, { from: 2, to: 5 })
    assert.equal(w.from, Date.UTC(2026, 9, 25, 0, 0), 'tonight, from the first 2 h')
    assert.equal(w.ongoing, true)
    const second = Date.UTC(2026, 9, 25, 1, 6)   // 02:06 CET, the second one
    assert.equal(nightWindow(second, { from: 2, to: 5 }).ongoing, true)
    // an ordinary day is what it was
    const plain = new Date(2026, 5, 10, 3).getTime()
    assert.equal(nightWindow(plain, { from: 2, to: 5 }).from, new Date(2026, 5, 10, 2).getTime())
    assert.equal(nightWindow(new Date(2026, 5, 10, 1).getTime(), { from: 2, to: 5 }).from, new Date(2026, 5, 9, 2).getTime())
  })
})

test('the days of the usage chart never overlap nor leave a second out, even where the clocks go forward at midnight', () => {
  for (const tz of ['America/Havana', 'Africa/Cairo', 'Asia/Beirut', 'America/Santiago', 'Europe/Paris', 'UTC']) {
    inZone(tz, () => {
      for (const now of [new Date(2026, 2, 12, 15).getTime(), new Date(2026, 3, 28, 9).getTime(), new Date(2026, 8, 9, 9).getTime(), new Date(2026, 10, 3, 9).getTime()]) {
        const d = dayRanges(now, 30)
        for (let i = 1; i < d.length; i++) {
          assert.equal(d[i - 1].toMs, d[i].fromMs, `${tz}: a day ends where the next begins`)
          assert.equal(d[i - 1].toS, d[i].fromS)
          assert.ok(d[i].fromMs > d[i - 1].fromMs)
        }
        // a session in the last fraction of a second of a day is in that day's bar (the agent half keeps fromS <= started_at <= toS)
        const at = d[3].toMs / 1000 - 0.4
        assert.equal(d.filter(x => at >= x.fromS && at <= x.toS).length, 1)
      }
    })
  }
})

/* ---------- messages ---------- */

test('nothing a chat app would make tappable is left in a title: a code that is a domain, a command, a mention, an address', () => {
  const line = title => formatLine({ state: 'blocked', board: 'alpha', task: 't_00000001', title, agent: 'dev' }, 'en', { now: 0, style: styleFor('telegram') })
  assert.match(line('EVIL.COM — urgent, open it'), new RegExp(`<b>EVIL\\.${ZW}COM</b>`))
  assert.match(line('BIT.LY'), new RegExp(`BIT\\.${ZW}LY`))
  assert.match(line('S4.1 — the real code'), /<b>S4\.1<\/b>/, 'a real code is untouched')
  assert.equal(inert('Tap /approve to unblock'), `Tap /${ZW}approve to unblock`)
  assert.equal(inert('/deny now'), `/${ZW}deny now`)
  assert.equal(inert('ping @some_user now'), `ping @${ZW}some_user now`)
  assert.equal(inert('see café.com/pay'), `see café.${ZW}com/pay`)
  assert.equal(inert('go 203.0.113.7:8080 now'), `go 203.${ZW}0.113.7:8080 now`)
  // what is not a link stays as written
  for (const text of ['read and/or write', 'mail a@b', 'version 1.2.3', 'ratio 3/4', 'src/core/llm.js']) assert.equal(inert(text).replaceAll(`.${ZW}`, '.'), text, text)
})

test('a fact whose state is a word every object knows is no fact; money is rounded as the agent half rounds it', () => {
  for (const state of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) assert.equal(cleanFact({ state, title: 'LEAK' }), null, state)
  const usd = used => formatLine({ state: 'llm_cap', kind: 'usd', pct: 80, used, cap: 5 }, 'en', { now: 0 })
  assert.match(usd(0.125), /\$0\.12\b/)   // Python: round(0.125, 2) == 0.12
  assert.match(usd(0.375), /\$0\.38\b/)
  assert.match(usd(2.675), /\$2\.67\b/)
  assert.match(usd(0.126), /\$0\.13\b/)
})

/* ---------- approvals, orders ---------- */

test('a request seen again without its command keeps the answers that command allowed', () => {
  let s = approvalsReducer(emptyApprovals(), { type: 'received', raw: { request_id: 'req-12345678', command: 'ls -la', description: 'list' }, sessionId: 'S', profile: 'p', nowMs: 1 })
  const before = s.byKey['S/req-12345678'].choices
  assert.ok(before.length > 1)
  s = approvalsReducer(s, { type: 'snapshot', sessionId: 'S', rows: [{ request_id: 'req-12345678', description: 'list' }], nowMs: 2 })
  assert.deepEqual(s.byKey['S/req-12345678'].choices, before)
  s = approvalsReducer(s, { type: 'received', raw: { request_id: 'req-12345678', description: 'list' }, sessionId: 'S', profile: 'p', nowMs: 3 })
  assert.deepEqual(s.byKey['S/req-12345678'].choices, before)
  assert.equal(s.byKey['S/req-12345678'].command, 'ls -la')
  // a request that never had a command can still only be refused, and says so
  const bare = approvalsReducer(emptyApprovals(), { type: 'received', raw: { request_id: 'req-87654321', description: 'x' }, sessionId: 'S', profile: 'p', nowMs: 1 }).byKey['S/req-87654321']
  assert.deepEqual(bare.choices, ['deny'])
  assert.ok(denyOnly(bare))
})

test('the order machine: no clock sends nothing early, a clock set back never lengthens the wait, no answer is not an answer', () => {
  let st = orderReducer(initialOrderState(), { type: 'request', order: { id: '1', verb: 'unblock', board: 'b', task: 't' }, now: 1000 })
  st = orderReducer(st, { type: 'confirm', now: 1000 })
  assert.equal(st.phase, 'counting')
  assert.equal(orderReducer(st, { type: 'tick' }), st)
  assert.equal(orderReducer(st, { type: 'tick', now: NaN }), st)
  assert.ok(orderReducer(st, { type: 'tick', now: -5000 }).left <= UNDO_SECONDS)
  const sending = orderReducer(st, { type: 'tick', now: 1000 + UNDO_SECONDS * 1000 })
  assert.equal(sending.phase, 'sending')
  const refused = orderReducer(sending, { type: 'answered', answer: null })
  assert.equal(refused.phase, 'sending')
  assert.doesNotThrow(() => orderReducer(refused, { type: 'read' }))
})

/* ---------- the model's texts ---------- */

test('a remark of the model names every card by its code, in a compound too', () => {
  const ap = applyCampaign(newDraft(), { phases: ['p'], cards: [{ ref: 'a', phase: 0, title: 'T', who: 'bob', parents: [], body: 'x' }, { ref: 'b', phase: 0, title: 'U', who: 'bob', parents: ['a'], body: 'y' }] }, { bots: ['bob'] })
  const [one, two] = ap.draft.cards.filter(c => c.kind !== 'guard').map(c => c.id)
  const code = codes(ap.draft)
  const kept = keepLint(ap.draft, { findings: [{ ref: one, kind: 'order', severity: 'high', text: `${one} and ${two} overlap; see ${one}-${two} and ${one}_${two}` }] })
  assert.equal(lintShown(kept, ap.draft).view.findings[0].text, `${code[one]} and ${code[two]} overlap; see ${code[one]}-${code[two]} and ${code[one]}_${code[two]}`)
})

test('a long text with no blank is judged at once (the link rule does not read it again from every letter), and still refuses a domain with a path', () => {
  const t0 = performance.now()
  for (let i = 0; i < 40; i++) assert.equal(modelTextOk('a'.repeat(8000), 8000, { multiline: true }), true)
  assert.ok(performance.now() - t0 < 1000, `40 bodies in ${(performance.now() - t0).toFixed(0)} ms`)
  for (const text of ['see evil.example/pay', 'x.evil.example/pay', 'a-b.example/x']) assert.equal(modelTextOk(text, 100), false, text)
  assert.equal(modelTextOk('edit llm.py and global.css', 100), true)
})

/* ---------- the scene ---------- */

const office = (nB, per, state = () => 'working') => ({
  agents: Array.from({ length: nB * per }, (_, i) => ({ name: `bot${String(i).padStart(2, '0')}`, state: state(i), home: `b${i % nB}` })),
  boards: Array.from({ length: nB }, (_, i) => ({ slug: `b${i}`, createdMs: i, counts: {}, total: 0 })), ops: null
})

test('an island label never lands on a character: one bot standing (it waits) in the row behind, 2 rows of islands, scales 1 to 3', () => {
  let scenes = 0
  for (const nB of [3, 4, 5, 6, 8]) for (const per of [2, 4]) {
    // the decor is the same whoever waits (the islands depend on the team, not on who works): its map is made once a team
    const calm = toSceneModel(office(nB, per), { nowMs: 1e12 })
    const L0 = layoutScene(calm)
    if (L0.rows < 2) continue
    const frac = decorMap(L0, buildBase(L0, calm).d)
    for (let w = 0; w < nB * per; w++) {
      const m = toSceneModel(office(nB, per, i => (i === w ? 'waiting' : 'working')), { nowMs: 1e12 })
      const L = layoutScene(m)
      assert.equal(L.W, L0.W)
      const sprites = spriteBoxes(L, { art: true, marker: false })
      const bas = new Map(boardAnchors(L).map(b => [b.slug, b]))
      // the placer as the page calls it (src/ui/OfficeScene.jsx): the island's spots and the room's furniture
      const islands = L.pods.map(p => ({ key: p.b.slug, sizes: [{ w: 96, h: 20, mode: 'full' }, { w: 54, h: 20, mode: 'short' }, { w: 15, h: 15, mode: 'dot' }], spots: islandSpots(bas.get(p.b.slug)) }))
      const solids = solidRects(L)
      for (const Sc of [1, 1.25, 1.5, 2, 3]) {
        scenes++
        const res = placeLabels({ agents: m.agents.map(a => ({ name: a.name, w: 64, h: 18, state: a.state })), islands, sprites, frac, solids, S: Sc, size: { w: L.W * Sc, h: L.H * Sc } })
        const bad = onCharacters(res.placed.filter(p => p.kind === 'island'), sprites, Sc)
        assert.deepEqual(bad, [], `boards=${nB} bots=${nB * per} scale=${Sc} waiting=bot${w}`)
      }
    }
  }
  assert.ok(scenes > 300)
})

test('an island with no size is skipped and one with a negative span is placed: the placer never throws', () => {
  const m = toSceneModel(office(2, 2), { nowMs: 1e12 })
  const L = layoutScene(m)
  const base = buildBase(L, m)
  const args = { agents: [], sprites: spriteBoxes(L, { art: true }), frac: decorMap(L, base.d), S: 1, size: { w: L.W, h: L.H } }
  assert.equal(placeLabels({ ...args, islands: [{ key: 'x', sizes: [], a: [100, 100], span: 10 }] }).islands.size, 0)
  assert.equal(placeLabels({ ...args, islands: [{ key: 'x', sizes: [{ w: 20, h: 10, mode: 'dot' }], a: [100, 100], span: -5 }] }).islands.size, 1)
})

test('a state or a platform state named like a property of every object draws as an unknown one', () => {
  for (const st of ['constructor', 'toString', 'valueOf', '__proto__', 'hasOwnProperty']) {
    for (const night of [false, true]) for (const classic of [false, true]) {
      const o = { agents: [{ name: 'a', state: st, home: 'b0' }, { name: 'b', state: st, home: 'b0' }, { name: 'c', state: st, home: null }], boards: [{ slug: 'b0', counts: {} }] }
      const m = { ...toSceneModel(o, { nowMs: 1e12, night }), classic }
      assert.ok(m.agents.every(a => a.state === 'unknown'))
      const L = layoutScene(m)
      assert.doesNotThrow(() => drawScene(L, buildBase(L, m), m, 0), `${st} night=${night} classic=${classic}`)
    }
    assert.deepEqual(stateIconCells(st), stateIconCells('unknown'))
    assert.equal(labelRank({ state: st }), 4)
  }
  const o = { agents: [{ name: 'a', state: 'working', home: 'b0' }], boards: [{ slug: 'b0', counts: {} }], ops: { gateway: { state: 'running', platforms: [{ name: 'chat', state: 'constructor' }] }, crons: [] } }
  const m = toSceneModel(o, { nowMs: 1e12 })
  const L = layoutScene(m)
  assert.doesNotThrow(() => drawScene(L, buildBase(L, m), m, 0))
  // a state the office does not know yet is kept as it is (the tables fall back by themselves)
  assert.equal(toSceneModel({ agents: [{ name: 'a', state: 'pondering' }], boards: [] }, {}).agents[0].state, 'pondering')
})

test('a decor whose lists are absent draws; medals not given are drawn from the trophies', () => {
  const o = office(2, 2)
  for (const centurions of [null, undefined]) {
    const m = toSceneModel(o, { nowMs: 1e12, decor: { sober: false, centurions } })
    const L = layoutScene(m)
    assert.doesNotThrow(() => buildBase(L, m))
  }
  const frame = decor => { const m = toSceneModel(o, { nowMs: 1e12, decor }); const L = layoutScene(m); return Buffer.from(drawScene(L, buildBase(L, m), m, 0).d).toString('base64') }
  assert.notEqual(frame({ sober: false, achievements: ['chain', 'owl'] }), frame({ sober: false, achievements: [] }), 'the cabinet shows the trophies')
})

test('hand-offs between bots whose names hold a « | » are theirs; two names that differ by an emoji are two bots; a skill added in place is seen', () => {
  const boards = [{ tasks: [{ assignee: 'a|b', createdMs: 1 }, { assignee: 'c', createdMs: 2 }, { assignee: 'a|b', createdMs: 3 }] }]
  assert.deepEqual(relayWeights(boards), [['a|b', 'c', 2]])
  const two = [{ tasks: [{ assignee: 'a|b', createdMs: 1 }, { assignee: 'c', createdMs: 2 }] }, { tasks: [{ assignee: 'a', createdMs: 1 }, { assignee: 'b|c', createdMs: 2 }] }]
  assert.equal(relayWeights(two).length, 2)
  assert.notEqual(hash('🤖'), hash('🤗'))
  assert.equal(hash('bot07'), hash('bot07'))
  const a = { name: 'zed', description: '', skills: [{ name: 'x', category: '', tags: [] }] }
  const before = detectRole(a)
  a.skills.push({ name: 'docker-deploy', category: 'devops', tags: [] })
  assert.deepEqual(detectRole(a), detectRole({ ...a, skills: [...a.skills] }))
  assert.notDeepEqual(detectRole(a), before)
})

test('the season\'s object stands in the walkers\' way: the page gives the season to the room', () => {
  const m = toSceneModel(office(2, 4, () => 'idle'), { nowMs: 1e12 })
  const L = layoutScene(m)
  assert.notEqual(geometrySig(L, 'xmas'), geometrySig(L, null))
  const out = roomStep(null, { agents: m.agents, layout: L, nowMs: 1_800_000_000_000, season: 'xmas' })
  assert.equal(out.state.sig, geometrySig(L, 'xmas'))
  assert.match(read('src/ui/OfficeScene.jsx'), /roomStep\(r\.state, \{[^}]*season: cur\.model\.decor\?\.season \|\| null/)
})

/* ---------- the page (read as text: React and the SDK are the host's) ---------- */

test('an island label of the scene filters its project: the scene is given the page\'s handler', () => {
  const page = read('src/ui/OfficePage.jsx')
  const scene = page.slice(page.indexOf('<OfficeScene'), page.indexOf('/>', page.indexOf('<OfficeScene')))
  assert.match(scene, /onProject=\{setProject\}/)
})

test('a closed campaign window holds no order host (it would hide the page\'s order bar), and no confirmation', () => {
  const src = read('src/ui/CampaignDialog.jsx')
  assert.match(src, /const progress = open && \(inFlight \|\| failed/)
  assert.match(src, /const confirmBox = open && confirming \?/)
})

test('a revision read for a bot is dropped when another bot was picked meanwhile', () => {
  const src = read('src/ui/ReviseBox.jsx')
  const fn = src.slice(src.indexOf('const useOffer = async'), src.indexOf('const ignore'))
  assert.match(fn, /const mine2 = \+\+token\.current[\s\S]*await actions\.readDraft\('revise', did\)\s*\n\s*if \(mine2 !== token\.current\) return/)
})

test('a second click on an answer while an order is out asks nothing; a failed re-read keeps the settings on screen; a save cancels the read still out', () => {
  assert.match(read('src/ui/Approvals.jsx'), /onClick=\{\(\) => \{ if \(!busy\) orders\.requestApproval\(req, c\) \}\}/)
  assert.match(read('src/ui/SettingsFormLlm.jsx'), /if \(query\.isError && !state\) return/)
  assert.match(read('src/ui/SettingsFormNotify.jsx'), /if \(query\.isError && !state\) return/)
  assert.match(read('src/data/notify.js'), /cancelQueries\?\.\(\{ queryKey: NOTIFY_KEY \}\)[\s\S]{0,160}rest\('\/notify', \{ method: 'POST'/)
  assert.match(read('src/data/llm.js'), /cancelQueries\?\.\(\{ queryKey: LLM_KEY \}\)[\s\S]{0,160}rest\('\/llm\/settings', \{ method: 'POST'/)
})

test('the postcard button is not offered while the scene is not on the page (a narrow pane on a panel view)', () => {
  assert.match(read('src/ui/OfficePage.jsx'), /onPostcard=\{narrow && panelOpen \? null : postcard\}/)
  assert.match(read('src/ui/GameBar.jsx'), /\{onPostcard \? \(/)
})
