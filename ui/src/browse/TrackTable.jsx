import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { useTranslate } from 'react-admin'
import {
  Checkbox,
  CircularProgress,
  Divider,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableSortLabel,
  Typography,
} from '@material-ui/core'
import { makeStyles } from '@material-ui/core/styles'
import clsx from 'clsx'
import {
  browseWidthsKey,
  formatCell,
  layoutColumns,
  minColumnWidth,
  trackColumns,
} from './trackColumns'
import { useColumnWidths } from './useColumnWidths'

const checkboxWidth = 48

const useStyles = makeStyles((theme) => ({
  root: {
    flex: 1,
    minHeight: 0,
    position: 'relative',
  },
  // Out of the flow on purpose. A scroll container still hands its content's width up as its
  // ancestors' minimum size, so a table wider than the card would widen the whole page instead
  // of scrolling here.
  scroller: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    overflow: 'auto',
  },
  // Fixed: the columns are as wide as layoutColumns says, whatever the rows hold.
  table: {
    tableLayout: 'fixed',
  },
  headerCell: {
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    background: theme.palette.background.paper,
    position: 'sticky',
    top: 0,
    zIndex: 2,
    userSelect: 'none',
  },
  sortLabel: {
    maxWidth: '100%',
  },
  headerText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  // The right edge of a header cell: drag to resize the column, double click to let it size
  // itself again.
  resizer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 9,
    cursor: 'col-resize',
    '&::after': {
      content: '""',
      position: 'absolute',
      top: '25%',
      bottom: '25%',
      right: 0,
      width: 1,
      background: theme.palette.divider,
    },
    '&:hover::after': {
      top: 0,
      bottom: 0,
      width: 2,
      background: theme.palette.primary.main,
    },
  },
  cell: {
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    paddingTop: 2,
    paddingBottom: 2,
  },
  row: {
    cursor: 'pointer',
    userSelect: 'none',
  },
  selected: {
    backgroundColor: theme.palette.action.selected,
  },
  playing: {
    fontWeight: 'bold',
  },
  empty: {
    padding: theme.spacing(3),
    textAlign: 'center',
    color: theme.palette.text.secondary,
  },
  loading: {
    display: 'flex',
    justifyContent: 'center',
    padding: theme.spacing(3),
  },
}))

/**
 * The bottom list: sortable, resizable columns, a right-click menu to pick which columns are
 * shown, and click / ctrl+click / shift+click selection, with double click to play.
 */
const TrackTable = ({
  tracks,
  loading,
  sort,
  onSort,
  visibleColumns,
  onToggleColumn,
  selectedIds,
  onSelectionChange,
  onPlay,
  widthsKey = browseWidthsKey,
}) => {
  const classes = useStyles()
  const translate = useTranslate()
  const [columnMenu, setColumnMenu] = useState(null)
  const lastClicked = useRef(null)
  const [userWidths, resizeColumns, resetWidths] = useColumnWidths(widthsKey)
  const [scroller, setScroller] = useState(null)
  const [available, setAvailable] = useState(null)
  const tableRef = useRef(null)
  const colRefs = useRef({})

  const columns = useMemo(
    () => trackColumns.filter((c) => visibleColumns.includes(c.source)),
    [visibleColumns],
  )

  // The room the columns have: the list's width, less the checkbox column and any scrollbar.
  useEffect(() => {
    if (!scroller || typeof ResizeObserver === 'undefined') return undefined
    const measure = () =>
      setAvailable(
        scroller.clientWidth > 0 ? scroller.clientWidth - checkboxWidth : null,
      )
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [scroller])

  const widths = useMemo(
    () => layoutColumns(columns, userWidths, available),
    [columns, userWidths, available],
  )
  const tableWidth = widths.reduce((sum, width) => sum + width, checkboxWidth)
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])

  const startResize = (event, index) => {
    if (event.button !== 0) return
    event.preventDefault()
    const column = columns[index]
    const startX = event.clientX
    const startWidth = widths[index]
    let width = startWidth
    // Straight to the DOM while dragging: rendering a thousand rows on every pointer move would
    // leave the column edge trailing behind the pointer.
    const move = (e) => {
      width = Math.max(minColumnWidth, startWidth + e.clientX - startX)
      colRefs.current[column.source].style.width = `${width}px`
      tableRef.current.style.width = `${tableWidth - startWidth + width}px`
    }
    const stop = () => {
      document.removeEventListener('mousemove', move)
      document.removeEventListener('mouseup', stop)
      if (width === startWidth) return
      // Every column shown keeps the width it has now, so only the dragged edge moves.
      resizeColumns({
        ...Object.fromEntries(columns.map((c, i) => [c.source, widths[i]])),
        [column.source]: width,
      })
    }
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', stop)
  }

  const label = useCallback(
    (column) =>
      translate(`resources.song.fields.${column.label}`, { _: column.source }),
    [translate],
  )

  const openColumnMenu = (event) => {
    event.preventDefault()
    setColumnMenu({ top: event.clientY, left: event.clientX })
  }

  const handleRowClick = (event, track, index) => {
    const ids = tracks.map((t) => t.id)
    if (event.shiftKey && lastClicked.current !== null) {
      const from = Math.min(lastClicked.current, index)
      const to = Math.max(lastClicked.current, index)
      onSelectionChange(ids.slice(from, to + 1))
      return
    }
    lastClicked.current = index
    if (event.ctrlKey || event.metaKey) {
      onSelectionChange(
        selectedIds.includes(track.id)
          ? selectedIds.filter((id) => id !== track.id)
          : [...selectedIds, track.id],
      )
      return
    }
    onSelectionChange([track.id])
  }

  const allSelected = tracks.length > 0 && selectedIds.length === tracks.length

  if (loading) {
    return (
      <div className={clsx(classes.root, classes.loading)}>
        <CircularProgress size={28} />
      </div>
    )
  }

  return (
    <div className={classes.root} onContextMenu={openColumnMenu}>
      <div className={classes.scroller} ref={setScroller}>
        {tracks.length === 0 ? (
          <Typography className={classes.empty}>
            {translate('ra.navigation.no_results', { _: 'No results found' })}
          </Typography>
        ) : (
          <Table
            size="small"
            className={classes.table}
            style={{ width: tableWidth }}
            ref={tableRef}
          >
            <colgroup>
              <col style={{ width: checkboxWidth }} />
              {columns.map((column, index) => (
                <col
                  key={column.source}
                  ref={(el) => (colRefs.current[column.source] = el)}
                  style={{ width: widths[index] }}
                />
              ))}
            </colgroup>
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox" className={classes.headerCell}>
                  <Checkbox
                    color="primary"
                    checked={allSelected}
                    indeterminate={selectedIds.length > 0 && !allSelected}
                    onChange={() =>
                      onSelectionChange(
                        allSelected ? [] : tracks.map((t) => t.id),
                      )
                    }
                  />
                </TableCell>
                {columns.map((column, index) => (
                  <TableCell
                    key={column.source}
                    align={column.numeric ? 'right' : 'left'}
                    className={classes.headerCell}
                    sortDirection={
                      sort.field === column.sortBy
                        ? sort.order.toLowerCase()
                        : false
                    }
                  >
                    <TableSortLabel
                      className={classes.sortLabel}
                      active={sort.field === column.sortBy}
                      direction={
                        sort.field === column.sortBy
                          ? sort.order.toLowerCase()
                          : 'asc'
                      }
                      onClick={() => onSort(column.sortBy)}
                    >
                      <span className={classes.headerText}>
                        {label(column)}
                      </span>
                    </TableSortLabel>
                    <div
                      className={classes.resizer}
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`${translate('browse.resizeColumn', {
                        _: 'Resize',
                      })} ${label(column)}`}
                      onMouseDown={(e) => startResize(e, index)}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={() => resetWidths(column.source)}
                    />
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {tracks.map((track, index) => (
                <TableRow
                  hover
                  key={track.id}
                  className={clsx(
                    classes.row,
                    selected.has(track.id) && classes.selected,
                  )}
                  onClick={(e) => handleRowClick(e, track, index)}
                  onDoubleClick={() => onPlay(track.id)}
                >
                  <TableCell padding="checkbox">
                    <Checkbox
                      color="primary"
                      checked={selected.has(track.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() =>
                        onSelectionChange(
                          selected.has(track.id)
                            ? selectedIds.filter((id) => id !== track.id)
                            : [...selectedIds, track.id],
                        )
                      }
                    />
                  </TableCell>
                  {columns.map((column) => (
                    <TableCell
                      key={column.source}
                      align={column.numeric ? 'right' : 'left'}
                      className={classes.cell}
                    >
                      {formatCell(column, track)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      <Menu
        open={columnMenu !== null}
        onClose={() => setColumnMenu(null)}
        anchorReference="anchorPosition"
        anchorPosition={columnMenu ?? undefined}
      >
        {trackColumns.map((column) => (
          <MenuItem
            key={column.source}
            dense
            onClick={() => onToggleColumn(column.source)}
          >
            <ListItemIcon>
              <Checkbox
                color="primary"
                edge="start"
                disableRipple
                checked={visibleColumns.includes(column.source)}
              />
            </ListItemIcon>
            <ListItemText primary={label(column)} />
          </MenuItem>
        ))}
        <Divider />
        <MenuItem
          dense
          disabled={Object.keys(userWidths).length === 0}
          onClick={() => {
            resetWidths()
            setColumnMenu(null)
          }}
        >
          <ListItemText
            primary={translate('browse.resetWidths', {
              _: 'Reset Column Widths',
            })}
          />
        </MenuItem>
      </Menu>
    </div>
  )
}

TrackTable.propTypes = {
  tracks: PropTypes.array.isRequired,
  loading: PropTypes.bool,
  sort: PropTypes.object.isRequired,
  onSort: PropTypes.func.isRequired,
  visibleColumns: PropTypes.array.isRequired,
  onToggleColumn: PropTypes.func.isRequired,
  selectedIds: PropTypes.array.isRequired,
  onSelectionChange: PropTypes.func.isRequired,
  onPlay: PropTypes.func.isRequired,
  widthsKey: PropTypes.string,
}

export default TrackTable
