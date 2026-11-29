import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import clsx from 'clsx'
import { useDispatch } from 'react-redux'
import { useHistory, useLocation } from 'react-router-dom'
import { useTranslate } from 'react-admin'
import { GlobalHotKeys } from 'react-hotkeys'
import {
  Chip,
  Dialog,
  Fade,
  IconButton,
  LinearProgress,
  Tooltip,
} from '@material-ui/core'
import { makeStyles } from '@material-ui/core/styles'
import SearchIcon from '@material-ui/icons/Search'
import CloseIcon from '@material-ui/icons/Close'
import { MdAlbum, MdMusicNote, MdPerson, MdQueueMusic } from 'react-icons/md'
import { keyMap } from '../hotkeys'
import { setTrack } from '../actions'
import { Artwork } from '../common/Artwork'
import { useGetHandleArtistClick } from '../common/useGetHandleArtistClick'
import {
  KINDS,
  LIST,
  MIN_QUERY_LENGTH,
  useGlobalSearch,
} from './useGlobalSearch'
import { scopeFromLocation, scopeLabel } from './searchScope'

const thumbSize = 40

const useStyles = makeStyles(
  (theme) => ({
    button: { color: 'inherit' },
    paper: {
      backgroundColor: theme.palette.background.default,
      color: theme.palette.text.primary,
    },
    close: {
      position: 'fixed',
      top: theme.spacing(1),
      right: theme.spacing(2),
      zIndex: 2,
    },
    column: {
      width: '100%',
      maxWidth: 720,
      margin: '0 auto',
      padding: theme.spacing(0, 2, 6),
      boxSizing: 'border-box',
      // The box starts mid-screen and rises to make room once there is something to show.
      paddingTop: '36vh',
      transition: 'padding-top 180ms ease-out',
      '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
    },
    columnSearching: { paddingTop: theme.spacing(6) },
    // Sticks while the results scroll under it.
    boxArea: {
      position: 'sticky',
      top: 0,
      zIndex: 1,
      padding: theme.spacing(1.5, 0, 1),
      backgroundColor: theme.palette.background.default,
    },
    box: {
      display: 'block',
      width: '100%',
      height: 52,
      boxSizing: 'border-box',
      padding: theme.spacing(0, 2),
      border: `1px solid ${theme.palette.divider}`,
      borderRadius: 8,
      outline: 'none',
      backgroundColor: theme.palette.common.white,
      color: 'rgba(0, 0, 0, 0.87)',
      fontFamily: 'inherit',
      fontSize: '1.25rem',
      textAlign: 'center',
      '&::placeholder': { color: 'rgba(0, 0, 0, 0.45)' },
      '&:focus': { borderColor: theme.palette.primary.main },
    },
    // Only a search that is actually slow gets a progress bar; a fast one would just flicker.
    progress: {
      height: 2,
      marginTop: theme.spacing(0.5),
      borderRadius: 1,
      opacity: 0,
    },
    progressVisible: { opacity: 1, transition: 'opacity 0s linear 300ms' },
    scope: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: theme.spacing(1),
      marginTop: theme.spacing(1),
      color: theme.palette.text.secondary,
      fontSize: '0.875rem',
    },
    hint: {
      marginTop: theme.spacing(1),
      textAlign: 'center',
      color: theme.palette.text.secondary,
      fontSize: '0.875rem',
    },
    sectionTitle: {
      margin: theme.spacing(3, 0, 1),
      padding: theme.spacing(0, 1),
      fontSize: '1.125rem',
      fontWeight: 700,
    },
    list: { margin: 0, padding: 0, listStyle: 'none' },
    row: {
      display: 'flex',
      alignItems: 'center',
      gap: theme.spacing(1.5),
      padding: theme.spacing(0.75, 1),
      borderRadius: 6,
      cursor: 'pointer',
    },
    rowActive: { backgroundColor: theme.palette.action.selected },
    thumb: {
      position: 'relative',
      flex: 'none',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: thumbSize,
      height: thumbSize,
      borderRadius: 4,
      overflow: 'hidden',
      backgroundColor: theme.palette.action.hover,
      color: theme.palette.text.disabled,
    },
    thumbRound: { borderRadius: '50%' },
    thumbImage: {
      position: 'absolute',
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
    },
    text: { flex: 1, minWidth: 0 },
    primary: {
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    },
    secondary: {
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      color: theme.palette.text.secondary,
      fontSize: '0.8125rem',
    },
    aside: {
      flex: 'none',
      maxWidth: '35%',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      color: theme.palette.text.secondary,
      fontStyle: 'italic',
      fontSize: '0.875rem',
    },
    more: {
      justifyContent: 'center',
      color: theme.palette.text.secondary,
      letterSpacing: '0.2em',
    },
  }),
  { name: 'NDGlobalSearch' },
)

const icons = {
  artist: MdPerson,
  song: MdMusicNote,
  album: MdAlbum,
  playlist: MdQueueMusic,
}

// What a row says: its name, a line under it, and the note on the right (the genre, where the
// thing has one).
const describe = {
  artist: (record) => ({
    primary: record.name,
    aside: record.genres?.map((g) => g.name).join(', '),
  }),
  song: (record) => ({
    primary: record.title,
    secondary: [record.artist, record.album].filter(Boolean).join(' · '),
    aside: record.genre,
  }),
  album: (record) => ({
    primary: record.name,
    secondary: [record.albumArtist, record.maxYear || null]
      .filter(Boolean)
      .join(' · '),
    aside: record.genre,
  }),
  playlist: (record, translate) => ({
    primary: record.name,
    secondary: record.ownerName,
    aside: translate('search.songCount', {
      smart_count: record.songCount || 0,
    }),
  }),
}

const pathTo = {
  album: (record) => `/album/${record.id}/show`,
  playlist: (record) => `/playlist/${record.id}/show`,
}

// A song shows its album's cover, so the tracks of an album share one image (and one cache
// entry, here and on the server) instead of each fetching its own copy. Having an albumArtist is
// what makes getCoverArtUrl treat the record as an album.
const artworkRecord = (kind, record) =>
  kind === 'song'
    ? { id: record.albumId, albumArtist: record.albumArtist || record.album }
    : record

const Thumb = ({ kind, record, classes }) => {
  const Icon = icons[kind]
  return (
    <div
      className={clsx(classes.thumb, kind === 'artist' && classes.thumbRound)}
    >
      <Icon size={22} />
      {/* The image, when there is one, simply covers the icon. */}
      {!record.imageAbsent && (
        <Artwork
          record={artworkRecord(kind, record)}
          size={thumbSize * 2}
          className={classes.thumbImage}
        />
      )}
    </div>
  )
}

const optionId = (index) => `nd-search-option-${index}`

const SearchPanel = ({ onClose }) => {
  const classes = useStyles()
  const translate = useTranslate()
  const dispatch = useDispatch()
  const history = useHistory()
  const artistLink = useGetHandleArtistClick()
  const location = useLocation()
  const [text, setText] = useState('')
  // Opened from a view of part of the library, the search starts out limited to that part; the
  // chip under the box (or Backspace in the empty box) widens it to everything.
  const pageScope = useMemo(
    () => scopeFromLocation(location),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [location.pathname, location.search],
  )
  const [scoped, setScoped] = useState(true)
  const scope = scoped ? pageScope : null
  const { query, results, loading, settled, error, loadMore } = useGlobalSearch(
    text,
    scope,
  )
  const [active, setActive] = useState(0)
  const listRef = useRef(null)

  // The sections flattened into the one list the arrow keys walk.
  const sections = useMemo(
    () =>
      KINDS.map((kind) => {
        const items = results[LIST[kind]].map((record) => ({ kind, record }))
        if (results.more[kind]) items.push({ kind, more: true })
        return { kind, items }
      }).filter((section) => section.items.length > 0),
    [results],
  )
  const items = useMemo(() => sections.flatMap((s) => s.items), [sections])

  // New results put the selection back on the top hit, so Enter always opens the best match.
  useEffect(() => setActive(0), [results.key])

  const activate = useCallback(
    (item) => {
      if (!item) return
      if (item.more) {
        loadMore(item.kind)
        return
      }
      if (item.kind === 'song') {
        dispatch(setTrack(item.record))
      } else if (item.kind === 'artist') {
        history.push(artistLink(item.record.id))
      } else {
        history.push(pathTo[item.kind](item.record))
      }
      onClose()
    },
    [artistLink, dispatch, history, loadMore, onClose],
  )

  const moveTo = (index) => {
    setActive(index)
    listRef.current
      ?.querySelector(`#${optionId(index)}`)
      ?.scrollIntoView?.({ block: 'nearest' })
  }

  const handleKeyDown = (e) => {
    // Enter and the arrows belong to the input method while it is composing.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' && items.length > 0) {
      e.preventDefault()
      moveTo(Math.min(active + 1, items.length - 1))
    } else if (e.key === 'ArrowUp' && items.length > 0) {
      e.preventDefault()
      moveTo(Math.max(active - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      activate(items[active])
    } else if (e.key === 'Backspace' && text === '' && scope) {
      setScoped(false)
    }
  }

  const searching = query.length > 0
  const sectionTitles = {
    artist: translate('resources.artist.name', { smart_count: 2 }),
    song: translate('resources.song.name', { smart_count: 2 }),
    album: translate('resources.album.name', { smart_count: 2 }),
    playlist: translate('resources.playlist.name', { smart_count: 2 }),
  }

  let index = -1
  return (
    <div className={clsx(classes.column, searching && classes.columnSearching)}>
      <Tooltip title={translate('ra.action.close')}>
        <IconButton
          className={classes.close}
          onClick={onClose}
          aria-label={translate('ra.action.close')}
        >
          <CloseIcon />
        </IconButton>
      </Tooltip>
      <div className={classes.boxArea}>
        <input
          className={classes.box}
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={translate('search.placeholder')}
          aria-label={translate('search.placeholder')}
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls="nd-search-results"
          aria-activedescendant={
            items.length > 0 ? optionId(active) : undefined
          }
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
        />
        <LinearProgress
          className={clsx(classes.progress, loading && classes.progressVisible)}
        />
      </div>

      {scope && (
        <div className={classes.scope}>
          {translate('search.scoped')}
          <Chip
            size="small"
            label={scopeLabel(scope, translate)}
            onDelete={() => setScoped(false)}
            deleteIcon={
              <CloseIcon aria-label={translate('search.everywhere')} />
            }
          />
        </div>
      )}
      {!searching && (
        <div className={classes.hint}>{translate('search.hint')}</div>
      )}
      {error && (
        <div className={classes.hint} role="alert">
          {translate('search.error')}
        </div>
      )}
      {!error &&
        settled &&
        query.length >= MIN_QUERY_LENGTH &&
        items.length === 0 && (
          <div className={classes.hint}>
            {translate('search.noResults', { query })}
          </div>
        )}

      <div id="nd-search-results" role="listbox" ref={listRef}>
        {sections.map((section) => (
          <div
            key={section.kind}
            role="group"
            aria-label={sectionTitles[section.kind]}
          >
            <h2 className={classes.sectionTitle}>
              {sectionTitles[section.kind]}
            </h2>
            <ul className={classes.list} role="presentation">
              {section.items.map((item) => {
                index += 1
                const i = index
                const rowProps = {
                  id: optionId(i),
                  role: 'option',
                  'aria-selected': i === active,
                  // Move, not enter: rows scrolling under a resting pointer must not steal
                  // the selection from the arrow keys.
                  onMouseMove: () => i !== active && setActive(i),
                  onClick: () => activate(item),
                }
                if (item.more) {
                  return (
                    <li
                      key="more"
                      {...rowProps}
                      className={clsx(
                        classes.row,
                        classes.more,
                        i === active && classes.rowActive,
                      )}
                      aria-label={translate('search.more', {
                        name: sectionTitles[section.kind],
                      })}
                      title={translate('search.more', {
                        name: sectionTitles[section.kind],
                      })}
                    >
                      •••
                    </li>
                  )
                }
                const { primary, secondary, aside } = describe[item.kind](
                  item.record,
                  translate,
                )
                return (
                  <li
                    key={item.record.id}
                    {...rowProps}
                    className={clsx(
                      classes.row,
                      i === active && classes.rowActive,
                    )}
                  >
                    <Thumb
                      kind={item.kind}
                      record={item.record}
                      classes={classes}
                    />
                    <div className={classes.text}>
                      <div className={classes.primary}>{primary}</div>
                      {secondary && (
                        <div className={classes.secondary}>{secondary}</div>
                      )}
                    </div>
                    {aside && <div className={classes.aside}>{aside}</div>}
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}

SearchPanel.propTypes = { onClose: PropTypes.func.isRequired }

// The app-wide search: "/" (or the app bar button) opens it over the whole page.
export const GlobalSearch = () => {
  const classes = useStyles()
  const translate = useTranslate()
  const [open, setOpen] = useState(false)
  const handleClose = useCallback(() => setOpen(false), [])

  const handlers = {
    FOCUS_SEARCH: useCallback((e) => {
      // Otherwise the "/" lands in the box that is about to take focus.
      e?.preventDefault()
      setOpen(true)
    }, []),
  }

  return (
    <>
      <GlobalHotKeys keyMap={keyMap} handlers={handlers} allowChanges />
      <Tooltip title={translate('search.open')}>
        <IconButton
          className={classes.button}
          onClick={() => setOpen(true)}
          aria-label={translate('search.open')}
        >
          <SearchIcon />
        </IconButton>
      </Tooltip>
      <Dialog
        fullScreen
        open={open}
        onClose={handleClose}
        TransitionComponent={Fade}
        transitionDuration={120}
        classes={{ paper: classes.paper }}
        aria-label={translate('search.open')}
      >
        {/* Mounted only while open, so every search starts from an empty box. */}
        <SearchPanel onClose={handleClose} />
      </Dialog>
    </>
  )
}
