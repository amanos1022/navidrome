import { describe, it, expect } from 'vitest'
import { scopeFromLocation, scopeLabel } from './searchScope'

const at = (pathname, filter) => ({
  pathname,
  search:
    filter === undefined ? '' : `?sort=x&filter=${JSON.stringify(filter)}`,
})

const translate = (key) => key

describe('scopeFromLocation', () => {
  it('scopes to the favourite albums list', () => {
    expect(scopeFromLocation(at('/album/starred', { starred: true }))).toEqual({
      kind: 'album',
      flags: ['starred'],
      list: 'starred',
    })
  })

  it('scopes to the top rated and the played album lists', () => {
    expect(
      scopeFromLocation(at('/album/topRated', { has_rating: true })),
    ).toMatchObject({ kind: 'album', flags: ['has_rating'], list: 'topRated' })
    expect(
      scopeFromLocation(at('/album/mostPlayed', { recently_played: true })),
    ).toMatchObject({ flags: ['recently_played'], list: 'mostPlayed' })
  })

  it('scopes to a filtered song or artist list', () => {
    expect(scopeFromLocation(at('/song', { has_rating: true }))).toEqual({
      kind: 'song',
      flags: ['has_rating'],
      list: null,
    })
    expect(
      scopeFromLocation(at('/artist', { starred: true, role: 'albumartist' })),
    ).toEqual({ kind: 'artist', flags: ['starred'], list: null })
  })

  it.each([
    ['a list of the whole library', at('/album/all', {})],
    [
      'a list narrowed by something that is not a search flag',
      at('/album/all', { genre_id: 'g1' }),
    ],
    ['a flag that is switched off', at('/song', { starred: false })],
    ['a list with no filter', at('/song')],
    ['a show page', at('/album/al-1/show', { starred: true })],
    ['a page that is not a list', at('/browse', { starred: true })],
    [
      'a filter that is not JSON',
      { pathname: '/song', search: '?filter={oops' },
    ],
    ['no location', undefined],
  ])('has no scope on %s', (_, location) => {
    expect(scopeFromLocation(location)).toBeNull()
  })
})

describe('scopeLabel', () => {
  it('names an album list by its own name', () => {
    expect(
      scopeLabel(
        { kind: 'album', flags: ['recently_played'], list: 'mostPlayed' },
        translate,
      ),
    ).toBe('resources.album.name · resources.album.lists.mostPlayed')
  })

  it('names any other list by its flags', () => {
    expect(
      scopeLabel(
        { kind: 'song', flags: ['has_rating'], list: null },
        translate,
      ),
    ).toBe('resources.song.name · resources.album.lists.topRated')
  })
})
