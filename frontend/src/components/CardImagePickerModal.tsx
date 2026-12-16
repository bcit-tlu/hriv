import { useState, useMemo } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Radio from '@mui/material/Radio'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import LockIcon from '@mui/icons-material/Lock'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import { renewCardThumb } from '../tileTokenRenewal'
import type { Category, ImageItem } from '../types'
import CustomCoverField from './CustomCoverField'

interface FlatImage {
  image: ImageItem
  categoryLabel: string
  /** Inactive image, or filed under a hidden category/ancestor (#1609). */
  hidden: boolean
  /** Program- or group-restricted category/ancestor (#1609). */
  restricted: boolean
}

const HIDDEN_NOTE = 'Hidden images cannot be selected as covers.'
const RESTRICTED_NOTE =
  'Access to this image is restricted by program or group. Everyone who can view this category can see the cover. This does not change who can open the original image.'

function collectImages(
  cat: Category,
  parentLabel: string,
  ancestorHidden = false,
  ancestorRestricted = false,
): FlatImage[] {
  const label = parentLabel ? `${parentLabel} : ${cat.label}` : cat.label
  const hiddenHere = ancestorHidden || cat.status === 'hidden'
  const restrictedHere = ancestorRestricted || cat.programIds.length > 0 || cat.groupIds.length > 0
  const result: FlatImage[] = cat.images.map((img) => ({
    image: img,
    categoryLabel: label,
    hidden: hiddenHere || !img.active,
    restricted: restrictedHere,
  }))
  for (const child of cat.children) {
    result.push(...collectImages(child, label, hiddenHere, restrictedHere))
  }
  return result
}

interface CardImagePickerModalProps {
  open: boolean
  onClose: () => void
  onSave: (imageId: number | null, customCover?: string) => void
  category: Category
  parentHidden?: boolean
  currentImageId: number | null
}

export default function CardImagePickerModal({
  open,
  onClose,
  onSave,
  category,
  parentHidden = false,
  currentImageId,
}: CardImagePickerModalProps) {
  const [selectedId, setSelectedId] = useState<number | null | 'custom'>(
    category.hasCustomCover ? 'custom' : currentImageId,
  )
  const [upload, setUpload] = useState<string>()
  const [reading, setReading] = useState(false)

  const allImages = useMemo(
    () => collectImages(category, '', parentHidden),
    [category, parentHidden],
  )
  const selectedHidden = allImages.some(({ image, hidden }) => image.id === selectedId && hidden)

  const handleSave = () => {
    if (selectedId === 'custom') onSave(null, upload)
    else onSave(selectedId)
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Choose Card Image</DialogTitle>
      <DialogContent>
        <CustomCoverField
          canUpload
          current={category.hasCustomCover ? category.cardThumb : null}
          renewal={{ id: category.id, renewThumb: renewCardThumb }}
          selected={selectedId === 'custom'}
          onSelect={(value) => {
            setUpload(value)
            setSelectedId('custom')
          }}
          onReading={setReading}
        />
        {allImages.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
            No images available in this category or its sub-categories.
          </Typography>
        ) : (
          <TableContainer sx={{ maxHeight: 400 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell padding="checkbox" />
                  <TableCell>Name</TableCell>
                  <TableCell>Category</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {allImages.map(({ image, categoryLabel, hidden, restricted }) => (
                  <TableRow
                    key={image.id}
                    hover={!hidden}
                    selected={selectedId === image.id}
                    sx={{ cursor: hidden ? 'default' : 'pointer' }}
                    onClick={hidden ? undefined : () => setSelectedId(image.id)}
                  >
                    <TableCell padding="checkbox">
                      <Radio
                        size="small"
                        disabled={hidden}
                        inputProps={{ 'aria-label': image.name }}
                        checked={selectedId === image.id}
                        onChange={() => setSelectedId(image.id)}
                      />
                    </TableCell>
                    <TableCell>
                      <Box
                        component="span"
                        sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}
                      >
                        {image.name}
                        {(hidden || restricted) && (
                          <Tooltip title={hidden ? HIDDEN_NOTE : RESTRICTED_NOTE}>
                            <Box
                              component="span"
                              role="img"
                              aria-label={hidden ? HIDDEN_NOTE : RESTRICTED_NOTE}
                              data-testid="limited-visibility-icon"
                              sx={{ display: 'inline-flex', color: 'text.secondary' }}
                            >
                              {hidden ? (
                                <VisibilityOff fontSize="small" />
                              ) : (
                                <LockIcon sx={{ fontSize: 14 }} />
                              )}
                            </Box>
                          </Tooltip>
                        )}
                      </Box>
                    </TableCell>
                    <TableCell>{categoryLabel}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </DialogContent>
      <DialogActions>
        {selectedId != null && (
          <Button
            size="small"
            onClick={() => setSelectedId(null)}
            color="inherit"
            sx={{ mr: 'auto' }}
          >
            Clear
          </Button>
        )}
        <Button size="small" onClick={onClose}>
          Cancel
        </Button>
        <Button
          size="small"
          variant="contained"
          disabled={reading || selectedHidden || (selectedId === 'custom' && !upload)}
          onClick={handleSave}
        >
          Save
        </Button>
      </DialogActions>
    </Dialog>
  )
}
