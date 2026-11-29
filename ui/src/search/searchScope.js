// A search opened from a view that shows only part of the library (favourites, top rated, played)
// starts out searching just that part. The scope is read off the URL the list views keep their
// filters in, so it follows whatever the list is showing.

// The list filters that are also search flags (see searchScopes in server/nativeapi/search.go).
const FLAGS = ['has_rating', 'recently_played', 'starred']

const flagNames = {
  starred: 'resources.album.lists.starred',
  has_rating: 'resources.album.lists.topRated',
  recently_played: 'resources.album.lists.recentlyPlayed',
}

// The album lists that have a name of their own for the same filter.
const albumListNames = ['starred', 'topRated', 'recentlyPlayed', 'mostPlayed']

/**
 * The scope of the view at `location`, or null when it shows the whole library (or is not a list
 * of artists, albums or songs). `kind` is what the view lists, `flags` what narrows it, and
 * `list` the album list it is, if any.
 */
export const scopeFromLocation = ({ pathname = '', search = '' } = {}) => {
  const [, kind, list, ...rest] = pathname.split('/')
  if (!['artist', 'album', 'song'].includes(kind) || rest.length > 0) {
    return null
  }
  let filter
  try {
    filter = JSON.parse(new URLSearchParams(search).get('filter'))
  } catch {
    return null
  }
  const flags = FLAGS.filter((flag) => filter?.[flag] === true)
  if (flags.length === 0) return null
  return {
    kind,
    flags,
    list: kind === 'album' && albumListNames.includes(list) ? list : null,
  }
}

// "Albums · Favourites", "Songs · Top Rated"
export const scopeLabel = (scope, translate) => {
  const what = translate(`resources.${scope.kind}.name`, { smart_count: 2 })
  const which = scope.list
    ? translate(`resources.album.lists.${scope.list}`)
    : scope.flags.map((flag) => translate(flagNames[flag])).join(', ')
  return `${what} · ${which}`
}
