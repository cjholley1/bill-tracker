// Item 5: every control named in the check is a 44 px tap, and the screen is
// drawn where it was. Rendered to markup (no DOM here); the browser check in
// display-build measures the taps with elementFromPoint.
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MonthBar, AlertPills } from './MonthTop'
import { BackLink } from './BackLink'

const today = { y: 2026, m: 12, day: 6 }
const classOf = (html, re) => html.match(re)?.[1].split(' ') ?? null

describe('Month\'s top row', () => {
  const html = renderToStaticMarkup(<MonthBar y={2026} m={12} today={today} onChange={() => {}} view="sequential" setView={() => {}} />)
  it('the month title is as tall as the arrows beside it (44 px)', () => {
    expect(classOf(html, /<button class="([^"]*)"><div class="truncate/)).toContain('self-stretch')
    expect(html.match(/aria-label="(Previous|Next) month" class="h-11 w-11/g)).toHaveLength(2)
  })
  it('By date and By group: each a 44 x 45 tap, the lit square inside still 36 x 40', () => {
    for (const label of ['By date', 'By group']) {
      const cls = classOf(html, new RegExp(`aria-label="${label}" aria-pressed="(?:true|false)" class="([^"]*)"`))
      expect(cls).toEqual(expect.arrayContaining(['h-11', 'w-[45px]']))
    }
    expect(html.match(/<span aria-hidden="true" class="flex h-9 w-10 /g)).toHaveLength(2)
    expect(html).toContain('class="flex h-9 w-10 items-center justify-center rounded-lg text-base bg-emerald-500"')
  })
})

describe('the missed and needs-an-amount pills', () => {
  const html = renderToStaticMarkup(<AlertPills missed={[{ id: 'a', amount: -10 }]} missedTotal={10} onMissed={() => {}} review={[{ id: 'b' }]} onReview={() => {}} />)
  it('each is a 44 px tap holding the 36 px pill as it was drawn', () => {
    expect(html.match(/<button class="flex min-h-11 items-center"><span class="flex min-h-9 /g)).toHaveLength(2)
    // the row is pulled up and in by the 4 px each tap reaches beyond its pill
    expect(classOf(html, /^<div class="([^"]*)"/)).toEqual(expect.arrayContaining(['mt-1', '-mb-1']))
  })
})

describe('‹ Back to More', () => {
  it('its tap reaches 12 px above and below its 20 px line, over the page', () => {
    const html = renderToStaticMarkup(<BackLink to="More" onClick={() => {}} />)
    expect(html.replace(/<!-- -->/g, '')).toContain('‹ Back to More')
    expect(classOf(html, /<button class="([^"]*)"/)).toEqual(expect.arrayContaining(['relative', 'z-10', 'before:absolute', 'before:-inset-y-3']))
  })
})
