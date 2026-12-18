import { Fragment, useState, type ReactNode } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { alpha } from '@mui/material/styles'
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward'
import CollectionsIcon from '@mui/icons-material/Collections'
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined'
import { userMessage, type LinkedOriginalMove } from '../api'
import { INHERITED_RESTRICTION_OPACITY } from '../restrictionStyles'
import {
  findCategoryPath,
  findCollectionInTree,
  getCategoryHiddenStateFromPath,
} from '../treeUtils'
import type { Category, CollectionSummary, ImageItem } from '../types'
import AccessCue from './AccessCue'

export interface OriginalRow {
  image: Pick<ImageItem, 'id' | 'name' | 'categoryId' | 'homeCollectionId' | 'location'>
  destinations: CollectionSummary[]
}

interface Props {
  rows: OriginalRow[]
  categories: Category[]
  programs?: NamedScope[]
  groups?: NamedScope[]
  /** Category cleanup also accounts for originals with no links. */
  categoryTotal?: number
  onCancel: () => void
  onMove: (moves: LinkedOriginalMove[]) => Promise<void>
}

type NamedScope = { id: number; name: string }

// Students must pass every level, but can match any ID within a level.
// A narrower requirement already satisfies its supersets in the same dimension.
function requirements(levels: number[][]) {
  const gates: number[][] = []
  for (const ids of levels.filter((ids) => ids.length).sort((a, b) => a.length - b.length)) {
    if (!gates.some((gate) => gate.every((id) => ids.includes(id)))) {
      gates.push([...ids].sort((a, b) => a - b))
    }
  }
  return gates.sort((a, b) => a.join(',').localeCompare(b.join(',')))
}

function audience(levels: Pick<Category, 'programIds' | 'groupIds'>[]) {
  return {
    programs: requirements(levels.map((s) => s.programIds)),
    groups: requirements(levels.map((s) => s.groupIds)),
  }
}

function location(path: Category[] | null, collection?: CollectionSummary, fallback?: string) {
  const scopes = path ?? []
  const restricted = collection?.visibility === 'restricted'
  const filing = audience(scopes)
  const access = restricted ? audience([...scopes, collection]) : filing
  const hiddenByPath = getCategoryHiddenStateFromPath(path).hidden
  // Student owners bypass the collection's own gates, never its filing path.
  const exceptions =
    collection &&
    path &&
    !hiddenByPath &&
    (collection.hidden || JSON.stringify(filing) !== JSON.stringify(access))
      ? collection.owners
          .flatMap((owner) =>
            owner.kind === 'user' && owner.role === 'student'
              ? [{ id: owner.userId, name: owner.name }]
              : [],
          )
          .sort((a, b) => a.id - b.id)
      : []
  // A public collection still inherits its filing path. Keep assignment
  // separate from the effective audience used to compare the two homes.
  const direct = collection ? (restricted ? collection : undefined) : scopes.at(-1)
  return {
    name:
      [...scopes.map((c) => c.label), collection?.name].filter(Boolean).join(' / ') ||
      fallback ||
      (path ? 'Browse root' : 'Category'),
    hidden: collection?.hidden || hiddenByPath,
    directPrograms: direct?.programIds ?? [],
    directGroups: direct?.groupIds ?? [],
    access: path && access,
    ownerAccess: exceptions.length ? { owners: exceptions, filing } : null,
  }
}

type Home = ReturnType<typeof location>

function renderAccess(
  home: Home,
  showAccess: boolean,
  showOwners: boolean,
  programs: NamedScope[],
  groups: NamedScope[],
) {
  if (!home.access) return 'Access unavailable'
  const exception = showOwners ? home.ownerAccess : null
  if (!showAccess && !exception) return null
  return (
    <>
      {showAccess && renderGates(home.access, programs, groups, home)}
      {exception && (
        <Box
          component="span"
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 0.75,
            flexBasis: '100%',
            justifyContent: 'inherit',
          }}
        >
          <span>
            Student {exception.owners.length === 1 ? 'co-owner' : 'co-owners'}{' '}
            {exception.owners.map((o) => o.name).join(', ')}:
          </span>
          {renderGates(exception.filing, programs, groups)}
        </Box>
      )}
    </>
  )
}

function renderGates(
  access: ReturnType<typeof audience>,
  programs: NamedScope[],
  groups: NamedScope[],
  home?: Home,
) {
  const gates = [
    ...access.programs.map((ids) => ({
      ids,
      kind: 'Program',
      names: programs,
      direct: home?.directPrograms ?? [],
    })),
    ...access.groups.map((ids) => ({
      ids,
      kind: 'Group',
      names: groups,
      direct: home?.directGroups ?? [],
    })),
  ]
  if (!gates.length) return 'Unrestricted'
  return gates.map(({ ids, kind, names, direct }, gateIndex) => (
    <Fragment key={`${kind}-${ids.join(',')}`}>
      {gateIndex > 0 && <span>and</span>}
      {ids.map((id, index) => {
        const name = names.find((item) => item.id === id)?.name ?? `${kind} ${id}`
        const inherited = !direct.includes(id)
        const color = kind === 'Program' ? 'primary' : 'secondary'
        const description = `${kind}: ${name} (${inherited ? 'inherited' : 'assigned directly'})`
        return (
          <Fragment key={id}>
            {index > 0 && <span>or</span>}
            <Chip
              size="small"
              color={color}
              label={name}
              title={description}
              aria-label={description}
              sx={(theme) => ({
                height: 'auto',
                minHeight: 24,
                '& .MuiChip-label': { whiteSpace: 'normal', py: 0.25 },
                // Mix against paper, not the elevated dark dialog's lighter surface,
                // so the label keeps its contrast in both themes.
                ...(inherited && {
                  bgcolor: `color-mix(in srgb, ${theme.palette[color].main} ${INHERITED_RESTRICTION_OPACITY * 100}%, ${theme.palette.background.paper})`,
                  color: theme.palette.mode === 'light' ? 'common.black' : 'common.white',
                }),
              })}
            />
          </Fragment>
        )
      })}
    </Fragment>
  ))
}

function MoveEndpoint({
  home,
  access,
  isCollection,
  centered,
  destination = false,
}: {
  home: Home
  access: ReactNode
  isCollection: boolean
  centered: boolean
  destination?: boolean
}) {
  const Icon = isCollection ? CollectionsIcon : FolderOutlinedIcon
  return (
    <Box
      role="group"
      aria-label={destination ? 'Destination' : 'Source'}
      sx={
        centered
          ? { textAlign: 'center' }
          : {
              display: 'grid',
              gridTemplateColumns: 'auto minmax(0, 1fr)',
              columnGap: 2,
            }
      }
    >
      {!centered && <Icon color={destination ? 'primary' : 'action'} />}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: centered ? 'center' : 'flex-start',
          flexWrap: 'wrap',
          columnGap: 1,
          rowGap: 0.5,
        }}
      >
        <Typography
          fontWeight={destination ? 600 : 500}
          sx={{ textWrap: centered ? 'balance' : 'wrap' }}
        >
          {centered && (
            <Icon
              color={destination ? 'primary' : 'action'}
              sx={{ verticalAlign: 'middle', mr: 1 }}
            />
          )}
          {home.name}
        </Typography>
        {home.hidden && <AccessCue visibility="public" hidden />}
      </Box>
      {access && (
        <Typography
          component="div"
          variant="body2"
          color="text.secondary"
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: centered ? 'center' : 'flex-start',
            gridColumn: 2,
            gap: 0.75,
            mt: 0.75,
          }}
        >
          {access}
        </Typography>
      )}
    </Box>
  )
}

/** Mounted for one review only. A link can have several saved views but only one original. */
export default function MoveOriginalsDialog({
  rows,
  categories,
  programs = [],
  groups = [],
  categoryTotal,
  onCancel,
  onMove,
}: Props) {
  const [choices, setChoices] = useState(
    () =>
      new Map(
        rows.map(({ image, destinations }) => [
          image.id,
          destinations.length === 1 ? destinations[0].id : 0,
        ]),
      ),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const moves: LinkedOriginalMove[] = []
  const routes = new Map<string, { count: number; from: Home; to: Home; fromCollection: boolean }>()
  const destinations = new Map<number, Home>()
  const fromCategory = categoryTotal != null
  const pathFor = (id?: number | null) => (id == null ? [] : findCategoryPath(categories, id))
  const review = rows.map(({ image, destinations: options }) => {
    for (const option of options) {
      if (!destinations.has(option.id)) {
        destinations.set(option.id, location(pathFor(option.categoryId), option))
      }
    }
    const target = options.find((c) => c.id === choices.get(image.id))
    if (target) {
      const key = `${image.categoryId ?? ''}:${image.homeCollectionId ?? ''}:${target.id}`
      const route = routes.get(key)
      if (route) route.count++
      else {
        const home =
          image.homeCollectionId == null
            ? null
            : findCollectionInTree(categories, image.homeCollectionId)
        const from =
          image.homeCollectionId == null
            ? location(
                pathFor(image.categoryId),
                undefined,
                image.location?.categoryPath ?? undefined,
              )
            : location(
                home?.path ?? null,
                home?.collection,
                image.location?.homeCollectionName ?? 'Another collection',
              )
        if (!home && image.location?.homeCollectionHidden) from.hidden = true
        routes.set(key, {
          count: 1,
          from,
          to: destinations.get(target.id)!,
          fromCollection: image.homeCollectionId != null,
        })
      }
      moves.push({
        image_id: image.id,
        source_category_id: image.categoryId ?? null,
        source_collection_id: image.homeCollectionId ?? null,
        destination_id: target.id,
        destination_version: target.version,
      })
    }
    if (!fromCategory) return null
    return (
      <Box
        key={image.id}
        sx={{
          py: 1,
          borderTop: 1,
          borderColor: 'divider',
          display: 'flex',
          flexDirection: { xs: 'column', sm: 'row' },
          alignItems: { sm: 'center' },
          gap: 1,
        }}
      >
        <Typography variant="body2" sx={{ flex: 1, overflowWrap: 'anywhere' }}>
          {image.name}
        </Typography>
        {options.length ? (
          <TextField
            select
            size="small"
            sx={{ flex: 1.4, minWidth: 0 }}
            slotProps={{
              select: { native: true },
              htmlInput: { 'aria-label': `Destination for ${image.name}` },
            }}
            disabled={saving}
            value={target?.id ?? 0}
            onChange={(e) => setChoices(new Map(choices).set(image.id, Number(e.target.value)))}
          >
            <option value={0}>Leave in category</option>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {destinations.get(c.id)?.name}
              </option>
            ))}
          </TextField>
        ) : (
          <Typography variant="body2">No eligible linked collection</Typography>
        )}
      </Box>
    )
  })

  const moveLabel = `Move ${moves.length} ${moves.length === 1 ? 'original' : 'originals'}`
  const title = fromCategory
    ? moves.length
      ? `Move ${moves.length} linked ${moves.length === 1 ? 'image' : 'images'}?`
      : 'Move linked images'
    : `${moveLabel} here?`

  async function confirm() {
    setSaving(true)
    try {
      await onMove(moves)
    } catch (err) {
      setError(
        userMessage(err, 'Could not move the originals. Refresh and review the destinations.'),
      )
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onClose={saving ? undefined : onCancel}
      fullWidth
      maxWidth="sm"
      slotProps={{
        paper: {
          sx: {
            m: { xs: 1, sm: 4 },
            width: { xs: 'calc(100% - 16px)', sm: 'calc(100% - 64px)' },
            maxWidth: fromCategory ? 'sm' : 520,
          },
        },
      }}
    >
      <DialogTitle sx={{ py: 3, textAlign: fromCategory ? 'left' : 'center' }}>{title}</DialogTitle>
      <DialogContent sx={{ pb: 3 }}>
        <Box
          aria-live="polite"
          sx={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr)',
            gap: 2,
            overflowWrap: 'anywhere',
          }}
        >
          {[...routes].map(([key, { count, from, to, fromCollection }], i) => {
            const changed = JSON.stringify(from.access) !== JSON.stringify(to.access)
            const ownersChanged =
              JSON.stringify(from.ownerAccess) !== JSON.stringify(to.ownerAccess)
            return (
              <Box key={key} sx={i ? { borderTop: 1, borderColor: 'divider', pt: 2 } : undefined}>
                <MoveEndpoint
                  home={from}
                  centered={!fromCategory}
                  isCollection={fromCollection}
                  access={renderAccess(from, changed, ownersChanged, programs, groups)}
                />
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: fromCategory ? 'auto 1fr' : '1fr auto 1fr',
                    alignItems: 'center',
                    columnGap: 1,
                    my: fromCategory ? 1.75 : 2.5,
                  }}
                >
                  <ArrowDownwardIcon
                    sx={{
                      gridColumn: fromCategory ? 1 : 2,
                      color: 'primary.main',
                      bgcolor: (theme) => alpha(theme.palette.primary.main, 0.14),
                      borderRadius: '50%',
                      boxSizing: 'border-box',
                      fontSize: 32,
                      p: 0.5,
                    }}
                  />
                  {routes.size > 1 && `${count} ${count === 1 ? 'original' : 'originals'}`}
                </Typography>
                <MoveEndpoint
                  home={to}
                  centered={!fromCategory}
                  isCollection
                  destination
                  access={renderAccess(to, changed, ownersChanged, programs, groups)}
                />
              </Box>
            )
          })}
          {fromCategory && (
            <Typography variant="body2" color="text.secondary">
              {categoryTotal - moves.length} staying in this category or its sub-categories
              {categoryTotal > rows.length && ` (${categoryTotal - rows.length} not linked)`}.
            </Typography>
          )}
        </Box>
        {fromCategory && <Box sx={{ mt: 2 }}>{review}</Box>}
      </DialogContent>
      {error && <Alert severity="error">{error}</Alert>}
      <DialogActions sx={{ flexWrap: 'wrap', rowGap: 1, px: { xs: 1.5, sm: 3 }, pb: 2 }}>
        <Button disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={saving || !moves.length} variant="contained" onClick={confirm}>
          {moveLabel}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
