// The filter box on Bills & Income. A bill stays when its name or category
// holds every word typed, ignoring case; a word may be found in either. Amounts
// are not searched. Dormant bills are filtered the same way.

/** The words of a filter, lower-cased; none for a blank one. */
export const filterWords = (query) => String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean)

/** Whether bill `t` holds every word in its name or category. */
export function billMatches(t, words) {
  const text = `${t.name || ''}\n${t.category || ''}`.toLowerCase()
  return words.every((w) => text.includes(w))
}

/**
 * What the line under the box says: "3 of 32 bills match", "1 of 32 bills
 * matches", or "No bill matches “85”." Null with nothing typed.
 */
export function filterSummary(query, shown, total) {
  if (!filterWords(query).length) return null
  if (!shown) return `No bill matches “${String(query).trim()}”.`
  return `${shown} of ${total} ${total === 1 ? 'bill' : 'bills'} ${shown === 1 ? 'matches' : 'match'}`
}
