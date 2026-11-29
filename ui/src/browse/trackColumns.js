import { formatBytes, formatDuration } from '../utils/formatters'

// The columns the track list can show. `sortBy` is the field sent to the API (a sort the server
// does not know is better left unsortable than silently ignored), and `numeric` right-aligns the
// cell, as a number column reads better aligned on its last digit. `width` is the column's share
// of the list until the user drags it to a size of their own (see layoutColumns).
export const trackColumns = [
  {
    source: 'trackNumber',
    label: 'trackNumber',
    sortBy: 'track_number',
    numeric: true,
    width: 56,
  },
  {
    source: 'discNumber',
    label: 'discNumber',
    sortBy: 'disc_number',
    numeric: true,
    width: 56,
  },
  { source: 'title', label: 'title', sortBy: 'title', width: 280 },
  { source: 'artist', label: 'artist', sortBy: 'artist', width: 200 },
  {
    source: 'albumArtist',
    label: 'albumArtist',
    sortBy: 'album_artist',
    width: 200,
  },
  { source: 'album', label: 'album', sortBy: 'album', width: 240 },
  {
    source: 'genre',
    label: 'genre',
    sortBy: 'genre',
    width: 150,
    // A track can carry several genres; `genre` alone would only show the first
    format: (record) =>
      record.genres?.length
        ? record.genres.map((g) => g.name).join(', ')
        : record.genre || '',
  },
  { source: 'year', label: 'year', sortBy: 'year', numeric: true, width: 68 },
  {
    source: 'duration',
    label: 'duration',
    sortBy: 'duration',
    numeric: true,
    width: 80,
    format: (record) => formatDuration(record.duration),
  },
  {
    source: 'playCount',
    label: 'playCount',
    sortBy: 'play_count',
    numeric: true,
    width: 72,
  },
  { source: 'bpm', label: 'bpm', sortBy: 'bpm', numeric: true, width: 68 },
  {
    source: 'channels',
    label: 'channels',
    sortBy: 'channels',
    numeric: true,
    width: 84,
  },
  {
    source: 'bitRate',
    label: 'bitRate',
    sortBy: 'bit_rate',
    numeric: true,
    width: 92,
    format: (record) => (record.bitRate ? `${record.bitRate} kbps` : ''),
  },
  {
    source: 'size',
    label: 'size',
    sortBy: 'size',
    numeric: true,
    width: 92,
    format: (record) => (record.size ? formatBytes(record.size) : ''),
  },
  { source: 'comment', label: 'comment', sortBy: 'comment', width: 220 },
  { source: 'path', label: 'path', sortBy: 'path', width: 360 },
]

export const defaultVisibleColumns = [
  'trackNumber',
  'title',
  'artist',
  'album',
  'genre',
  'year',
  'duration',
]

export const browseColumnsKey = 'browse.columns'
export const filesColumnsKey = 'files.columns'
export const browseWidthsKey = 'browse.columnWidths'
export const filesWidthsKey = 'files.columnWidths'

export const minColumnWidth = 40

export const getStoredColumns = (storageKey = browseColumnsKey) => {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey))
    if (!Array.isArray(stored) || stored.length === 0) {
      return defaultVisibleColumns
    }
    // Drop anything that is no longer a column, so a renamed source can't hide the whole list
    const known = stored.filter((source) =>
      trackColumns.some((c) => c.source === source),
    )
    return known.length > 0 ? known : defaultVisibleColumns
  } catch {
    return defaultVisibleColumns
  }
}

export const setStoredColumns = (columns, storageKey = browseColumnsKey) => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(columns))
  } catch {
    // Private windows and blocked site data: the choice just won't be remembered
  }
}

// The widths the user dragged columns to, by source. Columns not in it size themselves.
export const getStoredWidths = (storageKey = browseWidthsKey) => {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey))
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
      return {}
    }
    return Object.fromEntries(
      Object.entries(stored).filter(
        ([source, width]) =>
          trackColumns.some((c) => c.source === source) &&
          Number.isFinite(width) &&
          width >= minColumnWidth,
      ),
    )
  } catch {
    return {}
  }
}

export const setStoredWidths = (widths, storageKey = browseWidthsKey) => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(widths))
  } catch {
    // Private windows and blocked site data: the widths just won't be remembered
  }
}

// The width in px of each of the given columns. A column the user sized keeps that width. The
// others share what is left of `available` (the room the list has for them, or null when it is
// not known yet) in proportion to their default widths, so an untouched list always fills the
// space it has without scrolling sideways. They stop shrinking at half their default width;
// below that the list scrolls instead of squeezing every column into an ellipsis.
export const layoutColumns = (columns, userWidths, available) => {
  const sized = (column) => userWidths[column.source] !== undefined
  const fixed = columns
    .filter(sized)
    .reduce((sum, column) => sum + userWidths[column.source], 0)
  const weight = columns
    .filter((column) => !sized(column))
    .reduce((sum, column) => sum + column.width, 0)
  const scale = available && weight > 0 ? (available - fixed) / weight : 1
  return columns.map((column) =>
    sized(column)
      ? userWidths[column.source]
      : Math.floor(column.width * Math.max(scale, 0.5)),
  )
}

export const formatCell = (column, record) => {
  if (column.format) {
    return column.format(record)
  }
  const value = record[column.source]
  return value === undefined || value === null || value === 0 ? '' : value
}

// Toggling a column keeps the canonical column order, and never hides the last one: an empty
// table has nothing left to right-click on.
export const toggleColumn = (columns, source) => {
  const shown = new Set(columns)
  if (shown.has(source)) {
    shown.delete(source)
  } else {
    shown.add(source)
  }
  const next = trackColumns
    .filter((c) => shown.has(c.source))
    .map((c) => c.source)
  return next.length > 0 ? next : columns
}

// Comparator for lists sorted in the browser (the file browser loads one folder at a time, so
// there is no server-side sort to defer to). Numbers compare numerically, everything else by the
// text the cell shows, and empty values always sort last.
export const compareBy = (sortBy, order) => {
  const column = trackColumns.find((c) => c.sortBy === sortBy)
  if (!column) {
    return () => 0
  }
  const direction = order === 'DESC' ? -1 : 1
  const valueOf = (record) =>
    column.numeric
      ? (record[column.source] ?? null)
      : String(formatCell(column, record)).toLowerCase()

  return (a, b) => {
    const left = valueOf(a)
    const right = valueOf(b)
    if (left === right) return 0
    if (left === null || left === '') return 1
    if (right === null || right === '') return -1
    return (
      (column.numeric ? left - right : String(left).localeCompare(right)) *
      direction
    )
  }
}
