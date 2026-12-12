import { useCallback, useEffect, useState } from 'react'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import {
  absorbCategoryIntoCollection,
  fetchCollectionDuplicatesReport,
  userMessage,
  type DuplicatesReportRow,
} from '../api'

/** What a successful conversion changed, so the app can refresh the tree. */
export interface AbsorbConversionInfo {
  collectionId: number
  categoryId: number
  categoryParentId: number | null
  previousFilingId: number
}

interface CollectionDuplicatesReportDialogProps {
  open: boolean
  onClose: () => void
  /** Called after each successful conversion so structure state can refresh. */
  onConverted?: (info: AbsorbConversionInfo) => Promise<void> | void
}

/** Human-readable difference list for a non-exact row. */
function differenceText(row: DuplicatesReportRow): string {
  const parts: string[] = []
  if (row.extra_in_category > 0) {
    parts.push(
      `category has ${row.extra_in_category} image${row.extra_in_category === 1 ? '' : 's'} not in the collection`,
    )
  }
  if (row.subcategory_count > 0) {
    parts.push(
      `category has ${row.subcategory_count} sub-categor${row.subcategory_count === 1 ? 'y' : 'ies'}`,
    )
  }
  if (row.category_collection_count > 0) {
    parts.push(
      `category holds ${row.category_collection_count} collection${row.category_collection_count === 1 ? '' : 's'}`,
    )
  }
  if (row.category.parent_id == null) {
    parts.push('the category is at the top level')
  }
  return parts.join('; ')
}

/**
 * One-category duplicates report (#2103, epic #2091 decision 15): sequence
 * course collections whose members all mirror one category. Nothing is
 * converted automatically — exact copies get a Convert action that asks
 * for confirmation and states the result; other rows describe what
 * differs. Opened from the Manage structure dialog.
 */
export default function CollectionDuplicatesReportDialog({
  open,
  onClose,
  onConverted,
}: CollectionDuplicatesReportDialogProps) {
  const [rows, setRows] = useState<DuplicatesReportRow[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [pendingConvert, setPendingConvert] = useState<DuplicatesReportRow | null>(null)
  const [converting, setConverting] = useState(false)
  const [convertError, setConvertError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    /* eslint-disable react-hooks/set-state-in-effect -- loading reset at effect start is the standard fetch pattern here */
    setRows(null)
    setLoadError(null)
    /* eslint-enable react-hooks/set-state-in-effect */
    fetchCollectionDuplicatesReport()
      .then((report) => {
        if (!cancelled) setRows(report)
      })
      .catch((err) => {
        if (!cancelled) setLoadError(userMessage(err, 'Failed to load the report.'))
      })
    return () => {
      cancelled = true
    }
  }, [open, reloadToken])

  const retryLoad = useCallback(() => setReloadToken((t) => t + 1), [])

  const handleConfirmConvert = useCallback(async () => {
    if (pendingConvert == null) return
    setConverting(true)
    setConvertError(null)
    try {
      await absorbCategoryIntoCollection(pendingConvert.collection.id, pendingConvert.category.id)
    } catch (err) {
      setConvertError(userMessage(err, 'Failed to convert.'))
      setConverting(false)
      return
    }
    setRows((prev) =>
      prev == null ? prev : prev.filter((r) => r.collection.id !== pendingConvert.collection.id),
    )
    setPendingConvert(null)
    setConverting(false)
    await onConverted?.({
      collectionId: pendingConvert.collection.id,
      categoryId: pendingConvert.category.id,
      categoryParentId: pendingConvert.category.parent_id,
      previousFilingId: pendingConvert.collection.category_id,
    })
  }, [pendingConvert, onConverted])

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
        <DialogTitle>One-category duplicates</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 1 }}>
            These course collections mirror a single category — the category and the collection show
            the same images. Exact copies can be converted in one step: the images move into the
            collection, the collection takes the category&apos;s place, and the category is removed.
          </DialogContentText>
          {rows == null && loadError == null && (
            <DialogContentText color="text.secondary">
              <em>Loading…</em>
            </DialogContentText>
          )}
          {loadError != null && (
            <>
              <DialogContentText color="error">{loadError}</DialogContentText>
              <Button size="small" onClick={retryLoad}>
                Retry
              </Button>
            </>
          )}
          {rows != null && rows.length === 0 && (
            <DialogContentText color="text.secondary">
              <em>No collections mirror a single category.</em>
            </DialogContentText>
          )}
          {rows != null && rows.length > 0 && (
            <List dense disablePadding>
              {rows.map((row) => (
                <ListItem
                  key={row.collection.id}
                  secondaryAction={
                    row.exact_copy ? (
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={() => {
                          setConvertError(null)
                          setPendingConvert(row)
                        }}
                      >
                        Convert
                      </Button>
                    ) : undefined
                  }
                >
                  <ListItemText
                    primary={
                      <>
                        <strong>{row.collection.name}</strong> — mirrors category{' '}
                        <strong>{row.category.label}</strong> ({row.member_count} image
                        {row.member_count === 1 ? '' : 's'})
                      </>
                    }
                    secondary={
                      row.exact_copy
                        ? 'Exact copy — the collection can absorb the category'
                        : differenceText(row)
                    }
                  />
                </ListItem>
              ))}
            </List>
          )}
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={onClose}>
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Conversion confirmation (#2103): states exactly what the one-step
          conversion does before it runs. */}
      <Dialog open={pendingConvert != null} onClose={() => setPendingConvert(null)}>
        <DialogTitle>Convert duplicate collection</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Convert <strong>{pendingConvert?.collection.name}</strong> by absorbing the category{' '}
            <strong>{pendingConvert?.category.label}</strong>?
          </DialogContentText>
          <DialogContentText sx={{ mt: 1 }}>
            The category&apos;s images already mirror in this collection — they move into it as
            their home; the order, saved views and labels are kept. The collection takes the
            category&apos;s place in the structure and adopts its restrictions and visibility. The
            category is removed. Which students can open which images does not change.
          </DialogContentText>
          {convertError != null && (
            <DialogContentText sx={{ mt: 1 }} color="error">
              {convertError}
            </DialogContentText>
          )}
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={() => setPendingConvert(null)} disabled={converting}>
            Cancel
          </Button>
          <Button
            size="small"
            onClick={() => void handleConfirmConvert()}
            variant="contained"
            disabled={converting}
          >
            Convert
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
