import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Alert, Box, Button, IconButton, Paper, Stack, Tooltip, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { markerAccentColor, markerFavouriteButtonSx } from '../theme'
import { Edit, Label, LabelOff, Room, Star, StarBorder } from '@mui/icons-material'
import { ApiError, fetchBoards, fetchMarker, updateMarker, userMessage } from '../api'
import { markerOnBoard } from '../boardUtils'
import type { ApiBoardSummary, ApiMarker } from '../types'
import type { MarkerVisibilityPrefs } from '../useMarkerVisibilityPrefs'

import { markerPanelSx } from './markerPanelStyles'
import MarkerFormDialog from './MarkerFormDialog'

export default function MarkerInfoCard({
  item,
  container,
  chromeRoot,
  onClose,
  onEdit,
  editing = false,
  userId,
  prefs,
  labelShown,
  onCancelEdit,
  onChanged,
}: {
  item: ApiMarker
  container: HTMLElement
  /** Bounds the data-hriv-canvas-ui outside-press exemption to this viewer's
   *  own chrome — without it, pins and panels in a second (Synchronized)
   *  viewer would count as "inside" and never dismiss this card. Defaults to
   *  the portal container. */
  chromeRoot?: HTMLElement | null
  onClose: () => void
  onEdit: (item: ApiMarker) => void
  editing?: boolean
  userId?: number
  /** Viewer marker/label visibility preferences — drives the per-Marker label
   *  toggle left of the favourite star. Omitted in non-viewer embeds. */
  prefs?: MarkerVisibilityPrefs
  /** Live label state including attention, so the toggle icon never
   *  disagrees with the canvas (#2046). Falls back to the saved preference
   *  when omitted. */
  labelShown?: boolean
  onCancelEdit?: () => void
  onChanged?: () => Promise<void> | void
}) {
  const cardRef = useRef<HTMLElement>(null)
  const [boards, setBoards] = useState<ApiBoardSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [savedItem, setSavedItem] = useState<ApiMarker | null>(null)
  const [busy, setBusy] = useState(false)
  const [favouriteError, setFavouriteError] = useState<string | null>(null)
  const [favouriteConflict, setFavouriteConflict] = useState(false)
  const current = savedItem?.id === item.id && savedItem.version > item.version ? savedItem : item
  const markerVis = prefs?.visibilityFor(current)
  const labelOn = labelShown ?? markerVis?.labelVisible ?? false
  const changeFavourite = async (reload = false) => {
    setBusy(true)
    setFavouriteError(null)
    try {
      const updated = reload
        ? await fetchMarker(current.id)
        : await updateMarker(current.id, {
            version: current.version,
            favourite: !current.favourite,
          })
      setSavedItem(updated)
      setFavouriteConflict(false)
      await onChanged?.()
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setFavouriteConflict(true)
        setFavouriteError('This Marker changed. Reload current values before trying again.')
      } else
        setFavouriteError(
          userMessage(err, reload ? 'Unable to reload Marker.' : 'Unable to change favourite.'),
        )
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    const document = container.ownerDocument
    const outside = (event: PointerEvent) => {
      if (editing || !(event.target instanceof Element)) return
      // Presses on this viewer's chrome (drawer, panel, menus, toolbar) are
      // not canvas presses — dismissing on them would clear selection
      // mid-gesture before the control's own click handler runs. Chrome in
      // another viewer's subtree does not count (Synchronized panes).
      const chrome = event.target.closest('[data-hriv-canvas-ui]')
      const ownChrome = chrome != null && (chromeRoot ?? container).contains(chrome)
      if (!cardRef.current?.contains(event.target) && !ownChrome) onClose()
    }
    const escape = (event: KeyboardEvent) => {
      if (!editing && event.key === 'Escape' && !event.defaultPrevented) {
        event.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [container, chromeRoot, editing, onClose])
  useEffect(() => {
    if (editing) return
    let cancelled = false
    fetchBoards().then(
      (rows) => {
        if (!cancelled) {
          setError(null)
          setBoards(rows)
          setLoaded(true)
        }
      },
      (err) => {
        if (!cancelled) setError(userMessage(err, 'Unable to load Board names.'))
      },
    )
    return () => {
      cancelled = true
    }
  }, [item.id, editing])
  return createPortal(
    <Paper
      ref={cardRef}
      component="section"
      aria-label="Marker information"
      data-hriv-canvas-ui
      elevation={8}
      sx={{ ...markerPanelSx, p: 2 }}
    >
      {editing && current.permissions.can_edit ? (
        <MarkerFormDialog
          key={item.id}
          inline
          imageId={item.image_id}
          item={current}
          view={item}
          userId={userId}
          container={container}
          onChanged={() => onChanged?.()}
          onClose={onCancelEdit ?? onClose}
          onEscape={onClose}
        />
      ) : (
        <>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flex: 1, minWidth: 0 }}>
              <Room sx={{ color: markerAccentColor }} />
              <Typography
                component="h2"
                variant="subtitle1"
                sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
              >
                {current.title}
              </Typography>
              {current.permissions.can_edit && (
                <Tooltip title="Edit Marker">
                  <IconButton
                    size="small"
                    aria-label={`Edit ${current.title}`}
                    disabled={favouriteConflict}
                    onClick={() => {
                      if (!busy) onEdit(current)
                    }}
                    sx={{ flexShrink: 0 }}
                  >
                    <Edit fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
            </Box>
            {markerVis && (
              <Tooltip
                title={
                  !markerVis.markerVisible
                    ? 'Labels follow marker visibility'
                    : labelOn
                      ? 'Hide label'
                      : 'Show label'
                }
              >
                <span>
                  <IconButton
                    size="small"
                    aria-label={`${current.title} label`}
                    aria-pressed={markerVis.markerVisible ? labelOn : false}
                    disabled={!markerVis.markerVisible}
                    onClick={() =>
                      prefs?.setItem(current, 'labelVisible', !labelOn, { user: true })
                    }
                    sx={{ flexShrink: 0 }}
                  >
                    {markerVis.markerVisible && labelOn ? (
                      <Label fontSize="small" />
                    ) : (
                      <LabelOff fontSize="small" />
                    )}
                  </IconButton>
                </span>
              </Tooltip>
            )}
            {current.permissions.can_edit ? (
              <Tooltip title={current.favourite ? 'Remove favourite' : 'Add favourite'}>
                <IconButton
                  size="small"
                  aria-label="Favourite"
                  aria-pressed={current.favourite}
                  disabled={busy || favouriteConflict}
                  onClick={() => void changeFavourite()}
                  sx={markerFavouriteButtonSx(current.favourite)}
                >
                  {current.favourite ? (
                    <Star sx={{ color: 'common.white' }} fontSize="small" />
                  ) : (
                    <StarBorder sx={{ color: 'common.white' }} fontSize="small" />
                  )}
                </IconButton>
              </Tooltip>
            ) : (
              <Tooltip title={current.favourite ? 'Favourite' : 'Not favourited'}>
                <Box
                  component="span"
                  role="img"
                  aria-label={current.favourite ? 'Favourite' : 'Not favourited'}
                  sx={{
                    display: 'inline-flex',
                    flexShrink: 0,
                    p: 0.5,
                    borderRadius: '50%',
                    bgcolor: (theme) =>
                      current.favourite
                        ? markerAccentColor(theme)
                        : alpha(theme.palette.common.black, 0.55),
                  }}
                >
                  {current.favourite ? (
                    <Star sx={{ color: 'common.white' }} fontSize="small" />
                  ) : (
                    <StarBorder sx={{ color: 'common.white' }} fontSize="small" />
                  )}
                </Box>
              </Tooltip>
            )}
          </Box>
          <Stack spacing={1} sx={{ mt: 0.5 }}>
            {favouriteError && (
              <Alert
                severity="error"
                action={
                  favouriteConflict ? (
                    <Button
                      size="small"
                      color="inherit"
                      disabled={busy}
                      onClick={() => void changeFavourite(true)}
                    >
                      Reload current
                    </Button>
                  ) : undefined
                }
              >
                {favouriteError}
              </Alert>
            )}
            {current.description && (
              <Typography
                variant="caption"
                component="p"
                sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              >
                {current.description}
              </Typography>
            )}
            {error ? (
              <Alert severity="error">{error}</Alert>
            ) : (
              <Typography variant="caption" component="p" color="text.secondary">
                {boards
                  .filter((board) => markerOnBoard(current, board.id))
                  .map((board) => board.name)
                  .join(' · ') || (loaded ? 'No visible Boards' : 'Loading Boards…')}
              </Typography>
            )}
          </Stack>
        </>
      )}
    </Paper>,
    container,
  )
}
