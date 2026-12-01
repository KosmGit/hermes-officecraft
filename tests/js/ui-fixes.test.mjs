// UI fixes: the « on time » streak, the kept revision, the drawer's Escape, the incomplete card in the review. Each test failed before its fix.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { computeGame } from '../../src/core/game.js'
import { toHistory } from '../../src/core/history.js'
import { answerOfError } from '../../src/core/llm.js'
import * as Review from '../../src/core/llmReview.js'
const { cardbodyBody, lintBody } = Review
const cardGaps = (...a) => Review.cardGaps(...a)
const lintGaps = (...a) => Review.lintGaps(...a)
import { refusalOf } from '../../src/core/llmAssist.js'
import { drawerKeyCloses } from '../../src/core/page.js'
import { messages } from '../../src/i18n/index.js'

const read = f => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')

/* ---------- 1. on time ---------- */
test('ontime: runs without a card id never count as a retry (a board that sends none keeps its series)', () => {
  const T0 = 1_780_000_000
  const old = Array.from({ length: 12 }, (_, i) => ({ profile: 'a', outcome: 'completed', startedAt: T0 + i * 100, endedAt: T0 + i * 100 + 50 }))
  const neu = [{ profile: 'a', outcome: 'completed', startedAt: T0 + 2000, endedAt: T0 + 2050, task: 't1' }]
  const h = toHistory({ ok: true, profiles: [{ name: 'a' }], boards: [{ slug: 'old', runs: old, events: [] }, { slug: 'new', runs: neu, events: [] }] })
  const g = computeGame(h, { mode: 'full', boards: [], agents: [{ name: 'a' }] }, (T0 + 3000) * 1000)
  const a = g.achievements.find(x => x.id === 'ontime')
  assert.equal(a.value, 13)   // 13 clean runs; the card ids of the other board do not make the 12 of this one retries
  assert.equal(a.unlocked, true)
})
test('ontime: a card that runs twice still breaks the series when it has an id', () => {
  const T0 = 1_780_000_000
  const runs = Array.from({ length: 10 }, (_, i) => ({ profile: 'a', outcome: 'completed', startedAt: T0 + i * 100, endedAt: T0 + i * 100 + 50, task: i === 6 ? 't2' : `t${i}` }))
  const h = toHistory({ ok: true, profiles: [{ name: 'a' }], boards: [{ slug: 'b', runs, events: [] }] })
  const g = computeGame(h, { mode: 'full', boards: [], agents: [{ name: 'a' }] }, (T0 + 3000) * 1000)
  assert.equal(g.achievements.find(x => x.id === 'ontime').unlocked, false)
})

/* ---------- 2. the revision stays kept ---------- */
test('the revision is kept by the agent half until Apply or Ignore, never forgotten on display', () => {
  const src = read('src/ui/ReviseBox.jsx')
  const show = src.slice(src.indexOf('const show = '), src.indexOf('const ask = async'))
  const kept = show.split('\n').filter(l => !l.includes('if (!m.ok)') && !l.trim().startsWith('//'))
  assert.equal(kept.some(l => l.includes('forgetDraft')), false, 'a revision that is shown is not forgotten')
  const ignore = src.slice(src.indexOf('const ignore = '), src.indexOf('const apply = '))
  assert.match(ignore, /forgetDraft\('revise', rev\.id\)/, 'Ignore forgets it')
  const done = src.slice(src.indexOf('// the order has left and was done'), src.indexOf('// another bot picked'))
  // the forgetting of a done order lives in the always-mounted page (core/reviseDraft.js, tests/js/revise-draft.test.mjs); the row only resets itself
  assert.doesNotMatch(done, /forgetDraft/, 'the row does not forget it a second time')
  assert.match(read('src/ui/OfficePage.jsx'), /reviseDraftToForget\(outcome, /, 'the page forgets it, mounted tab or not')
})

/* ---------- 3. the drawer's Escape ---------- */
test('drawerKeyCloses follows the dialogs: no composition, no modifier, nothing already handled', () => {
  const st = { narrow: true, drawerOpen: true }
  const esc = (o = {}) => ({ key: 'Escape', ctrlKey: false, altKey: false, metaKey: false, isComposing: false, defaultPrevented: false, ...o })
  assert.equal(drawerKeyCloses(st, esc()), true)
  assert.equal(drawerKeyCloses(st, esc({ isComposing: true })), false)
  assert.equal(drawerKeyCloses(st, esc({ ctrlKey: true })), false)
  assert.equal(drawerKeyCloses(st, esc({ defaultPrevented: true })), false)
  assert.equal(drawerKeyCloses(st, esc({ key: 'Enter' })), false)
  assert.equal(drawerKeyCloses({ narrow: false, drawerOpen: true }, esc()), false)
  assert.equal(drawerKeyCloses({ narrow: true, drawerOpen: false }, esc()), false)
})
test('the page hands the whole key event to the drawer rule', () => {
  assert.match(read('src/ui/OfficePage.jsx'), /drawerKeyCloses\(\{ narrow, drawerOpen \}, e\)/)
})

/* ---------- 4. an incomplete card ---------- */
const card = (o = {}) => ({ id: 'k1', kind: 'card', phase: 0, title: 'T', who: 'dev', model: '', provider: '', body: '', parents: ['G0'], workspace: 'scratch', maxRuntime: 0, ...o })
const guard = { id: 'G0', kind: 'guard', phase: 0, parents: [] }
const draft = (...cards) => ({ cards: [guard, ...cards], phases: [{ name: 'p' }] })
test('cardGaps / lintGaps say what is missing, in the order the editor shows it', () => {
  assert.deepEqual(cardGaps(card(), 'goal'), [])
  assert.deepEqual(cardGaps(card({ title: '  ' }), 'goal'), ['title'])
  assert.deepEqual(cardGaps(card({ who: '' }), 'goal'), ['who'])
  assert.deepEqual(cardGaps(card(), ' '), ['goal'])
  assert.deepEqual(cardGaps(card({ title: '', who: '' }), 'goal'), ['title', 'who'])
  assert.deepEqual(lintGaps(draft(card())), [])
  assert.deepEqual(lintGaps(draft(card(), card({ id: 'k2', title: '' }), card({ id: 'k3', who: '' }))), ['title', 'who'])
})
test('a blank card is refused on the spot by the editor, in three languages', () => {
  const src = read('src/ui/CampaignAssist.jsx')
  assert.match(src, /cardGaps\(card, d\.goal\)/)
  assert.match(src, /lintGaps\(d\)/)
  for (const l of ['en', 'fr', 'es']) {
    const m = messages[l].llm
    for (const k of ['title', 'who', 'goal']) assert.ok(m.body.err[`need_${k}`], `${l} body.err.need_${k}`)
    for (const k of ['title', 'who']) assert.ok(m.lint.err?.[`need_${k}`], `${l} lint.err.need_${k}`)
  }
})
test('400, 413 and 422 have their own reason, apart from « unreachable »', () => {
  const e = (status, body = '{}') => answerOfError(new Error(`${status}: ${body}`)).reason
  assert.equal(e(400), 'bad_request')
  assert.equal(e(413), 'too_large')
  assert.equal(e(422, '{"detail":[]}'), 'rejected')
  assert.equal(e(409), 'busy')
  assert.equal(e(500), 'unreachable')
  assert.equal(answerOfError(Object.assign(new Error('x'), { status: 422 })).reason, 'rejected')
  assert.equal(answerOfError(new Error('network')).reason, 'unreachable')
  for (const code of ['bad_request', 'too_large', 'rejected']) {
    assert.equal(refusalOf({ answer: { reason: code } }).code, code)
    assert.equal(refusalOf({ answer: { reason: code } }).calls, 0, 'nothing was paid')
    for (const l of ['en', 'fr', 'es']) {
      assert.ok(messages[l].llm.ref[code], `${l} llm.ref.${code}`)
      assert.ok(messages[l].llm.reason[code], `${l} llm.reason.${code}`)
    }
  }
})
test('the 2000-character cut never splits an emoji, and neither do the other cuts', () => {
  const lone = s => [...s].some(c => c.length === 1 && c.charCodeAt(0) >= 0xd800 && c.charCodeAt(0) <= 0xdfff)
  const body = 'a'.repeat(1999) + '😀 more text'
  const sent = lintBody('11111111-1111-4111-8111-111111111111', draft(card({ body })), 'en', {}).cards[0].body
  assert.equal(lone(sent), false)
  assert.equal([...sent].length, 2000)
  const cb = cardbodyBody('11111111-1111-4111-8111-111111111111', 'g'.repeat(119) + '😀', card({ title: 't'.repeat(119) + '😀', body: 'b'.repeat(7999) + '😀x' }), 'en')
  assert.equal(lone(cb.goal) || lone(cb.card.title) || lone(cb.card.body), false)
  assert.equal([...cb.card.body].length, 8000)
})
