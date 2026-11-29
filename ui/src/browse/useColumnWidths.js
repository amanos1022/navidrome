import { useCallback, useEffect, useState } from 'react'
import {
  browseWidthsKey,
  getStoredWidths,
  setStoredWidths,
} from './trackColumns'

/**
 * The column widths the user set by dragging, remembered per list like the visible columns are.
 * Returns the widths (by column source), a setter that merges new ones in, and a reset that
 * forgets one column's width, or all of them when called without a source.
 */
export const useColumnWidths = (storageKey = browseWidthsKey) => {
  const [widths, setWidths] = useState(() => getStoredWidths(storageKey))

  useEffect(() => setStoredWidths(widths, storageKey), [widths, storageKey])

  const resize = useCallback(
    (changes) => setWidths((prev) => ({ ...prev, ...changes })),
    [],
  )

  const reset = useCallback(
    (source) =>
      setWidths((prev) => {
        if (source === undefined) return {}
        const { [source]: _dropped, ...rest } = prev
        return rest
      }),
    [],
  )

  return [widths, resize, reset]
}
