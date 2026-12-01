/**
 * Which kept « revise » draft goes with an order that has just left. An applied revision (`revise` order, not cancelled) makes the draft
 * the agent half kept for that bot useless: it is forgotten whether or not the Agent tab is mounted. A cancelled order keeps it for another try.
 * `outcome` = the order machine's outcome ({ verb, code, cancelled }), `pending` = the agent half's kept « revise » draft ({ id, target }).
 * -> the draft id to forget, or null.
 */
export function reviseDraftToForget(outcome, pending) {
  if (!outcome || outcome.verb !== 'revise' || outcome.cancelled) return null
  if (!pending || typeof pending.id !== 'string' || !pending.id) return null
  if (pending.target !== outcome.code) return null
  return pending.id
}
