import { beforeEach, describe, it, expect } from 'vitest'
import {
  compareBy,
  getStoredWidths,
  layoutColumns,
  setStoredWidths,
  toggleColumn,
  trackColumns,
} from './trackColumns'

const sorted = (tracks, field, order) =>
  [...tracks].sort(compareBy(field, order)).map((t) => t.title)

describe('compareBy', () => {
  const tracks = [
    { title: 'b', trackNumber: 2, genres: [{ name: 'Rock' }] },
    { title: 'A', trackNumber: 10, genres: [{ name: 'Ambient' }] },
    { title: 'c', trackNumber: undefined, genres: [] },
  ]

  it('compares numbers numerically, not as text', () => {
    expect(sorted(tracks, 'track_number', 'ASC')).toEqual(['b', 'A', 'c'])
  })

  it('compares text ignoring case', () => {
    expect(sorted(tracks, 'title', 'ASC')).toEqual(['A', 'b', 'c'])
    expect(sorted(tracks, 'title', 'DESC')).toEqual(['c', 'b', 'A'])
  })

  it('sorts empty values last whichever way the column is sorted', () => {
    expect(sorted(tracks, 'track_number', 'DESC').at(-1)).toBe('c')
    expect(sorted(tracks, 'genre', 'DESC').at(-1)).toBe('c')
  })

  it('sorts by what the cell shows, not by the raw field', () => {
    expect(sorted(tracks, 'genre', 'ASC')).toEqual(['A', 'b', 'c'])
  })

  it('leaves the order alone for an unknown column', () => {
    expect(sorted(tracks, 'nope', 'ASC')).toEqual(['b', 'A', 'c'])
  })
})

describe('toggleColumn', () => {
  it('adds a column in the canonical order, not where it was clicked', () => {
    expect(toggleColumn(['title', 'album'], 'artist')).toEqual([
      'title',
      'artist',
      'album',
    ])
  })

  it('removes a column that was shown', () => {
    expect(toggleColumn(['title', 'artist'], 'artist')).toEqual(['title'])
  })

  it('refuses to hide the last column', () => {
    expect(toggleColumn(['title'], 'title')).toEqual(['title'])
  })

  it('knows every column it is given', () => {
    const sources = trackColumns.map((c) => c.source)
    expect(toggleColumn(sources, 'path')).not.toContain('path')
  })
})

describe('layoutColumns', () => {
  const columns = [
    { source: 'title', width: 300 },
    { source: 'artist', width: 100 },
  ]

  it('shares the room there is in proportion to the default widths', () => {
    expect(layoutColumns(columns, {}, 800)).toEqual([600, 200])
  })

  it('never makes the list wider than the room it has', () => {
    const widths = layoutColumns(trackColumns.slice(0, 9), {}, 1001)
    const total = widths.reduce((sum, width) => sum + width, 0)
    expect(total).toBeLessThanOrEqual(1001)
    expect(total).toBeGreaterThan(1001 - 9)
  })

  it('keeps a width the user set, and shares the rest', () => {
    expect(layoutColumns(columns, { artist: 500 }, 800)).toEqual([300, 500])
  })

  it('stops shrinking at half the default width', () => {
    expect(layoutColumns(columns, {}, 100)).toEqual([150, 50])
    expect(layoutColumns(columns, { artist: 900 }, 800)).toEqual([150, 900])
  })

  it('uses the default widths until the room is known', () => {
    expect(layoutColumns(columns, {}, null)).toEqual([300, 100])
  })
})

describe('stored column widths', () => {
  beforeEach(() => localStorage.clear())

  it('are kept per list', () => {
    setStoredWidths({ title: 321 }, 'files.columnWidths')
    expect(getStoredWidths('files.columnWidths')).toEqual({ title: 321 })
    expect(getStoredWidths('browse.columnWidths')).toEqual({})
  })

  it('drop anything that is not a usable width of a known column', () => {
    localStorage.setItem(
      'browse.columnWidths',
      JSON.stringify({ title: 200, artist: 'wide', album: 3, nope: 200 }),
    )
    expect(getStoredWidths()).toEqual({ title: 200 })
  })

  it('survive a value that is not an object', () => {
    localStorage.setItem('browse.columnWidths', '[1,2]')
    expect(getStoredWidths()).toEqual({})
    localStorage.setItem('browse.columnWidths', '{oops')
    expect(getStoredWidths()).toEqual({})
  })
})
