import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SCENE_CSS } from '../../src/ui/sceneStyles.js'

const src = f => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')

// ===== a resting bot: one sign only (the white "zz" drawn in the scene) =====
test('scene label: a resting bot has no sign in its dot, every other state keeps its own; the list view keeps the sign of every state', () => {
  const scene = src('src/ui/OfficeScene.jsx')
  const dots = [...scene.matchAll(/<span className="oc-dot"[^>]*>(.*?)<\/span>/g)].map(m => m[1])
  assert.equal(dots.length, 2, 'the scene label and the list-view row')
  assert.match(dots[0], /agent\.state === 'idle' \? null : <StateIcon state=\{agent\.state\} \/>/, 'the scene label: no sign when idle')
  assert.equal(dots[1], '<StateIcon state={agent.state} />', 'the list view: the sign is the only form of the state')
  assert.match(src('src/ui/sceneStyles.js'), /\.oc-dot:empty\{display:none\}/)
  assert.match(SCENE_CSS, /\.oc-dense \.oc-station \.oc-chip > \.oc-dot:empty/, 'a folded label is its dot alone: it keeps its size')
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
