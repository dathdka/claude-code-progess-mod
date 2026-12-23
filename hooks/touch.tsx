import type { ClientModule } from 'claude-code'

/** What the layer over the painting tells the mod: what the pointer did and where, in cells with the fraction. */
export type Touch = { type: string; x: number; y: number; button: string; isMotionReduced: boolean }

/** Steps in a cell each way: a pointer that moves less than one is not told. */
const FINE = 3

/** A clear layer over the painting: it draws nothing and hands the pointer to the mod, which knows what stands where. */
const TouchLayer: ClientModule<{ columns: number; rows: number }, { place: string }> = (props, surface) => {
  const { Box } = surface.elements
  if (surface.state === undefined) {
    let place = ''
    surface.onPointer(e => {
      const x = e.fine?.x ?? e.x + 0.5
      const y = e.fine?.y ?? e.y + 0.5
      const next = `${Math.floor(x * FINE)},${Math.floor(y * FINE)}`
      if (e.type === 'move' && next === place) return
      place = e.type === 'leave' ? '' : next
      surface.post({ type: e.type, x, y, button: e.button ?? '', isMotionReduced: surface.isMotionReduced } satisfies Touch)
    })
    surface.post({ type: 'ready', x: -1, y: -1, button: '', isMotionReduced: surface.isMotionReduced } satisfies Touch)
    surface.setState({ place })
  }

  return <Box width={props.columns} height={props.rows} />
}

export default TouchLayer
