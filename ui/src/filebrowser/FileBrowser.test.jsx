import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import FileBrowser from './FileBrowser'

const getList = vi.fn()
const getOne = vi.fn()
// Stable identities, like the real hooks: a new function on every render would make the loading
// effect re-run forever
const notify = vi.fn()
const dataProvider = { getList, getOne }
const translate = (key, options) => options?._ ?? key

vi.mock('react-admin', () => ({
  Title: () => null,
  Loading: () => null,
  useTranslate: () => translate,
  useNotify: () => notify,
  useDataProvider: () => dataProvider,
  usePermissions: () => ({ permissions: 'admin' }),
}))

const dispatch = vi.fn()
vi.mock('react-redux', () => ({ useDispatch: () => dispatch }))

const push = vi.fn()
let folderId
vi.mock('react-router-dom', () => ({
  useHistory: () => ({ push }),
  useParams: () => ({ folderId }),
}))

vi.mock('../common', () => ({ useRefreshOnEvents: () => {} }))
vi.mock('../dialogs/EditTagsDialog', () => ({ default: () => null }))

// Music/Rock/Led Zeppelin/IV, under a library root that is not shown
const tree = {
  root: { id: 'root', path: '', name: '.', parentId: '' },
  music: { id: 'music', path: '.', name: 'Music', parentId: 'root' },
  rock: { id: 'rock', path: 'Music', name: 'Rock', parentId: 'music' },
  led: {
    id: 'led',
    path: 'Music/Rock',
    name: 'Led Zeppelin',
    parentId: 'rock',
  },
  iv: {
    id: 'iv',
    path: 'Music/Rock/Led Zeppelin',
    name: 'IV',
    parentId: 'led',
  },
}

const songs = [
  { id: 's2', title: 'Rock and Roll', trackNumber: 2 },
  { id: 's1', title: 'Black Dog', trackNumber: 1 },
]

describe('<FileBrowser />', () => {
  beforeEach(() => {
    folderId = 'iv'
    push.mockReset()
    dispatch.mockReset()
    getOne.mockReset()
    getOne.mockImplementation((_, { id }) =>
      Promise.resolve({ data: tree[id] }),
    )
    getList.mockReset()
    getList.mockImplementation((resource, { filter }) =>
      Promise.resolve({
        data:
          resource === 'song'
            ? songs
            : Object.values(tree).filter(
                (f) => f.parentId === filter.parent_id && f.id !== 'root',
              ),
      }),
    )
  })
  afterEach(cleanup)

  const crumbs = () =>
    Array.from(
      screen
        .getByLabelText('breadcrumb')
        .querySelectorAll('li:not([aria-hidden])'),
    ).map((li) => li.textContent.trim())

  it('shows a crumb for every folder on the way down', async () => {
    render(<FileBrowser />)
    await waitFor(() => expect(screen.getByText('IV')).not.toBeNull())

    expect(crumbs()).toEqual(['Files', 'Music', 'Rock', 'Led Zeppelin', 'IV'])
    // The library root stands behind "Files": it is neither shown nor fetched
    expect(getOne).not.toHaveBeenCalledWith('folder', { id: 'root' })
  })

  it('opens the folder of the crumb clicked', async () => {
    render(<FileBrowser />)
    await waitFor(() => expect(screen.getByText('Rock')).not.toBeNull())

    fireEvent.click(screen.getByText('Rock'))
    expect(push).toHaveBeenCalledWith('/files/rock')

    fireEvent.click(screen.getByText('Files'))
    expect(push).toHaveBeenCalledWith('/files')
  })

  it('leaves the current folder as plain text', async () => {
    render(<FileBrowser />)
    await waitFor(() => expect(screen.getByText('IV')).not.toBeNull())

    fireEvent.click(screen.getByText('IV'))
    expect(push).not.toHaveBeenCalled()
  })

  it('has only the root crumb at the top', async () => {
    folderId = undefined
    render(<FileBrowser />)
    await waitFor(() => expect(screen.getByText('Music')).not.toBeNull())

    expect(crumbs()).toEqual(['Files'])
  })

  it('does not fetch again the folders it walked through', async () => {
    folderId = 'rock'
    const { rerender } = render(<FileBrowser />)
    await waitFor(() => expect(screen.getByText('Led Zeppelin')).not.toBeNull())
    getOne.mockClear()

    folderId = 'led'
    rerender(<FileBrowser />)
    await waitFor(() =>
      expect(crumbs()).toEqual(['Files', 'Music', 'Rock', 'Led Zeppelin']),
    )
    // Only the folder opened: its parents were seen on the way
    expect(getOne.mock.calls.map((call) => call[1].id)).toEqual(['led'])
  })

  it('adds every track of the folder to a playlist, in the order listed', async () => {
    render(<FileBrowser />)
    await waitFor(() => expect(screen.getByText('Black Dog')).not.toBeNull())

    fireEvent.click(screen.getByText('Add to Playlist'))

    expect(dispatch.mock.calls[0][0]).toMatchObject({
      type: 'ADD_TO_PLAYLIST_OPEN',
      selectedIds: ['s1', 's2'],
    })
  })

  it('adds only the selected tracks when there is a selection', async () => {
    render(<FileBrowser />)
    await waitFor(() => expect(screen.getByText('Black Dog')).not.toBeNull())

    fireEvent.click(screen.getByText('Rock and Roll'))
    fireEvent.click(screen.getByText('Add to Playlist'))

    expect(dispatch.mock.calls[0][0].selectedIds).toEqual(['s2'])
  })
})
