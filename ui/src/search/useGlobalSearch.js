import { useCallback, useEffect, useRef, useState } from 'react'
import { httpClient } from '../dataProvider'
import { getSelectedLibraries } from '../dataProvider/wrapperDataProvider'
import { REST_URL } from '../consts'

// The server ignores anything shorter: a single letter matches half the library.
export const MIN_QUERY_LENGTH = 2

// Result types, in the order their sections are shown.
export const KINDS = ['artist', 'song', 'album']
export const LIST = { artist: 'artists', song: 'songs', album: 'albums' }

const FIRST_PAGE = { artist: 5, song: 8, album: 5 }
const MORE_PAGE = 20

// A search answers in ~15ms, so results can follow every keystroke; this only keeps key repeat
// and pastes from sending a request per character.
const DEBOUNCE_MS = 30
const MAX_CACHED_QUERIES = 50

const noResults = { query: '', artists: [], songs: [], albums: [], more: {} }

const fetchPage = (query, counts, offsets = {}, signal) => {
  const params = new URLSearchParams({ q: query })
  KINDS.forEach((kind) => {
    // One row more than shown: it says whether the section has more, without a count query.
    params.set(`${kind}Count`, counts[kind] ? counts[kind] + 1 : 0)
    if (offsets[kind]) params.set(`${kind}Offset`, offsets[kind])
  })
  getSelectedLibraries().forEach((id) => params.append('library_id', id))

  return httpClient(`${REST_URL}/search?${params}`, { signal }).then(
    ({ json }) => {
      const page = { query, more: {} }
      KINDS.forEach((kind) => {
        const rows = json[LIST[kind]] || []
        page[LIST[kind]] = rows.slice(0, counts[kind] || 0)
        page.more[kind] = rows.length > (counts[kind] || 0)
      })
      return page
    },
  )
}

/**
 * Search-as-you-type over artists, songs and albums. `results` always belongs to `results.query`,
 * which trails the typed query while a request is in flight, so the previous results stay on
 * screen instead of flashing empty between keystrokes.
 */
export const useGlobalSearch = (rawQuery) => {
  const query = rawQuery.trim()
  const [results, setResults] = useState(noResults)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  // Lives as long as the search stays open, so backspacing to an earlier query is instant.
  const cache = useRef(new Map())
  const latestQuery = useRef(query)
  latestQuery.current = query

  const store = useCallback((page) => {
    cache.current.delete(page.query)
    cache.current.set(page.query, page)
    if (cache.current.size > MAX_CACHED_QUERIES) {
      cache.current.delete(cache.current.keys().next().value)
    }
  }, [])

  useEffect(() => {
    setError(false)
    if (query.length < MIN_QUERY_LENGTH) {
      setResults(noResults)
      setLoading(false)
      return undefined
    }
    const cached = cache.current.get(query)
    if (cached) {
      setResults(cached)
      setLoading(false)
      return undefined
    }

    setLoading(true)
    const controller = new AbortController()
    const timer = setTimeout(() => {
      fetchPage(query, FIRST_PAGE, {}, controller.signal)
        .then((page) => {
          if (controller.signal.aborted) return
          store(page)
          setResults(page)
          setLoading(false)
        })
        .catch(() => {
          if (controller.signal.aborted) return
          setError(true)
          setLoading(false)
        })
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, store])

  const loadMore = useCallback(
    (kind) => {
      const list = LIST[kind]
      if (results.query !== query || !results.more[kind]) return
      const offset = results[list].length
      fetchPage(query, { [kind]: MORE_PAGE }, { [kind]: offset })
        .then((page) => {
          setResults((prev) => {
            // Dropped if the query moved on, or a repeated click already appended this page.
            if (prev.query !== query || prev[list].length !== offset)
              return prev
            const merged = {
              ...prev,
              [list]: [...prev[list], ...page[list]],
              more: { ...prev.more, [kind]: page.more[kind] },
            }
            store(merged)
            return merged
          })
        })
        .catch(() => {
          if (latestQuery.current === query) setError(true)
        })
    },
    [query, results, store],
  )

  return { query, results, loading, error, loadMore }
}
