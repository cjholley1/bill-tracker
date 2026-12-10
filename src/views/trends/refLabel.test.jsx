// A yardstick line's label stays inside its chart: the label that sits above its line goes just
// below it when the line is at the very top of the chart, as on a scale that runs far below zero,
// and a label below its line goes below the chart's other yardstick line too when that line would
// run through its text. Drawn with recharts itself, to markup. Made-up figures only.
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LineChart, Line, YAxis, XAxis, ReferenceLine, Customized } from 'recharts'
import { refLabel, fitPosition, clearBelow, KeptInLabel, Yardsticks, ABOVE, BELOW, BELOW_RIGHT, ROOM_ABOVE, TEXT_FROM_BELOW, REACH_BELOW, GOOD, BAD } from './parts'

// The Share of income kept chart's own shape: a top of at least 20¢, lines at 15¢ and 10¢.
const keptDomain = [(d) => Math.min(0, d), (d) => Math.max(20, d)]
// Drawn as the app draws them (Yardsticks, in a Customized element), or with `before` as 256e6e2 did:
// two plain ReferenceLines, whose labels are not handed the chart's scale.
const draw = (values, { domain = keptDomain, lower = 10, before = false } = {}) => renderToStaticMarkup(
  <LineChart width={330} height={160} data={values.map((value, i) => ({ label: `M${i}`, value }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
    <XAxis dataKey="label" />
    <YAxis domain={domain} allowDecimals={false} />
    {before ? [
      <ReferenceLine key="a" y={15} label={refLabel('15¢ on track', ABOVE)} />,
      <ReferenceLine key="b" y={lower} label={refLabel(`${lower}¢`, BELOW)} />,
    ] : <Customized component={<Yardsticks lines={[{ y: 15, text: '15¢ on track', position: ABOVE }, { y: lower, text: `${lower}¢`, position: BELOW }]} />} />}
    <Line dataKey="value" isAnimationActive={false} />
  </LineChart>,
)
// Where a label's text sits, from its anchor (Label puts the text 5 px under the y it is given):
// the y it hangs from, and what each other line does to it.
const hangsFrom = (y) => y.baseline - 5
const through = (label, lines) => lines.filter((l) => l - hangsFrom(label) > TEXT_FROM_BELOW && l - hangsFrom(label) < REACH_BELOW)
// Each yardstick line's height and its label's baseline and anchor, in the svg's own pixels.
const yardsticks = (html) => [...html.matchAll(/<g class="recharts-layer recharts-reference-line">(.*?)<\/g>/g)].map(([, g]) => ({
  line: Number(g.match(/<line[^>]* y1="([\d.-]+)"/)[1]),
  text: g.match(/<tspan[^>]*>([^<]*)<\/tspan>/)[1],
  baseline: Number(g.match(/<text[^>]* y="([\d.-]+)"/)[1]),
  anchor: g.match(/<text[^>]* text-anchor="(\w+)"/)[1],
}))

describe('a yardstick label kept inside its chart', () => {
  it('only a label above its line, and only with less than 15 px over the line, goes below it, at the right', () => {
    expect(ROOM_ABOVE).toBe(15)
    // lines measured in Chrome: 8, 10.79 and 14.22 px from the top cut the label (by 7, 4.2 and 0.8 px)
    expect([0, 8, 10.79, 14.22, 14.99].map((y) => fitPosition(ABOVE, y))).toEqual(Array(5).fill(BELOW_RIGHT))
    expect([15, 24, 79].map((y) => fitPosition(ABOVE, y))).toEqual([ABOVE, ABOVE, ABOVE])
    // a label already below its line stays where it is, wherever the line is
    expect([0, 8, 24].map((y) => fitPosition(BELOW, y))).toEqual([BELOW, BELOW, BELOW])
    expect(BELOW_RIGHT).toBe('insideTopRight')
  })
  it('every yardstick label is drawn through it, with its words and colour unchanged', () => {
    const l = refLabel('15¢ on track', ABOVE)
    expect(l).toEqual({ value: '15¢ on track', position: ABOVE, others: [], fill: '#cbd5e1', fontSize: 11, content: KeptInLabel })
    const top = KeptInLabel({ ...l, viewBox: { x: 40, y: 8, width: 280, height: 0 } })
    const lower = KeptInLabel({ ...l, viewBox: { x: 40, y: 60, width: 280, height: 0 } })
    expect([top.props.position, lower.props.position]).toEqual([BELOW_RIGHT, ABOVE])
    expect([top.props.value, top.props.fill, top.props.fontSize, top.props.content]).toEqual(['15¢ on track', '#cbd5e1', 11, undefined])
  })
  it('at the top of a scale that runs far below zero, "on track" is drawn under its line; on an ordinary scale, over it', () => {
    const [onTrack, watch] = yardsticks(draw([-2000000, -1900000, -2100000]))
    expect(onTrack.text).toBe('15¢ on track')
    expect(onTrack.line).toBeLessThan(ROOM_ABOVE)
    expect(onTrack.baseline).toBeGreaterThan(onTrack.line)   // below its line
    expect(onTrack.anchor).toBe('end')                          // still at the right
    expect([watch.text, watch.anchor]).toEqual(['10¢', 'start'])
    expect(watch.baseline).toBeGreaterThan(watch.line)
    const [ordinary] = yardsticks(draw([5, 25, 30]))
    expect(ordinary.line).toBeGreaterThanOrEqual(ROOM_ABOVE)
    expect(ordinary.baseline).toBeLessThan(ordinary.line)     // above its line, as before
    expect(ordinary.anchor).toBe('end')
  })
})

describe('no other yardstick line through a label', () => {
  it('a label below its line goes below any other line running through its text (2.8 to 16 px under its line), and past the next the same way', () => {
    expect([TEXT_FROM_BELOW, REACH_BELOW]).toEqual([2.8, 16])
    expect(clearBelow(9.2, [])).toBe(9.2)
    // measured in Chrome: Cushion "6 mo on track" at 9.2 with "3 mo" at 12.9; Share kept "15¢" at 13.6 with "10¢" at 19.2
    expect(clearBelow(9.2, [12.9])).toBe(12.9)
    expect(clearBelow(13.6, [19.2])).toBe(19.2)
    expect(clearBelow(10, [12.81])).toBe(12.81)
    expect(clearBelow(10, [25.99])).toBe(25.99)
    // clear of the text already: the same height, the 2.8 px between line and text, 16 px or more below, or above
    expect(clearBelow(13.6, [13.6])).toBe(13.6)
    expect(clearBelow(8.05, [8.1])).toBe(8.05)
    expect(clearBelow(10, [12.79])).toBe(10)
    expect(clearBelow(0, [2.8])).toBe(0)                      // exactly at the top of the text: clear
    expect(clearBelow(10, [26, 40])).toBe(10)
    expect(clearBelow(10, [4, 0])).toBe(10)
    expect(clearBelow(10, [30, 20])).toBe(30)                  // under 20, then 30 runs through: under 30
    expect(clearBelow(10, [NaN, undefined, 14])).toBe(14)      // a line with no place on the scale is passed over
  })
  it("only a label below its line moves, only when the chart's scale is handed to it, and only its height", () => {
    const l = refLabel('6 mo on track', ABOVE, [3])
    const scale = (v) => ({ 6: 9.2, 3: 12.9 })[v]
    const viewBox = { x: 40, y: 9.2, width: 280, height: 0 }
    const moved = KeptInLabel({ ...l, viewBox, yScale: scale })
    expect(moved.props.position).toBe(BELOW_RIGHT)
    expect(moved.props.viewBox).toEqual({ x: 40, y: 12.9, width: 280, height: 0 })
    expect([moved.props.value, moved.props.others, moved.props.yScale]).toEqual(['6 mo on track', undefined, undefined])
    expect(KeptInLabel({ ...l, viewBox }).props.viewBox).toBe(viewBox)                     // no scale: where it was
    const above = { x: 40, y: 60, width: 280, height: 0 }
    expect(KeptInLabel({ ...l, viewBox: above, yScale: () => 66 }).props.viewBox).toBe(above) // above its line: never moved
    const lower = { x: 40, y: 12.9, width: 280, height: 0 }
    expect(KeptInLabel({ ...refLabel('3 mo', BELOW, [6]), viewBox: lower, yScale: scale }).props.viewBox).toBe(lower)
  })
  it('drawn far below zero, "15¢ on track" hangs under the 10¢ line, so neither line runs through it; as 256e6e2 drew it, the 10¢ line did', () => {
    const values = [-150, -100, -120]
    const [onTrack, watch] = yardsticks(draw(values))
    expect(onTrack.line).toBeLessThan(ROOM_ABOVE)
    expect(watch.line - onTrack.line).toBeGreaterThan(TEXT_FROM_BELOW)
    expect(watch.line - onTrack.line).toBeLessThan(REACH_BELOW)
    expect(hangsFrom(onTrack)).toBeCloseTo(watch.line, 9)
    expect([onTrack.anchor, watch.anchor]).toEqual(['end', 'start'])  // the two still at opposite sides
    expect(through(onTrack, [onTrack.line, watch.line])).toEqual([])
    expect(through(watch, [onTrack.line, watch.line])).toEqual([])
    const [before] = yardsticks(draw(values, { before: true }))
    expect(hangsFrom(before)).toBeCloseTo(before.line, 9)
    expect(through(before, [watch.line])).toEqual([watch.line])
  })
  it('a label whose text no other line runs through stays where 256e6e2 drew it', () => {
    // "15¢" under its line at the top of a -70 to 20 scale, with a 0¢ line 20 px below it
    const [onTrack, zero] = yardsticks(draw([-60, -50], { domain: [-70, 20], lower: 0 }))
    expect(onTrack.line).toBeLessThan(ROOM_ABOVE)
    expect(zero.line - onTrack.line).toBeGreaterThanOrEqual(REACH_BELOW)
    expect(hangsFrom(onTrack)).toBeCloseTo(onTrack.line, 9)
    // a scale so deep the 15¢ and 10¢ lines are drawn under 2.8 px apart: the 10¢ line runs above the text
    const [deep, deepWatch] = yardsticks(draw([-2000000, -1900000, -2100000]))
    expect(deepWatch.line - deep.line).toBeLessThan(TEXT_FROM_BELOW)
    expect(hangsFrom(deep)).toBeCloseTo(deep.line, 9)
    for (const [values, opts] of [[[5, 25, 30]], [[-60, -50], { domain: [-70, 20], lower: 0 }], [[-2, 3, 12]], [[-2000000, -1900000]]]) {
      const now = yardsticks(draw(values, opts)), then = yardsticks(draw(values, { ...opts, before: true }))
      expect(now).toEqual(then)
    }
  })
})

describe('how a yardstick line looks', () => {
  // Drawn by recharts itself through Yardsticks, as Health and the Long view draw them: each line in
  // the colour it is given, dashed 4 on 3 off. recharts' own default for a line with no colour is a
  // grey (#ccc), so a colour left out shows here as that grey.
  const looks = (html) => [...html.matchAll(/<g class="recharts-layer recharts-reference-line">(.*?)<\/g>/g)].map(([, g]) => {
    const line = g.match(/<line [^>]*>/)[0]
    const attr = (name) => line.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? null
    return { text: g.match(/<tspan[^>]*>([^<]*)<\/tspan>/)[1], stroke: attr('stroke'), dash: attr('stroke-dasharray') }
  })
  const drawn = (lines) => renderToStaticMarkup(
    <LineChart width={330} height={160} data={[{ label: 'M0', value: 12 }, { label: 'M1', value: 18 }]} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
      <XAxis dataKey="label" />
      <YAxis domain={keptDomain} allowDecimals={false} />
      <Customized component={<Yardsticks lines={lines} />} />
      <Line dataKey="value" isAnimationActive={false} />
    </LineChart>,
  )
  it('each line is drawn in the colour it is given, dashed "4 3"', () => {
    expect([GOOD, BAD]).toEqual(['#34d399', '#f87171'])
    expect(looks(drawn([
      { y: 15, stroke: GOOD, text: '15¢ on track', position: ABOVE },
      { y: 10, stroke: BAD, text: '10¢', position: BELOW },
    ]))).toEqual([
      { text: '15¢ on track', stroke: '#34d399', dash: '4 3' },
      { text: '10¢', stroke: '#f87171', dash: '4 3' },
    ])
  })
  it('the colour is the one given, whatever it is: no line falls back to a colour of its own', () => {
    const got = looks(drawn([{ y: 15, stroke: '#123456', text: 'a', position: ABOVE }, { y: 5, stroke: '#abcdef', text: 'b', position: BELOW }]))
    expect(got.map((l) => l.stroke)).toEqual(['#123456', '#abcdef'])
    expect(got.map((l) => l.dash)).toEqual(['4 3', '4 3'])
  })
})
