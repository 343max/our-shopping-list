import { useMemo } from 'react'
import { TapGestureRecognizer } from 'nitro-ui-renderer'

/** Keeps a tap recognizer for the given callback, refreshed whenever the callback changes. */
export function useTap(onTap: () => void) {
  return useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = onTap
    return [gesture]
  }, [onTap])
}
