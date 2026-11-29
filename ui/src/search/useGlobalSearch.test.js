import { renderHook, act } from '@testing-library/react-hooks'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { httpClient } from '../dataProvider'
import { getSelectedLibraries } from '../dataProvider/wrapperDataProvider'
import { useGlobalSearch } from './useGlobalSearch'

vi.mock('../dataProvider', () => ({ httpClient: vi.fn() }))
vi.mock('../dataProvider/wrapperDataProvider', () => ({
  getSelectedLibraries: vi.fn(() => []),
}))

const rows = (prefix, n) =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}` }))

const respondWith = (json) =>
  httpClient.mockImplementation(() => Promise.resolve({ json }))

const lastParams = () =>
  new URLSearchParams(httpClient.mock.calls.at(-1)[0].split('?')[1])

// Lets the debounce fire and the mocked response settle.
const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100)
  })
}

describe('useGlobalSearch', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    httpClient.mockReset()
    getSelectedLibraries.mockReturnValue([])
    respondWith({ artists: [], albums: [], songs: [] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not search until the query has two characters', async () => {
    const { result, rerender } = renderHook(({ q }) => useGlobalSearch(q), {
      initialProps: { q: '' },
    })
    rerender({ q: ' l ' })
    await settle()

    expect(httpClient).not.toHaveBeenCalled()
    expect(result.current.loading).toBe(false)
  })

  it('sends one request for a burst of keystrokes', async () => {
    const { rerender } = renderHook(({ q }) => useGlobalSearch(q), {
      initialProps: { q: 'le' },
    })
    rerender({ q: 'led' })
    rerender({ q: 'led z' })
    await settle()

    expect(httpClient).toHaveBeenCalledTimes(1)
    expect(lastParams().get('q')).toBe('led z')
  })

  it('asks for one extra row per type to learn whether there is more', async () => {
    respondWith({
      artists: rows('ar', 2),
      songs: rows('mf', 9),
      albums: rows('al', 5),
    })
    const { result } = renderHook(() => useGlobalSearch('led'))
    await settle()

    const params = lastParams()
    expect(params.get('artistCount')).toBe('6')
    expect(params.get('songCount')).toBe('9')
    expect(params.get('albumCount')).toBe('6')
    const { results } = result.current
    expect(results.query).toBe('led')
    expect(results.artists).toHaveLength(2)
    expect(results.songs).toHaveLength(8)
    expect(results.albums).toHaveLength(5)
    expect(results.more).toEqual({
      artist: false,
      song: true,
      album: false,
      playlist: false,
    })
  })

  it('searches playlists along with the rest', async () => {
    respondWith({ playlists: rows('pl', 5) })
    const { result } = renderHook(() => useGlobalSearch('mix'))
    await settle()

    expect(lastParams().get('playlistCount')).toBe('5')
    expect(result.current.results.playlists).toHaveLength(4)
    expect(result.current.results.more.playlist).toBe(true)
  })

  describe('with a scope', () => {
    const favouriteAlbums = { kind: 'album', flags: ['starred'] }

    it('searches only its type, narrowed by its flags', async () => {
      respondWith({ albums: rows('al', 3) })
      const { result } = renderHook(() =>
        useGlobalSearch('led', favouriteAlbums),
      )
      await settle()

      const params = lastParams()
      expect(params.get('starred')).toBe('true')
      expect(params.get('albumCount')).toBe('21')
      expect(params.get('artistCount')).toBe('0')
      expect(params.get('songCount')).toBe('0')
      expect(params.get('playlistCount')).toBe('0')
      expect(result.current.results.albums).toHaveLength(3)
      expect(result.current.settled).toBe(true)
    })

    it('searches again, everywhere, once the scope is dropped', async () => {
      const { result, rerender } = renderHook(
        ({ scope }) => useGlobalSearch('led', scope),
        { initialProps: { scope: favouriteAlbums } },
      )
      await settle()

      rerender({ scope: null })
      expect(result.current.settled).toBe(false)
      await settle()

      expect(httpClient).toHaveBeenCalledTimes(2)
      expect(lastParams().get('starred')).toBeNull()
      expect(lastParams().get('artistCount')).toBe('6')
      expect(result.current.settled).toBe(true)
    })

    it('keeps the flags when loading more', async () => {
      respondWith({ albums: rows('al', 21) })
      const { result } = renderHook(() =>
        useGlobalSearch('led', favouriteAlbums),
      )
      await settle()
      await act(async () => {
        result.current.loadMore('album')
      })

      expect(lastParams().get('starred')).toBe('true')
      expect(lastParams().get('albumOffset')).toBe('20')
    })
  })

  it('keeps the previous results on screen while the next query loads', async () => {
    respondWith({ artists: rows('ar', 1), songs: [], albums: [] })
    const { result, rerender } = renderHook(({ q }) => useGlobalSearch(q), {
      initialProps: { q: 'led' },
    })
    await settle()

    rerender({ q: 'led z' })

    expect(result.current.loading).toBe(true)
    expect(result.current.results.query).toBe('led')
    expect(result.current.results.artists).toHaveLength(1)
  })

  it('drops the response of a query that was typed over', async () => {
    let resolveSlow
    httpClient.mockImplementationOnce(
      () => new Promise((resolve) => (resolveSlow = resolve)),
    )
    const { result, rerender } = renderHook(({ q }) => useGlobalSearch(q), {
      initialProps: { q: 'led' },
    })
    await settle()
    expect(httpClient.mock.calls[0][1].signal.aborted).toBe(false)

    respondWith({ artists: rows('new', 1), songs: [], albums: [] })
    rerender({ q: 'bowie' })
    expect(httpClient.mock.calls[0][1].signal.aborted).toBe(true)
    await settle()
    await act(async () => {
      resolveSlow({ json: { artists: rows('old', 3), songs: [], albums: [] } })
    })

    expect(result.current.results.query).toBe('bowie')
    expect(result.current.results.artists).toEqual(rows('new', 1))
  })

  it('answers a query it has already seen without a request', async () => {
    const { result, rerender } = renderHook(({ q }) => useGlobalSearch(q), {
      initialProps: { q: 'led' },
    })
    await settle()
    rerender({ q: 'led z' })
    await settle()
    expect(httpClient).toHaveBeenCalledTimes(2)

    rerender({ q: 'led' })

    expect(result.current.results.query).toBe('led')
    expect(result.current.loading).toBe(false)
    await settle()
    expect(httpClient).toHaveBeenCalledTimes(2)
  })

  it('loads more of a single type, appending to what is shown', async () => {
    respondWith({ artists: [], songs: rows('mf', 9), albums: rows('al', 2) })
    const { result } = renderHook(() => useGlobalSearch('led'))
    await settle()

    respondWith({ artists: [], songs: rows('more', 3), albums: [] })
    await act(async () => {
      result.current.loadMore('song')
    })

    const params = lastParams()
    expect(params.get('songCount')).toBe('21')
    expect(params.get('songOffset')).toBe('8')
    expect(params.get('artistCount')).toBe('0')
    expect(params.get('albumCount')).toBe('0')
    const { results } = result.current
    expect(results.songs).toHaveLength(11)
    expect(results.songs.at(-1)).toEqual({ id: 'more-2' })
    expect(results.albums).toHaveLength(2)
    expect(results.more.song).toBe(false)
  })

  it('searches only the selected libraries', async () => {
    getSelectedLibraries.mockReturnValue([1, 3])
    renderHook(() => useGlobalSearch('led'))
    await settle()

    expect(lastParams().getAll('library_id')).toEqual(['1', '3'])
  })

  it('reports a failed search', async () => {
    httpClient.mockImplementation(() => Promise.reject(new Error('boom')))
    const { result } = renderHook(() => useGlobalSearch('led'))
    await settle()

    expect(result.current.error).toBe(true)
    expect(result.current.loading).toBe(false)
  })
})
