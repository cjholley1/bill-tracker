import { useEffect } from 'react'

// Recharts measures label text in a hidden span it adds to the page body
// (id recharts_measurement_span) and leaves there after the chart is gone. A
// screen with charts takes it away when it goes; Recharts adds it again the
// next time a chart measures, and keeps its measurements meanwhile.
export const MEASURE_SPAN_ID = 'recharts_measurement_span'

export function dropChartMeasure(doc = globalThis.document) {
  doc?.getElementById(MEASURE_SPAN_ID)?.remove()
}

// For a screen with charts: on leaving it, the measuring span goes too.
export function useDropChartMeasure() {
  useEffect(() => () => dropChartMeasure(), [])
}
