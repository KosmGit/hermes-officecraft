import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SCENE_CSS } from '../../src/ui/sceneStyles.js'
import { NO_CHOICE, applyTemplate, chooseWho, draftIssues, newDraft, sameWho, templateCards, templateRows } from '../../src/core/campaign.js'
import { CAMPAIGN_CSS } from '../../src/ui/campaignStyles.js'

const src = f => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')

// ===== a resting bot: one sign only (the white "zz" drawn in the scene) =====
test('scene label: a resting bot has no sign in its dot, every other state keeps its own; the list view keeps the sign of every state', () => {
  const scene = src('src/ui/OfficeScene.jsx')
  const dots = [...scene.matchAll(/<span className="oc-dot"[^>]*>(.*?)<\/span>/g)].map(m => m[1])
  assert.equal(dots.length, 2, 'the scene label and the list-view row')
  assert.match(dots[0], /agent\.state === 'idle' \? null : <StateIcon state=\{agent\.state\} \/>/, 'the scene label: no sign when idle')
  assert.equal(dots[1], '<StateIcon state={agent.state} />', 'the list view: the sign is the only form of the state')
  assert.match(src('src/ui/sceneStyles.js'), /\.oc-dot:empty\{display:none\}/)
  assert.match(SCENE_CSS, /\.oc-dense \.oc-station:not\(\[aria-pressed="true"\]\) \.oc-chip > \.oc-dot:empty/, 'a folded label is its dot alone: a small plain dot')
})

test('scene label: a selected resting bot shows its full label with no empty dot before the face (every rule that shows an empty dot spares the selected label)', () => {
  const rules = [...SCENE_CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, , body]) => /display:inline-flex/.test(body))
  const shown = rules.flatMap(([, sel]) => sel.split(',').map(s => s.trim())).filter(s => /\.oc-dot:empty$/.test(s))
  assert.ok(shown.length >= 2, 'the dense and the folded labels show the empty dot')
  for (const s of shown) assert.match(s, /:not\(\[aria-pressed="true"\]\)/, s)
})

test('scene label: the accessible name still says « at rest » in words, the sign never carried it', () => {
  const scene = src('src/ui/OfficeScene.jsx')
  assert.match(scene, /aria-hidden="true">\{agent\.state === 'idle'/, 'the dot is decorative')
  assert.match(scene, /aria-label=\{f\.label\}/)
})

// ===== the model of each card, one name =====
import { buildOffice } from '../../src/core/office.js'
import { cardModel } from '../../src/core/models.js'
import { inspectorOf } from '../../src/core/panel.js'
import { messages } from '../../src/i18n/index.js'
import { PAGE_CSS } from '../../src/ui/pageStyles.js'

const NOW = 1_800_000_000_000
const sec = ms => Math.round(ms / 1000)
const task = (id, title, startedAgoMin, extra = {}) => ({ id, title, status: 'running', createdAt: sec(NOW) - 7200, startedAt: sec(NOW) - startedAgoMin * 60, heartbeatAt: sec(NOW) - 30, ...extra })
const bot = (tasks, desk = {}) => buildOffice([{ name: 'alpha', label: 'alpha', state: 'working', model: 'example/model-fast', provider: 'example', ...desk }], { ok: true, boards: [{ slug: 'website', tasks: tasks.map(t => ({ ...t, assignee: 'alpha' })) }] }, NOW).agents[0]

test('the sheet names the model of the card: what the card imposes, alone', () => {
  const i = inspectorOf(bot([task('t1', 'A1 — Job', 10, { modelOverride: 'example/model-large' })]), { nowMs: NOW })
  assert.equal(i.model, 'example/model-large')
})

test('the sheet names the model of the card: without an imposed model, the bot default, alone', () => {
  assert.equal(inspectorOf(bot([task('t1', 'A1 — Job', 10)]), { nowMs: NOW }).model, 'example/model-fast')
  // a card that names the very default is the same fact, said the same way
  assert.equal(inspectorOf(bot([task('t1', 'A1 — Job', 10, { modelOverride: 'example/model-fast' })]), { nowMs: NOW }).model, 'example/model-fast')
  // a provider alone changes no model name
  assert.equal(inspectorOf(bot([task('t1', 'A1 — Job', 10, { providerOverride: 'other' })]), { nowMs: NOW }).model, 'example/model-fast')
})

test('the sheet names the model of the card: no card in progress, the bot default; an unknown default is empty (the page prints « — »), never a guess', () => {
  const idle = buildOffice([{ name: 'alpha', label: 'alpha', state: 'idle', model: 'example/model-fast', provider: 'example' }], { ok: true, boards: [{ slug: 'website', tasks: [] }] }, NOW).agents[0]
  assert.equal(inspectorOf(idle, { nowMs: NOW }).model, 'example/model-fast')
  assert.equal(inspectorOf(bot([task('t1', 'A1 — Job', 10)], { model: '', provider: '' }), { nowMs: NOW }).model, '')
  assert.equal(inspectorOf(bot([task('t1', 'A1 — Job', 10)], { model: '   ', provider: 'example' }), { nowMs: NOW }).model, '', 'a provider is not a model name')
  assert.equal(cardModel(null, null), '')
  assert.equal(cardModel({ modelOverride: ' example/model-large ' }, { model: '' }), 'example/model-large')
  // the worker's last session model, when /history knows it, is not a fact of the card
  assert.equal(inspectorOf({ ...bot([task('t1', 'A1 — Job', 10)]), workerModel: 'example/model-xl' }, { nowMs: NOW }).model, 'example/model-fast')
})

test('the sheet names the model of the card: several running cards, one name per card, and the field is the main card\'s', () => {
  const i = inspectorOf(bot([
    task('t1', 'A1 — Old job', 50, { modelOverride: 'example/model-large' }),
    task('t2', 'A2 — Newer job', 20),
    task('t3', 'A3 — Newest job', 5, { modelOverride: 'example/model-xl' })
  ]), { nowMs: NOW })
  assert.deepEqual(i.cards.map(c => [c.code, c.model]), [['A1', 'example/model-large'], ['A2', 'example/model-fast'], ['A3', 'example/model-xl']])
  assert.equal(i.model, 'example/model-large', 'the card started first is the main one')
  assert.ok(i.cards.every(c => !('pin' in c)) && !('cardCode' in i), 'no « imposed » mark left in the facts of the sheet')
})

test('the sheet draws the model as plain mono text: no pin mark, no « imposed by », no default line, no « really used »; whole, it wraps', () => {
  const tab = src('src/ui/AgentTab.jsx')
  assert.doesNotMatch(tab, /PixelBadge|modelLines|modelOf|insp\.model(Imposed|Card|Default|Actual)|data-pin/, 'nothing of the old presentation is left in the sheet')
  assert.match(tab, /<dd data-insp-model><span className="ux-mono ux-mv">\{i\.model \|\| '—'\}<\/span><\/dd>/)
  assert.match(tab, /<small className="ux-mono ux-mv" data-insp-card-model>\{c\.model \|\| '—'\}<\/small>/)
  assert.match(PAGE_CSS, /\.ux-mv\{overflow-wrap:anywhere\}/)
  assert.doesNotMatch(PAGE_CSS, /\.ux-mi\{/)
  assert.equal(src('src/core/panel.js').includes('export function modelLines'), false)
})

test('the strings of the old model block are gone from the three languages', () => {
  for (const code of ['en', 'fr', 'es']) for (const k of ['modelImposed', 'modelCard', 'modelDefault', 'modelActual']) assert.equal(k in messages[code].insp, false, `${code}.insp.${k}`)
})

// ===== campaign templates: one bot per card =====
const ROSTER = ['alpha', 'beta', 'gamma', 'delta', 'epsilon']
const base = { roster: ROSTER }
const whoOf = rows => rows.map(r => r.who)

test('templateCards: a list of bots, one per card, in the order of the cards', () => {
  const made = templateCards('chain', { n: 4, who: ['delta', 'gamma', 'beta', 'alpha'] })
  assert.deepEqual(made.cards.map(c => c.who), ['delta', 'gamma', 'beta', 'alpha'], '4 cards, 4 different bots')
  const phases = templateCards('phases', { n: 2, per: 2, who: ['alpha', 'beta', 'gamma', 'delta'] })
  assert.deepEqual(phases.cards.map(c => [c.phase, c.who]), [[0, 'alpha'], [0, 'beta'], [1, 'gamma'], [1, 'delta']])
  const dr = templateCards('devreview', { n: 2, who: ['alpha', 'beta', 'gamma', 'delta'] })
  assert.deepEqual(dr.cards.map(c => c.who), ['alpha', 'beta', 'gamma', 'delta'])
  assert.equal(new Set(made.keys).size, 4, 'one key per card')
  // a short list: the cards it does not name keep their role
  assert.deepEqual(templateCards('chain', { n: 3, who: ['delta'], bots: { chain: ['alpha', 'beta'] } }).cards.map(c => c.who), ['delta', 'beta', 'alpha'])
  // without a list, the roles work as they always did
  assert.deepEqual(templateCards('audit', { n: 2, bots: { audit: ['alpha', 'beta'], synth: 'gamma' } }).cards.map(c => c.who), ['alpha', 'beta', 'gamma'])
})

test('templateRows: the start is the two roles (work / review, audits / summary) or the roster in order, round and round (phases, chain)', () => {
  assert.deepEqual(whoOf(templateRows('devreview', { ...base, n: 2 })), ['alpha', 'beta', 'alpha', 'beta'])
  assert.deepEqual(whoOf(templateRows('audit', { ...base, n: 3 })), ['alpha', 'alpha', 'alpha', 'beta'])
  assert.deepEqual(whoOf(templateRows('chain', { ...base, n: 7 })), ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'alpha', 'beta'])
  assert.deepEqual(whoOf(templateRows('phases', { ...base, n: 2, per: 2 })), ['alpha', 'beta', 'gamma', 'delta'])
  assert.deepEqual(whoOf(templateRows('chain', { roster: ['solo'], n: 3 })), ['solo', 'solo', 'solo'], 'one bot alone')
  assert.deepEqual(templateRows('chain', { ...base, n: 2 }).map(r => r.title), ['Card 1', 'Card 2'])
})

test('templateRows: a pick stays on its card when the number of cards changes; the new cards start as usual', () => {
  let choice = chooseWho(NO_CHOICE, 'c2', 'epsilon')
  assert.deepEqual(whoOf(templateRows('chain', { ...base, n: 3 }, choice)), ['alpha', 'epsilon', 'gamma'])
  assert.deepEqual(whoOf(templateRows('chain', { ...base, n: 5 }, choice)), ['alpha', 'epsilon', 'gamma', 'delta', 'epsilon'], 'more cards: the pick is kept, the new ones follow the roster')
  assert.deepEqual(whoOf(templateRows('chain', { ...base, n: 1 }, choice)), ['alpha'], 'fewer cards: the dropped card takes its pick away')
  assert.deepEqual(whoOf(templateRows('chain', { ...base, n: 3 }, choice)), ['alpha', 'epsilon', 'gamma'], 'and it is back when the card is')
  // phases: a pick follows its card (phase B, card 1) when the phases hold more cards
  choice = chooseWho(NO_CHOICE, 'p1.1', 'delta')
  const rows = templateRows('phases', { ...base, n: 2, per: 2 }, choice)
  assert.equal(rows.find(r => r.key === 'p1.1').who, 'delta')
  const wider = templateRows('phases', { ...base, n: 2, per: 3 }, choice)
  assert.equal(wider.find(r => r.key === 'p1.1').who, 'delta')
  assert.equal(wider.length, 6)
  // dev + review: the pick on a review stays on that review
  assert.deepEqual(whoOf(templateRows('devreview', { ...base, n: 3 }, chooseWho(NO_CHOICE, 'r2', 'gamma'))), ['alpha', 'beta', 'alpha', 'gamma', 'alpha', 'beta'])
  // a pick on a bot that left the roster is ignored
  assert.deepEqual(whoOf(templateRows('chain', { roster: ['alpha', 'beta'], n: 2 }, chooseWho(NO_CHOICE, 'c1', 'gone'))), ['alpha', 'beta'])
})

test('« Same bot for all »: one bot on every card, the hand-picked ones too, and it holds when the cards grow; a pick after it wins on its card', () => {
  const picked = chooseWho(chooseWho(NO_CHOICE, 'c1', 'delta'), 'c3', 'epsilon')
  const first = templateRows('chain', { ...base, n: 4 }, picked)
  const same = sameWho(first[0].who)
  assert.deepEqual(whoOf(templateRows('chain', { ...base, n: 4 }, same)), ['delta', 'delta', 'delta', 'delta'])
  assert.deepEqual(whoOf(templateRows('chain', { ...base, n: 6 }, same)), Array(6).fill('delta'))
  assert.deepEqual(whoOf(templateRows('chain', { ...base, n: 3 }, chooseWho(same, 'c2', 'beta'))), ['delta', 'beta', 'delta'])
})

test('a template with one bot per card applies to the draft and keeps the validation of the bot of each card', () => {
  const rows = templateRows('phases', { ...base, n: 2, per: 2 })
  const draft = applyTemplate({ ...newDraft({ phaseName: 'A', board: 'alpha' }), goal: 'g' }, 'phases', { n: 2, per: 2, who: whoOf(rows) }, 'replace').draft
  const work = draft.cards.filter(c => c.kind !== 'guard')
  assert.deepEqual(work.map(c => c.who), ['alpha', 'beta', 'gamma', 'delta'])
  assert.deepEqual(draftIssues(draft, { bots: ROSTER }).filter(i => i.code === 'who_unknown'), [])
  const stray = applyTemplate({ ...newDraft({ phaseName: 'A', board: 'alpha' }), goal: 'g' }, 'chain', { n: 2, who: ['alpha', 'ghost'] }, 'replace').draft
  assert.deepEqual(draftIssues(stray, { bots: ROSTER }).filter(i => i.code === 'who_unknown').length, 1, 'a bot that is not in the roster is still refused')
  // after the template, the cards are the draft's like any other: editable one by one
  assert.ok(work.every(c => typeof c.who === 'string' && 'title' in c && 'body' in c))
})

test('the templates panel: one menu per card (never one for all), « same bot for all », a list that scrolls in the panel; the three languages say it', () => {
  const dlg = src('src/ui/CampaignDialog.jsx')
  assert.match(dlg, /templateRows\(tpl, \{ n: n\[tpl\], per, roster: bots \}, mine, L\)/)
  assert.match(dlg, /rows\.map\(r => \(\s*<li key=\{r\.key\} data-tpl-card=\{r\.key\}>/)
  assert.match(dlg, /data-tpl-bot=\{r\.key\}/)
  assert.match(dlg, /data-tpl-same disabled=\{same\}/)
  assert.match(dlg, /const params = \{ n: n\[tpl\], per, who: rows\.map\(r => r\.who\) \}/)
  assert.doesNotMatch(dlg, /botSel|knobs\.map|setPick/, 'the single bot menu is gone')
  assert.match(dlg, /templatePreview\(draft, tpl, params, how, L\), \[draft, tpl, n, per, rows, how, L\]/, 'the preview follows the per-card bots')
  assert.match(CAMPAIGN_CSS, /\.oc-cgtpl \.rows\{[^}]*max-height:min\(432px,40vh\)[^}]*overflow-y:auto/)
  for (const code of ['en', 'fr', 'es']) {
    const tpl = messages[code].campaign.tpl
    for (const k of ['botDev', 'botReview', 'botAudit', 'botSynth', 'botWork', 'botChain']) assert.equal(k in tpl, false, `${code}.${k}`)
    assert.match(tpl.cards(7), /7/); assert.ok(tpl.cards(1).length > 5 && tpl.sameBot.length > 8 && tpl.botOf('Card 1').includes('Card 1'), code)
  }
})
