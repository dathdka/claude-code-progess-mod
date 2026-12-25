import type { ClientModule } from 'claude-code'

/** What the ruler found: `rows` monospaced rows fit in a frame `of` rows tall. */
export type Measure = { of: number; rows: number }

/** An empty column as tall as the pane: it tells the mod how many monospaced rows the pane holds, each time that changes. */
const Ruler: ClientModule<{ of: number }, Measure> = (props, surface) => {
  const { Box } = surface.elements
  const { rows, state } = surface
  if (rows > 0 && (state?.rows !== rows || state.of !== props.of)) {
    const measure: Measure = { of: props.of, rows }
    surface.post(measure)
    surface.setState(measure)
  }

  return <Box />
}

export default Ruler
