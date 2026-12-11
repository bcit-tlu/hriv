import { useCallback, useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import Paper from '@mui/material/Paper'
import Snackbar from '@mui/material/Snackbar'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TablePagination from '@mui/material/TablePagination'
import TableRow from '@mui/material/TableRow'
import Typography from '@mui/material/Typography'
import RestoreIcon from '@mui/icons-material/Restore'
import DeleteForeverIcon from '@mui/icons-material/DeleteForever'
import { visuallyHidden } from '@mui/utils'
import {
  ApiError,
  fetchCategoryTree,
  fetchRecycleBinImages,
  purgeRecycleBinImages,
  restoreRecycleBinImages,
  userMessage,
  type RecycleBinImage,
} from '../api'
import { apiTreeToCategory } from '../useBrowseData'
import { formatFileSize, formatRelativeTime } from '../formatUtils'
import type { Category } from '../types'
import CategoryPickerSelect from './CategoryPickerSelect'
import type { PickerDestination } from './categoryOptionUtils'

const ROWS_PER_PAGE_OPTIONS = [25, 50, 100]

/** True when the restore failed because the image's original category is
 *  gone — the UI then asks for an explicit destination. */
function isOriginalCategoryMissing(err: unknown): boolean {
  return err instanceof ApiError && err.status === 422 && err.detail === 'original_category_missing'
}

/**
 * The admin recycle bin (epic #2084): paged table of binned images with
 * row/bulk Restore and Delete permanently, plus a header Empty action.
 * Rendered only when `GET /api/features` reports `recycle_bin: true` — the
 * backend answers 404 without the flag, and non-admins never reach the
 * Admin page.
 */
export default function RecentlyDeletedSection({
  collectionHomesEnabled = false,
}: {
  collectionHomesEnabled?: boolean
}) {
  const [items, setItems] = useState<RecycleBinImage[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [rowsPerPage, setRowsPerPage] = useState(50)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
  const [busy, setBusy] = useState(false)

  const [snack, setSnack] = useState<string | null>(null)

  // Pending confirmations
  const [pendingPurge, setPendingPurge] = useState<RecycleBinImage[] | null>(null)
  // Exact ids confirmed for Empty — bound at dialog-open time so images
  // binned afterwards are never silently purged.
  const [pendingEmptyIds, setPendingEmptyIds] = useState<number[] | null>(null)
  const [pickerFor, setPickerFor] = useState<number[] | null>(null)
  const [pickerDestination, setPickerDestination] = useState<PickerDestination>({ kind: 'root' })
  const [pickerCategories, setPickerCategories] = useState<Category[] | null>(null)

  const reload = useCallback(
    async (pageOverride?: number, perPageOverride?: number) => {
      let effectivePage = pageOverride ?? page
      const perPage = perPageOverride ?? rowsPerPage
      setLoading(true)
      setError(null)
      try {
        let data = await fetchRecycleBinImages(perPage, effectivePage * perPage)
        // Deleting the last rows of a page can leave it empty — step back.
        while (data.items.length === 0 && data.total > 0 && effectivePage > 0) {
          effectivePage -= 1
          data = await fetchRecycleBinImages(perPage, effectivePage * perPage)
        }
        if (effectivePage !== page) setPage(effectivePage)
        setItems(data.items)
        setTotal(data.total)
        setSelected(new Set())
      } catch (err) {
        setError(userMessage(err, 'Failed to load Recently deleted.'))
      } finally {
        setLoading(false)
      }
    },
    [page, rowsPerPage],
  )

  useEffect(() => {
    void reload() // eslint-disable-line react-hooks/set-state-in-effect -- standard data-fetch trigger on dependency change
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload identity covers page/rowsPerPage
  }, [page, rowsPerPage])

  const describeDrops = useCallback(
    (result: { dropped_memberships: { collection_name: string | null; reason: string }[] }) => {
      if (result.dropped_memberships.length === 0) return ''
      const names = result.dropped_memberships.map(
        (m) => m.collection_name ?? 'a private collection',
      )
      return (
        ' ' +
        (result.dropped_memberships.length === 1
          ? `It no longer fits in ${names[0]} (full synchronized collection), so that membership was dropped.`
          : `Some memberships were dropped from full synchronized collections: ${names.join(', ')}.`)
      )
    },
    [],
  )

  const runRestore = useCallback(
    async (
      imageIds: number[],
      categoryId?: number | null,
      fallbackCategoryId?: number | null,
      collectionId?: number,
    ) => {
      setBusy(true)
      try {
        const result = await restoreRecycleBinImages(
          imageIds,
          categoryId,
          fallbackCategoryId,
          collectionId,
        )
        setSnack(
          `Restored ${imageIds.length === 1 ? '1 image' : `${imageIds.length} images`}.` +
            describeDrops(result),
        )
        setPickerFor(null)
        await reload()
      } catch (err) {
        if (
          categoryId === undefined &&
          fallbackCategoryId === undefined &&
          collectionId === undefined &&
          isOriginalCategoryMissing(err)
        ) {
          setPickerFor(imageIds)
          setPickerDestination({ kind: 'root' })
        } else {
          setSnack(userMessage(err, 'Failed to restore.'))
        }
      } finally {
        setBusy(false)
      }
    },
    [describeDrops, reload],
  )

  // The picker needs the category tree; fetch it lazily on first open.
  useEffect(() => {
    if (pickerFor === null || pickerCategories !== null) return
    let cancelled = false
    fetchCategoryTree()
      .then((tree) => {
        if (!cancelled) setPickerCategories((tree ?? []).map(apiTreeToCategory))
      })
      .catch(() => {
        if (!cancelled) setSnack('Failed to load categories.')
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot lazy load
  }, [pickerFor])

  const runPurge = useCallback(
    async (images: RecycleBinImage[]) => {
      setBusy(true)
      try {
        await purgeRecycleBinImages(images.map((img) => img.id))
        setSnack(
          images.length === 1
            ? `Permanently deleted ${images[0].name}.`
            : `Permanently deleted ${images.length} images.`,
        )
        setPendingPurge(null)
        await reload()
      } catch (err) {
        setSnack(userMessage(err, 'Failed to delete permanently.'))
      } finally {
        setBusy(false)
      }
    },
    [reload],
  )

  // Fetch the full bin at click time and confirm exactly those ids — a
  // stale list count must never silently widen a permanent purge.
  const startEmpty = useCallback(async () => {
    setBusy(true)
    try {
      const ids: number[] = []
      let expected = Number.POSITIVE_INFINITY
      while (ids.length < expected) {
        const data = await fetchRecycleBinImages(200, ids.length)
        if (data.items.length === 0) break
        expected = data.total
        ids.push(...data.items.map((img) => img.id))
      }
      if (ids.length === 0) {
        setSnack('Recently deleted is already empty.')
      } else {
        setPendingEmptyIds(ids)
      }
    } catch (err) {
      setSnack(userMessage(err, 'Failed to load Recently deleted.'))
    } finally {
      setBusy(false)
    }
  }, [])

  const runEmpty = useCallback(async () => {
    setBusy(true)
    try {
      await purgeRecycleBinImages(pendingEmptyIds ?? [])
      setSnack('Recently deleted emptied.')
      setPendingEmptyIds(null)
      await reload()
    } catch (err) {
      setSnack(userMessage(err, 'Failed to empty Recently deleted.'))
    } finally {
      setBusy(false)
    }
  }, [pendingEmptyIds, reload])

  const selectedImages = useMemo(
    () => items.filter((img) => selected.has(img.id)),
    [items, selected],
  )

  const toggleSelected = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const allSelected = items.length > 0 && selected.size === items.length
  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(items.map((img) => img.id)))
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
        <Typography variant="h6">Recently deleted</Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            size="small"
            variant="outlined"
            startIcon={<RestoreIcon />}
            aria-label="Restore selected"
            disabled={busy || selectedImages.length === 0}
            onClick={() => void runRestore(selectedImages.map((img) => img.id))}
          >
            Restore
          </Button>
          <Button
            size="small"
            variant="contained"
            color="error"
            startIcon={<DeleteForeverIcon />}
            aria-label="Delete selected permanently"
            disabled={busy || selectedImages.length === 0}
            onClick={() => setPendingPurge(selectedImages)}
          >
            Delete permanently
          </Button>
          <Button
            size="small"
            variant="contained"
            color="error"
            aria-label="Empty Recently deleted"
            disabled={busy || total === 0}
            onClick={() => void startEmpty()}
          >
            Empty
          </Button>
        </Box>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress size={28} aria-label="Loading Recently deleted" />
        </Box>
      ) : items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          Nothing has been deleted.
        </Typography>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" aria-label="Recently deleted images">
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox">
                  <Checkbox
                    size="small"
                    checked={allSelected}
                    indeterminate={selected.size > 0 && !allSelected}
                    onChange={toggleAll}
                    inputProps={{ 'aria-label': 'Select all' }}
                  />
                </TableCell>
                <TableCell>
                  <Box component="span" sx={visuallyHidden}>
                    Preview
                  </Box>
                </TableCell>
                <TableCell>Name</TableCell>
                <TableCell>Original location</TableCell>
                <TableCell>Deleted by</TableCell>
                <TableCell>Deleted</TableCell>
                <TableCell>Size</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((img) => (
                <TableRow key={img.id} hover>
                  <TableCell padding="checkbox">
                    <Checkbox
                      size="small"
                      checked={selected.has(img.id)}
                      onChange={() => toggleSelected(img.id)}
                      inputProps={{ 'aria-label': `Select ${img.name}` }}
                    />
                  </TableCell>
                  <TableCell padding="none" sx={{ width: 56 }}>
                    {img.thumb && (
                      <Box
                        component="img"
                        src={img.thumb}
                        alt=""
                        sx={{ width: 48, height: 36, objectFit: 'cover', borderRadius: 0.5 }}
                      />
                    )}
                  </TableCell>
                  <TableCell>{img.name}</TableCell>
                  <TableCell>{img.original_location ?? 'Browse root'}</TableCell>
                  <TableCell>{img.deleted_by ?? '—'}</TableCell>
                  <TableCell title={new Date(img.deleted_at).toLocaleString()}>
                    {formatRelativeTime(img.deleted_at)}
                  </TableCell>
                  <TableCell>
                    {img.file_size != null ? formatFileSize(img.file_size) : '—'}
                  </TableCell>
                  <TableCell align="right">
                    <Button
                      size="small"
                      startIcon={<RestoreIcon />}
                      disabled={busy}
                      onClick={() => void runRestore([img.id])}
                    >
                      Restore
                    </Button>
                    <Button
                      size="small"
                      color="error"
                      startIcon={<DeleteForeverIcon />}
                      disabled={busy}
                      onClick={() => setPendingPurge([img])}
                    >
                      Delete permanently
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePagination
            component="div"
            count={total}
            page={page}
            rowsPerPage={rowsPerPage}
            rowsPerPageOptions={ROWS_PER_PAGE_OPTIONS}
            onPageChange={(_event, next) => setPage(next)}
            onRowsPerPageChange={(event) => {
              setRowsPerPage(Number(event.target.value))
              setPage(0)
            }}
          />
        </TableContainer>
      )}

      {/* Restore destination picker — only when the original location is gone */}
      <Dialog
        open={pickerFor !== null}
        onClose={() => !busy && setPickerFor(null)}
        maxWidth="xs"
        fullWidth
        aria-label="Choose restore destination"
      >
        <DialogTitle>Choose a destination</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <DialogContentText>
            {collectionHomesEnabled
              ? 'The original location no longer exists or can no longer hold images.'
              : 'The original category no longer exists.'}{' '}
            Choose where{' '}
            {pickerFor?.length === 1 ? 'the image' : `the ${pickerFor?.length ?? 0} images`} should
            be restored.
          </DialogContentText>
          {pickerCategories !== null && (
            <CategoryPickerSelect
              categories={pickerCategories}
              value={pickerDestination}
              onChange={(d) => setPickerDestination(d ?? { kind: 'root' })}
              label="Destination"
              includeRoot
              rootLabel="Browse root"
              includeCollections={collectionHomesEnabled}
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={() => setPickerFor(null)} disabled={busy}>
            Cancel
          </Button>
          <Button
            size="small"
            variant="contained"
            disabled={busy || pickerCategories === null}
            onClick={() =>
              void runRestore(
                pickerFor ?? [],
                undefined,
                pickerDestination.kind === 'collection'
                  ? undefined
                  : pickerDestination.kind === 'category'
                    ? pickerDestination.categoryId
                    : null,
                pickerDestination.kind === 'collection'
                  ? pickerDestination.collectionId
                  : undefined,
              )
            }
          >
            Restore
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete permanently confirmation */}
      <Dialog
        open={pendingPurge !== null}
        onClose={() => !busy && setPendingPurge(null)}
        maxWidth="xs"
        fullWidth
        aria-label="Confirm permanent deletion"
      >
        <DialogTitle>Delete permanently</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {pendingPurge?.length === 1
              ? `Permanently delete ${pendingPurge[0].name}?`
              : `Permanently delete ${pendingPurge?.length ?? 0} images?`}{' '}
            This cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={() => setPendingPurge(null)} disabled={busy}>
            Cancel
          </Button>
          <Button
            size="small"
            color="error"
            variant="contained"
            disabled={busy}
            onClick={() => void runPurge(pendingPurge ?? [])}
          >
            Delete permanently
          </Button>
        </DialogActions>
      </Dialog>

      {/* Empty confirmation */}
      <Dialog
        open={pendingEmptyIds !== null}
        onClose={() => !busy && setPendingEmptyIds(null)}
        maxWidth="xs"
        fullWidth
        aria-label="Confirm emptying Recently deleted"
      >
        <DialogTitle>Empty Recently deleted</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Permanently delete all {pendingEmptyIds?.length ?? 0}{' '}
            {(pendingEmptyIds?.length ?? 0) === 1 ? 'image' : 'images'} in Recently deleted? This
            cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={() => setPendingEmptyIds(null)} disabled={busy}>
            Cancel
          </Button>
          <Button
            size="small"
            color="error"
            variant="contained"
            disabled={busy}
            onClick={() => void runEmpty()}
          >
            Empty
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={snack !== null}
        autoHideDuration={8000}
        onClose={() => setSnack(null)}
        message={snack}
      />
    </Box>
  )
}
