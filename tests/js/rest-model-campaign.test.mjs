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
