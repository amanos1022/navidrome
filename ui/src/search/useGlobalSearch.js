import { useCallback, useEffect, useRef, useState } from 'react'
import { httpClient } from '../dataProvider'
import { getSelectedLibraries } from '../dataProvider/wrapperDataProvider'
import { REST_URL } from '../consts'

// The server ignores anything shorter: a single letter matches half the library.
export const MIN_QUERY_LENGTH = 2

// Result types, in the order their sections are shown.
export const KINDS = ['artist', 'song', 'album', 'playlist']
export const LIST = {
  artist: 'artists',
  song: 'songs',
  album: 'albums',
  playlist: 'playlists',
}

const FIRST_PAGE = { artist: 5, song: 8, album: 5, playlist: 4 }
// A scoped search shows a single type, so it can afford a longer first page.
const SCOPED_PAGE = 20
const MORE_PAGE = 20

// A search answers in ~15ms, so results can follow every keystroke; this only keeps key repeat
// and pastes from sending a request per character.
const DEBOUNCE_MS = 30
const MAX_CACHED_QUERIES = 50

const noResults = {
  key: '',
  query: '',
  artists: [],
  songs: [],
  albums: [],
  playlists: [],
  more: {},
}

const scopeKey = (scope) =>
  scope ? `${scope.kind}:${scope.flags.join(',')}` : ''

const fetchPage = (query, scope, counts, offsets = {}, signal) => {
  const params = new URLSearchParams({ q: query })
  KINDS.forEach((kind) => {
    // One row more than shown: it says whether the section has more, without a count query.
    params.set(`${kind}Count`, counts[kind] ? counts[kind] + 1 : 0)
    if (offsets[kind]) params.set(`${kind}Offset`, offsets[kind])
  })
  scope?.flags.forEach((flag) => params.set(flag, 'true'))
  getSelectedLibraries().forEach((id) => params.append('library_id', id))

  return httpClient(`${REST_URL}/search?${params}`, { signal }).then(
    ({ json }) => {
      const page = { key: `${scopeKey(scope)}|${query}`, query, more: {} }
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
 * Search-as-you-type over artists, songs, albums and playlists. With a `scope` (see
 * searchScope.js) it searches only that scope's type, narrowed by its flags.
 *
 * `results` always belongs to `results.query`, which trails the typed query while a request is in
 * flight, so the previous results stay on screen instead of flashing empty between keystrokes;
 * `settled` says whether they are the results of what is typed now.
 */
export const useGlobalSearch = (rawQuery, scope = null) => {
  const query = rawQuery.trim()
  const key = `${scopeKey(scope)}|${query}`
  const [results, setResults] = useState(noResults)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  // Lives as long as the search stays open, so backspacing to an earlier query is instant.
  const cache = useRef(new Map())
  const latestKey = useRef(key)
  latestKey.current = key
  // Read by the effect without being one of its dependencies: the key already stands for it.
  const latestScope = useRef(scope)
  latestScope.current = scope

  const store = useCallback((page) => {
    cache.current.delete(page.key)
    cache.current.set(page.key, page)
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
    const cached = cache.current.get(key)
    if (cached) {
      setResults(cached)
      setLoading(false)
      return undefined
    }

    setLoading(true)
    const controller = new AbortController()
    const scoped = latestScope.current
    const counts = scoped ? { [scoped.kind]: SCOPED_PAGE } : FIRST_PAGE
    const timer = setTimeout(() => {
      fetchPage(query, scoped, counts, {}, controller.signal)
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
  }, [query, key, store])

  const loadMore = useCallback(
    (kind) => {
      const list = LIST[kind]
      if (results.key !== key || !results.more[kind]) return
      const offset = results[list].length
      fetchPage(query, scope, { [kind]: MORE_PAGE }, { [kind]: offset })
        .then((page) => {
          setResults((prev) => {
            // Dropped if the query moved on, or a repeated click already appended this page.
            if (prev.key !== key || prev[list].length !== offset) return prev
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
          if (latestKey.current === key) setError(true)
        })
    },
    [query, key, scope, results, store],
  )

  const settled = !loading && results.key === key
  return { query, results, loading, settled, error, loadMore }
}
