import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import TrackTable from './TrackTable'

// The table only needs the label lookup from react-admin
vi.mock('react-admin', () => ({
  useTranslate: () => (key, options) => options?._ ?? key,
}))

const tracks = [
  { id: '1', title: 'One', artist: 'A', trackNumber: 1, duration: 61 },
  { id: '2', title: 'Two', artist: 'B', trackNumber: 2, duration: 62 },
  { id: '3', title: 'Three', artist: 'C', trackNumber: 3, duration: 63 },
]

const renderTable = (props = {}) => {
  const onSort = vi.fn()
  const onToggleColumn = vi.fn()
  const onSelectionChange = vi.fn()
  const onPlay = vi.fn()
  const result = render(
    <TrackTable
      tracks={tracks}
      sort={{ field: 'title', order: 'ASC' }}
      onSort={onSort}
      visibleColumns={['title', 'artist']}
      onToggleColumn={onToggleColumn}
      selectedIds={[]}
      onSelectionChange={onSelectionChange}
      onPlay={onPlay}
      {...props}
    />,
  )
  return { ...result, onSort, onToggleColumn, onSelectionChange, onPlay }
}

describe('<TrackTable />', () => {
  beforeEach(() => localStorage.clear())
  afterEach(cleanup)

  it('renders only the visible columns', () => {
    renderTable()
    expect(screen.getByText('title')).not.toBeNull()
    expect(screen.getByText('artist')).not.toBeNull()
    expect(screen.queryByText('album')).toBeNull()
    expect(screen.getByText('One')).not.toBeNull()
  })

  it('asks to sort by the column clicked', () => {
    const { onSort } = renderTable()
    fireEvent.click(screen.getByText('artist'))
    expect(onSort).toHaveBeenCalledWith('artist')
  })

  it('replaces the selection on a plain click', () => {
    const { onSelectionChange } = renderTable({ selectedIds: ['1'] })
    fireEvent.click(screen.getByText('Two'))
    expect(onSelectionChange).toHaveBeenCalledWith(['2'])
  })

  it('adds to the selection on ctrl+click', () => {
    const { onSelectionChange } = renderTable({ selectedIds: ['1'] })
    fireEvent.click(screen.getByText('Two'), { ctrlKey: true })
    expect(onSelectionChange).toHaveBeenCalledWith(['1', '2'])
  })

  it('selects a range on shift+click', () => {
    const { onSelectionChange } = renderTable()
    fireEvent.click(screen.getByText('One'))
    fireEvent.click(screen.getByText('Three'), { shiftKey: true })
    expect(onSelectionChange).toHaveBeenLastCalledWith(['1', '2', '3'])
  })

  it('plays the track on double click', () => {
    const { onPlay } = renderTable()
    fireEvent.doubleClick(screen.getByText('Two'))
    expect(onPlay).toHaveBeenCalledWith('2')
  })

  it('selects every track from the header checkbox', () => {
    const { onSelectionChange } = renderTable()
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    expect(onSelectionChange).toHaveBeenCalledWith(['1', '2', '3'])
  })

  it('offers every column in the right-click menu', () => {
    const { onToggleColumn } = renderTable()
    fireEvent.contextMenu(screen.getByText('One'))
    // The menu lists all columns, visible or not
    fireEvent.click(screen.getByText('album'))
    expect(onToggleColumn).toHaveBeenCalledWith('album')
  })

  describe('column widths', () => {
    const storedWidths = () =>
      JSON.parse(localStorage.getItem('browse.columnWidths'))
    const columnWidth = (container, index) =>
      container.querySelectorAll('col')[index + 1].style.width
    const drag = (handle, from, to) => {
      fireEvent.mouseDown(handle, { button: 0, clientX: from })
      fireEvent.mouseMove(document, { clientX: to })
      fireEvent.mouseUp(document, { clientX: to })
    }

    it('gives every column a width of its own, whatever the rows hold', () => {
      const { container } = renderTable()
      expect(container.querySelector('table').style.width).toBe('528px')
      expect(columnWidth(container, 0)).toBe('280px')
      expect(columnWidth(container, 1)).toBe('200px')
    })

    it('resizes a column by dragging its edge, and remembers it', () => {
      const { container, onSort } = renderTable()

      drag(screen.getByLabelText('Resize title'), 300, 360)

      expect(columnWidth(container, 0)).toBe('340px')
      // The neighbours keep the width they had, so only the dragged edge moved
      expect(columnWidth(container, 1)).toBe('200px')
      expect(storedWidths()).toEqual({ title: 340, artist: 200 })
      expect(onSort).not.toHaveBeenCalled()
    })

    it('does not let a column be dragged shut', () => {
      const { container } = renderTable()
      drag(screen.getByLabelText('Resize title'), 300, -900)
      expect(columnWidth(container, 0)).toBe('40px')
    })

    it('keeps its widths apart from the other lists', () => {
      renderTable({ widthsKey: 'files.columnWidths' })
      drag(screen.getByLabelText('Resize artist'), 0, 25)
      expect(
        JSON.parse(localStorage.getItem('files.columnWidths')).artist,
      ).toBe(225)
      expect(storedWidths()).toBeNull()
    })

    it('starts from the widths remembered', () => {
      localStorage.setItem('browse.columnWidths', '{"title":123}')
      const { container } = renderTable()
      expect(columnWidth(container, 0)).toBe('123px')
    })

    it('lets a column size itself again on a double click of its edge', () => {
      localStorage.setItem('browse.columnWidths', '{"title":123,"artist":99}')
      const { container } = renderTable()

      fireEvent.doubleClick(screen.getByLabelText('Resize title'))

      expect(columnWidth(container, 0)).toBe('280px')
      expect(storedWidths()).toEqual({ artist: 99 })
    })

    it('resets every width from the right-click menu', () => {
      localStorage.setItem('browse.columnWidths', '{"title":123,"artist":99}')
      const { container } = renderTable()

      fireEvent.contextMenu(screen.getByText('One'))
      fireEvent.click(screen.getByText('Reset Column Widths'))

      expect(columnWidth(container, 0)).toBe('280px')
      expect(storedWidths()).toEqual({})
    })
  })
})
