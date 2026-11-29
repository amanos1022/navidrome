import React from 'react'
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { GlobalSearch } from './GlobalSearch'

const dispatch = vi.fn()
const push = vi.fn()
let location

// A stable identity, like the real provider: the search hook's effects depend on it
const { search: searchApi } = vi.hoisted(() => ({ search: vi.fn() }))
vi.mock('../dataProvider', () => ({
  useDirectDataProvider: () => ({ search: searchApi }),
}))
vi.mock('react-admin', () => ({
  useTranslate: () => (key) => key,
}))
vi.mock('react-redux', () => ({ useDispatch: () => dispatch }))
vi.mock('react-router-dom', () => ({
  useHistory: () => ({ push }),
  useLocation: () => location,
}))
vi.mock('../common/Artwork', () => ({
  Artwork: ({ record }) => <img data-testid={`artwork-${record.id}`} alt="" />,
}))
vi.mock('../common/useGetHandleArtistClick', () => ({
  useGetHandleArtistClick: () => (id) => `/artist/${id}/show`,
}))

const found = {
  artists: [
    { id: 'ar-1', name: 'Led Zeppelin', genres: [{ name: 'Classic Rock' }] },
  ],
  songs: [
    {
      id: 'mf-1',
      title: 'Black Dog',
      artist: 'Led Zeppelin',
      album: 'Led Zeppelin IV',
      genre: 'Rock',
      imageAbsent: true,
    },
  ],
  albums: [
    { id: 'al-1', name: 'Led Zeppelin IV', albumArtist: 'Led Zeppelin' },
  ],
  playlists: [
    { id: 'pl-1', name: 'Led Zeppelin mix', songCount: 12, sync: false },
  ],
}

const lastParams = () => new URLSearchParams(searchApi.mock.calls.at(-1)[0])

const open = () => fireEvent.click(screen.getByLabelText('search.open'))
const box = () => screen.getByRole('combobox')
const search = async (text) => {
  open()
  fireEvent.change(box(), { target: { value: text } })
  await screen.findAllByRole('option')
}

describe('<GlobalSearch />', () => {
  beforeEach(() => {
    location = { pathname: '/album/all', search: '?filter={}' }
    dispatch.mockReset()
    push.mockReset()
    searchApi.mockReset()
    searchApi.mockImplementation(() => Promise.resolve({ data: found }))
  })

  afterEach(cleanup)

  it('opens on "/" with an empty, focused box', () => {
    render(<GlobalSearch />)
    expect(screen.queryByRole('combobox')).toBeNull()

    fireEvent.keyDown(document.body, { key: '/', keyCode: 191, which: 191 })

    expect(box()).toHaveValue('')
    expect(box()).toHaveFocus()
    expect(searchApi).not.toHaveBeenCalled()
  })

  it('lists artists, songs, albums and playlists as the query is typed', async () => {
    render(<GlobalSearch />)
    await search('led')

    const sections = screen.getAllByRole('group')
    expect(sections.map((s) => s.getAttribute('aria-label'))).toEqual([
      'resources.artist.name',
      'resources.song.name',
      'resources.album.name',
      'resources.playlist.name',
    ])
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(4)
    expect(options[0]).toHaveTextContent('Led Zeppelin')
    expect(options[0]).toHaveTextContent('Classic Rock')
    expect(options[1]).toHaveTextContent('Black Dog')
    expect(options[1]).toHaveTextContent('Led Zeppelin · Led Zeppelin IV')
    expect(options[1]).toHaveTextContent('Rock')
  })

  it('shows artwork only for the results that have some', async () => {
    render(<GlobalSearch />)
    await search('led')

    expect(screen.getByTestId('artwork-ar-1')).toBeInTheDocument()
    expect(screen.getByTestId('artwork-al-1')).toBeInTheDocument()
    expect(screen.queryByTestId('artwork-mf-1')).toBeNull()
  })

  it("shows a song with its album's cover", async () => {
    searchApi.mockImplementation(() =>
      Promise.resolve({
        data: {
          artists: [],
          albums: [],
          songs: [{ id: 'mf-2', title: 'Rock and Roll', albumId: 'al-7' }],
        },
      }),
    )
    render(<GlobalSearch />)
    await search('rock')

    expect(screen.getByTestId('artwork-al-7')).toBeInTheDocument()
  })

  it('opens the top hit on Enter', async () => {
    render(<GlobalSearch />)
    await search('led')

    fireEvent.keyDown(box(), { key: 'Enter' })

    expect(push).toHaveBeenCalledWith('/artist/ar-1/show')
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
  })

  it('walks the results with the arrow keys and plays a song', async () => {
    render(<GlobalSearch />)
    await search('led')
    expect(screen.getAllByRole('option')[0]).toHaveAttribute(
      'aria-selected',
      'true',
    )

    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    expect(screen.getAllByRole('option')[1]).toHaveAttribute(
      'aria-selected',
      'true',
    )
    fireEvent.keyDown(box(), { key: 'Enter' })

    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ data: found.songs[0] }),
    )
    expect(push).not.toHaveBeenCalled()
  })

  it('opens an album when it is clicked', async () => {
    render(<GlobalSearch />)
    await search('led')

    fireEvent.click(screen.getAllByRole('option')[2])

    expect(push).toHaveBeenCalledWith('/album/al-1/show')
  })

  it('opens a playlist', async () => {
    render(<GlobalSearch />)
    await search('led')

    const playlist = screen.getAllByRole('option')[3]
    expect(playlist).toHaveTextContent('Led Zeppelin mix')
    expect(playlist).toHaveTextContent('search.songCount')
    fireEvent.click(playlist)

    expect(push).toHaveBeenCalledWith('/playlist/pl-1/show')
  })

  describe('opened from a view of part of the library', () => {
    beforeEach(() => {
      location = {
        pathname: '/album/starred',
        search: '?sort=starred_at&filter={"starred":true}',
      }
      searchApi.mockImplementation(() =>
        Promise.resolve({ data: { albums: found.albums } }),
      )
    })

    const scopeChip = () =>
      screen.queryByText('resources.album.name · resources.album.lists.starred')

    it('searches only that part, and says so', async () => {
      render(<GlobalSearch />)
      await search('led')

      expect(scopeChip()).toBeInTheDocument()
      expect(lastParams().get('starred')).toBe('true')
      expect(lastParams().get('artistCount')).toBe('0')
      expect(screen.getAllByRole('group')).toHaveLength(1)
    })

    it('searches everything once the scope is removed', async () => {
      render(<GlobalSearch />)
      await search('led')
      searchApi.mockImplementation(() => Promise.resolve({ data: found }))

      fireEvent.click(screen.getByLabelText('search.everywhere'))

      await waitFor(() => expect(screen.getAllByRole('group')).toHaveLength(4))
      expect(scopeChip()).toBeNull()
      expect(lastParams().get('starred')).toBeNull()
    })

    it('drops the scope on Backspace in the empty box', () => {
      render(<GlobalSearch />)
      open()
      expect(scopeChip()).toBeInTheDocument()

      fireEvent.keyDown(box(), { key: 'Backspace' })

      expect(scopeChip()).toBeNull()
    })
  })

  it('has no scope on a view of the whole library', () => {
    render(<GlobalSearch />)
    open()

    expect(screen.queryByText('search.scoped')).toBeNull()
  })

  it('loads more of a section from its "more" row, staying open', async () => {
    searchApi.mockImplementationOnce(() =>
      Promise.resolve({
        data: {
          ...found,
          artists: Array.from({ length: 6 }, (_, i) => ({
            id: `ar-${i}`,
            name: `Artist ${i}`,
          })),
        },
      }),
    )
    render(<GlobalSearch />)
    await search('led')
    searchApi.mockImplementationOnce(() =>
      Promise.resolve({
        data: { artists: [{ id: 'ar-9', name: 'Artist 9' }] },
      }),
    )

    fireEvent.click(screen.getByLabelText('search.more'))

    expect(await screen.findByText('Artist 9')).toBeInTheDocument()
    expect(screen.queryByLabelText('search.more')).toBeNull()
    expect(box()).toBeInTheDocument()
  })

  it('says so when nothing matches', async () => {
    searchApi.mockImplementation(() =>
      Promise.resolve({ data: { artists: [], songs: [], albums: [] } }),
    )
    render(<GlobalSearch />)
    open()
    fireEvent.change(box(), { target: { value: 'zzz' } })

    expect(await screen.findByText('search.noResults')).toBeInTheDocument()
  })

  it('starts from an empty box every time it is opened', async () => {
    render(<GlobalSearch />)
    await search('led')
    fireEvent.keyDown(box(), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())

    open()

    expect(box()).toHaveValue('')
    expect(screen.queryAllByRole('option')).toHaveLength(0)
  })
})
