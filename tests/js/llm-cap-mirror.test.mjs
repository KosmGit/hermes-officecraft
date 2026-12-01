import assert from 'node:assert/strict'
import { test } from 'node:test'

import { capReached, featureState } from '../../src/core/llm.js'

/* The agent half guards a call on the default route with the largest last cost of ANY function, not that of the function called.
   The page must say « cap » for the same snapshot, or it offers a call the server refuses. */
const state = ({ usd, capUsd = 1, unpriced = 0, callCap = 300, costs = {} }) => ({
  spend: { usd, unpriced },
  settings: { capUsd, callCap, features: { decor: true, revise: true } },
  features: ['decor', 'revise'],
  costs: Object.fromEntries(['decor', 'revise', 'recruit'].map(f => [f, { lastUsd: costs[f] ?? null, status: null }]))
})

test('the cap is reached when another function last cost enough to pass it', () => {
  const s = state({ usd: 0.6, costs: { decor: 0.6 } })
  assert.equal(capReached(s, 'revise'), 'usd')
  assert.equal(featureState(s, 'revise'), 'cap')
  assert.equal(capReached(s, 'decor'), 'usd')
})

test('the largest known last cost counts, unknown ones count for nothing', () => {
  assert.equal(capReached(state({ usd: 0.5, costs: { decor: 0.1, recruit: 0.6 } }), 'revise'), 'usd')
  assert.equal(capReached(state({ usd: 0.5, costs: { decor: 0.4 } }), 'revise'), null)
  assert.equal(capReached(state({ usd: 0.5 }), 'revise'), null)
  assert.equal(capReached(state({ usd: 1 }), 'revise'), 'usd')
  assert.equal(capReached(state({ usd: 0, unpriced: 300 }), 'revise'), 'calls')
})
