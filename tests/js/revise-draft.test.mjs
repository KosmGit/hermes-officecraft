import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviseDraftToForget } from '../../src/core/reviseDraft.js'

const kept = { id: 'd1', target: 'alpha', at: 1 }

test('an applied revision forgets the kept draft of that bot', () => {
  assert.equal(reviseDraftToForget({ verb: 'revise', code: 'alpha' }, kept), 'd1')
  assert.equal(reviseDraftToForget({ verb: 'revise', code: 'alpha', cancelled: false }, kept), 'd1')
})
test('a cancelled revision keeps the draft', () => {
  assert.equal(reviseDraftToForget({ verb: 'revise', code: 'alpha', cancelled: true }, kept), null)
})
test('another bot, another verb, or no draft: nothing to forget', () => {
  assert.equal(reviseDraftToForget({ verb: 'revise', code: 'beta' }, kept), null)
  assert.equal(reviseDraftToForget({ verb: 'recruit', code: 'alpha' }, kept), null)
  assert.equal(reviseDraftToForget({ verb: 'revise', code: 'alpha' }, null), null)
  assert.equal(reviseDraftToForget(null, kept), null)
  assert.equal(reviseDraftToForget(undefined, undefined), null)
})
