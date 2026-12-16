import { memo, useCallback, useMemo, useRef, useState } from 'react'
import Box from '@mui/material/Box'
import { alpha } from '@mui/material/styles'
import Card from '@mui/material/Card'
import CardActionArea from '@mui/material/CardActionArea'
import CardContent from '@mui/material/CardContent'
import Chip from '@mui/material/Chip'
import IconButton from '@mui/material/IconButton'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove'
import EditIcon from '@mui/icons-material/Edit'
import FolderIcon from '@mui/icons-material/Folder'
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined'
import ImageIcon from '@mui/icons-material/Image'
import VisibilityOff from '@mui/icons-material/VisibilityOff'

import type { ApiImage } from '../api'
import { fetchCategory } from '../api'
import type { Category, Group, Program } from '../types'
import { useColorMode } from '../useColorMode'
import { getVisibilityColors } from '../theme'
import { getInheritedRestrictionSx } from '../restrictionStyles'
import CardImagePickerModal from './CardImagePickerModal'
import RenewingThumbnail from './RenewingThumbnail'

/** Card-cover thumbs are keyed by category id, so an expired token is
 *  renewed via the category record — never ``GET /api/images/{id}``, which
 *  404s for students on images they cannot see (#1609). */
function renewCardThumb(id: number): Promise<{ id: number; thumb: string | null }> {
  return fetchCategory(id).then((c) => ({ id: c.id, thumb: c.card_thumb ?? null }))
}

/** Count all descendant subcategories recursively. */
function countAllSubcategories(cat: Category): number {
  let count = cat.children.length
  for (const child of cat.children) {
    count += countAllSubcategories(child)
  }
  return count
}

/** Count all images in a category and all its descendants. */
function countAllImages(cat: Category): number {
  let count = cat.images.length
  for (const child of cat.children) {
    count += countAllImages(child)
  }
  return count
}

/** Count all collections filed in a category and its descendants (#1529). */
function countAllCollections(cat: Category): number {
  let count = cat.collections.length
  for (const child of cat.children) {
    count += countAllCollections(child)
  }
  return count
}

interface CategoryTileProps {
  category: Category
  onClick: (category: Category) => void
  onMove?: (category: Category) => void
  onSetCardImage?: (categoryId: number, imageId: number | null, customCover?: string) => void
  onEditName?: (category: Category) => void
  onImageRenewed?: (image: ApiImage) => void
  programs: Program[]
  /** Effective program restriction inherited from ancestor categories. */
  inheritedProgramIds?: number[]
  groups?: Group[]
  /** Effective group restriction inherited from ancestor categories. */
  inheritedGroupIds?: number[]
  /** When true the parent category (or an ancestor) is hidden, so this tile is desaturated. */
  parentHidden?: boolean
  /** Called when native files are dropped onto this category tile. */
  onDropFiles?: (categoryId: number, files: File[]) => void
}

function CategoryTile({
  category,
  onClick,
  onMove,
  onSetCardImage,
  onEditName,
  programs,
  inheritedProgramIds = [],
  groups = [],
  inheritedGroupIds = [],
  parentHidden = false,
  onDropFiles,
}: CategoryTileProps) {
  const { mode } = useColorMode()
  const visColors = getVisibilityColors(mode)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const dragCounter = useRef(0)

  const subCategoryCount = useMemo(() => countAllSubcategories(category), [category])
  const imageCount = useMemo(() => countAllImages(category), [category])
  const collectionCount = useMemo(() => countAllCollections(category), [category])

  const detailParts: string[] = []
  if (subCategoryCount > 0) {
    detailParts.push(
      `${subCategoryCount} sub-${subCategoryCount === 1 ? 'category' : 'categories'}`,
    )
  }
  if (imageCount > 0) {
    detailParts.push(`${imageCount} ${imageCount === 1 ? 'image' : 'images'}`)
  }
  if (collectionCount > 0) {
    detailParts.push(`${collectionCount} ${collectionCount === 1 ? 'collection' : 'collections'}`)
  }
  const detailText = detailParts.length > 0 ? detailParts.join(' \u00b7 ') : 'Empty'

  const programChips = category.programIds
    .map((pid) => programs.find((p) => p.id === pid))
    .filter((p): p is Program => p != null)
    .sort((a, b) => a.name.localeCompare(b.name))

  const inheritedProgramChips = inheritedProgramIds
    .filter((pid) => !category.programIds.includes(pid))
    .map((pid) => programs.find((p) => p.id === pid))
    .filter((p): p is Program => p != null)
    .sort((a, b) => a.name.localeCompare(b.name))

  const groupChips = category.groupIds
    .map((gid) => groups.find((g) => g.id === gid))
    .filter((g): g is Group => g != null)
    .sort((a, b) => a.name.localeCompare(b.name))

  const inheritedGroupChips = inheritedGroupIds
    .filter((gid) => !category.groupIds.includes(gid))
    .map((gid) => groups.find((g) => g.id === gid))
    .filter((g): g is Group => g != null)
    .sort((a, b) => a.name.localeCompare(b.name))

  // The cover comes from the server-resolved ``cardThumb`` (#1609): it is
  // emitted even when the pinned image is inactive or under a hidden /
  // restricted subtree, and never grants tile access beyond the thumbnail.
  const cardThumb = category.cardThumb ?? null
  const tileHidden = parentHidden || category.status === 'hidden'

  const isDropTarget = onDropFiles != null

  const isAcceptedDrag = useCallback((e: React.DragEvent) => {
    return e.dataTransfer.types.includes('Files')
  }, [])

  const handleDragEnter = useCallback(
    (e: React.DragEvent) => {
      if (!isAcceptedDrag(e)) return
      e.preventDefault()
      dragCounter.current += 1
      if (dragCounter.current === 1) setDragOver(true)
    },
    [isAcceptedDrag],
  )

  const handleDragLeave = useCallback(
    (e: React.DragEvent) => {
      if (!isAcceptedDrag(e)) return
      dragCounter.current -= 1
      if (dragCounter.current === 0) setDragOver(false)
    },
    [isAcceptedDrag],
  )

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      if (!isAcceptedDrag(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },
    [isAcceptedDrag],
  )

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      dragCounter.current = 0
      setDragOver(false)

      if (e.dataTransfer.types.includes('Files') && onDropFiles) {
        e.stopPropagation()
        onDropFiles(category.id, Array.from(e.dataTransfer.files))
      }
    },
    [category.id, onDropFiles],
  )

  return (
    <>
      <Card
        data-testid="category-tile"
        elevation={dragOver ? 8 : 2}
        onDragEnter={isDropTarget ? handleDragEnter : undefined}
        onDragLeave={isDropTarget ? handleDragLeave : undefined}
        onDragOver={isDropTarget ? handleDragOver : undefined}
        onDrop={isDropTarget ? handleDrop : undefined}
        sx={{
          width: '100%',
          maxWidth: 300,
          position: 'relative',
          transition: 'box-shadow 0.15s, outline-color 0.2s, transform 0.15s',
          outline: '3px dashed',
          outlineColor: dragOver ? 'primary.main' : 'transparent',
          outlineOffset: 3,
          transform: dragOver ? 'scale(1.03)' : 'scale(1)',
        }}
      >
        {/* Drag-over overlay indicating drop target */}
        {dragOver && (
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              zIndex: 2,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              bgcolor: (theme) => alpha(theme.palette.background.paper, 0.82),
              borderRadius: 'inherit',
              pointerEvents: 'none',
              gap: 0.5,
            }}
          >
            <Box
              sx={{
                width: 40,
                height: 40,
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                bgcolor: 'primary.main',
                color: 'primary.contrastText',
              }}
            >
              <DriveFileMoveIcon sx={{ fontSize: 24 }} />
            </Box>
            <Typography variant="caption" sx={{ fontWeight: 600, color: 'primary.main' }}>
              Drop here
            </Typography>
          </Box>
        )}
        <CardActionArea
          data-testid="category-tile-action-area"
          onClick={() => onClick(category)}
          sx={{
            filter: tileHidden ? 'grayscale(100%)' : 'none',
          }}
        >
          {cardThumb ? (
            <RenewingThumbnail
              image={{ id: category.id, thumb: cardThumb }}
              renewThumb={renewCardThumb}
              alt={category.label}
              sx={{
                display: 'block',
                width: '100%',
                height: 140,
                objectFit: 'cover',
                objectPosition: 'center',
              }}
            />
          ) : (
            <Box
              sx={{
                height: 140,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                bgcolor: 'primary.main',
                color: 'white',
              }}
            >
              <FolderIcon sx={{ fontSize: 64, opacity: 0.85 }} />
            </Box>
          )}
          <CardContent>
            <Box
              data-testid="category-tile-title-row"
              sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}
            >
              {/* Centre the glyph on the title's first line — the h6 line
                  box is taller than the icon, so bare flex-start leaves it
                  floating above the text (#1567). `1lh` + the h6 typography
                  metric keeps it centred whatever the theme. */}
              <Box
                component="span"
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  typography: 'h6',
                  height: '1lh',
                  flexShrink: 0,
                }}
              >
                <FolderOutlinedIcon color="primary" sx={{ flexShrink: 0, fontSize: 24 }} />
              </Box>
              <Tooltip title={category.label}>
                <Typography
                  variant="h6"
                  sx={{
                    color: category.status === 'hidden' ? visColors.inactive : 'primary.main',
                    display: '-webkit-box',
                    WebkitLineClamp: 3,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    wordBreak: 'break-word',
                  }}
                >
                  {category.label}
                </Typography>
              </Tooltip>
              {category.status === 'hidden' && (
                <Tooltip title="Visibility: Hidden">
                  <Box
                    component="span"
                    role="img"
                    aria-label="Visibility: Hidden"
                    sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      typography: 'h6',
                      height: '1lh',
                      flexShrink: 0,
                    }}
                  >
                    <VisibilityOff fontSize="small" sx={{ color: visColors.inactive }} />
                  </Box>
                </Tooltip>
              )}
              {onEditName && (
                <IconButton
                  component="span"
                  size="small"
                  onClick={(e) => {
                    e.stopPropagation()
                    e.preventDefault()
                    onEditName(category)
                  }}
                  aria-label="Edit category name"
                  sx={{ flexShrink: 0, ml: 0.25 }}
                >
                  <EditIcon sx={{ fontSize: 16 }} />
                </IconButton>
              )}
            </Box>
            <Typography variant="body2" color="text.secondary">
              {detailText}
            </Typography>
            {programChips.length > 0 && (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
                {programChips.map((p) => (
                  <Chip
                    key={p.id}
                    data-testid="program-chip"
                    label={p.name}
                    size="small"
                    color="primary"
                  />
                ))}
              </Box>
            )}
            {inheritedProgramChips.length > 0 && (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
                {inheritedProgramChips.map((p) => (
                  <Chip
                    key={p.id}
                    data-testid="program-chip"
                    label={p.name}
                    size="small"
                    color="primary"
                    sx={getInheritedRestrictionSx(true)}
                  />
                ))}
              </Box>
            )}
            {groupChips.length > 0 && (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
                {groupChips.map((g) => (
                  <Chip
                    key={g.id}
                    data-testid="group-chip"
                    label={g.name}
                    size="small"
                    color="secondary"
                  />
                ))}
              </Box>
            )}
            {inheritedGroupChips.length > 0 && (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
                {inheritedGroupChips.map((g) => (
                  <Chip
                    key={g.id}
                    data-testid="group-chip"
                    label={g.name}
                    size="small"
                    color="secondary"
                    sx={getInheritedRestrictionSx(true)}
                  />
                ))}
              </Box>
            )}
          </CardContent>
        </CardActionArea>
        <Box
          sx={{
            position: 'absolute',
            top: 4,
            right: 4,
            display: 'flex',
            gap: 0.5,
          }}
        >
          {onSetCardImage && (
            <Tooltip title="Set card image">
              <IconButton
                size="small"
                sx={{
                  color: 'white',
                  bgcolor: 'rgba(0,0,0,0.55)',
                  '&:hover': { bgcolor: 'rgba(0,0,0,0.75)' },
                }}
                onClick={(e) => {
                  e.stopPropagation()
                  e.preventDefault()
                  setPickerOpen(true)
                }}
                aria-label="Set card image"
              >
                <ImageIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          {onMove && (
            <IconButton
              size="small"
              sx={{
                color: 'white',
                bgcolor: 'rgba(0,0,0,0.55)',
                '&:hover': { bgcolor: 'rgba(0,0,0,0.75)' },
              }}
              onClick={(e) => {
                e.stopPropagation()
                e.preventDefault()
                onMove(category)
              }}
              aria-label="Move category"
            >
              <DriveFileMoveIcon fontSize="small" />
            </IconButton>
          )}
        </Box>
      </Card>

      {onSetCardImage && pickerOpen && (
        <CardImagePickerModal
          open
          onClose={() => setPickerOpen(false)}
          onSave={(...args) => {
            onSetCardImage(category.id, ...args)
            setPickerOpen(false)
          }}
          category={category}
          parentHidden={parentHidden}
          currentImageId={category.cardImageId ?? null}
        />
      )}
    </>
  )
}

// Memoized: Browse can mount many category tiles, and grid-level state
// changes (drag start/end, optimistic reorder) would otherwise re-render
// every card. Props are stable references from the grid.
export default memo(CategoryTile)
