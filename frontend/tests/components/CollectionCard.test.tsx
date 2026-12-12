import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import CollectionCard, {
  CollectionTypeChip,
  CollectionTypeIcon,
} from '../../src/components/CollectionCard'
import { makeCollectionSummary, makeUser } from '../helpers/fixtures'

describe('CollectionCard', () => {
  it('renders name, image count, type icon and visibility chip', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({ imageCount: 1, type: 'sequence' })}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.getByText('Skull comparison')).toBeInTheDocument()
    expect(screen.getByText('1 image')).toBeInTheDocument()
    // The type pill overlay is gone (#1567): the bare type icon sits left of
    // the title like the category tile's folder glyph, labelled via the
    // role="img" convention. Owner names never render in tile metadata.
    const titleRow = screen.getByText('Skull comparison').parentElement as HTMLElement
    expect(within(titleRow).getByRole('img', { name: 'Sequence' })).toBeInTheDocument()
    expect(screen.queryByTestId('collection-type-chip')).not.toBeInTheDocument()
    expect(screen.queryByText(/Ada Lovelace/)).not.toBeInTheDocument()
    expect(screen.getByTestId('access-cue')).toHaveTextContent('Private')
    expect(screen.getByRole('img', { name: 'Skull comparison' })).toHaveAttribute(
      'src',
      '/thumbs/skull.jpg?token=abc',
    )
  })

  it('uses a 4:3 thumbnail and subtitle1 title in compact density', () => {
    render(
      <CollectionCard collection={makeCollectionSummary()} onOpen={vi.fn()} density="compact" />,
    )

    expect(screen.getByRole('img', { name: 'Skull comparison' })).toHaveStyle({
      width: '100%',
      aspectRatio: '4 / 3',
      height: 'auto',
    })
    expect(screen.getByRole('heading', { name: 'Skull comparison' })).toHaveClass(
      'MuiTypography-subtitle1',
    )
  })

  it('renders no owner reference — program or user — on the tile (#1567)', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          visibility: 'private',
          programIds: [],
          groupIds: [],
          owners: [
            { kind: 'user', userId: 2, name: 'Ada Lovelace' },
            { kind: 'program', programId: 3, name: 'Dentistry' },
          ],
        })}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.queryByText(/Ada Lovelace/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Dentistry/)).not.toBeInTheDocument()
    expect(screen.queryByTestId('collection-owner-program-chip')).not.toBeInTheDocument()
  })

  it('pluralises the image count and falls back to a placeholder cover', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({ imageCount: 3, coverThumb: null, owners: [] })}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.getByText('3 images')).toBeInTheDocument()
    // No cover image — the only exposed graphic is the title-row type icon.
    expect(screen.queryByRole('img', { name: 'Skull comparison' })).not.toBeInTheDocument()
  })

  it('badges student-curated collections on the media corner even without a cue', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          visibility: 'public',
          studentCurated: true,
          owners: [{ kind: 'user', userId: 9, name: 'Sam Student', role: 'student' }],
        })}
        onOpen={vi.fn()}
      />,
    )
    // A Public tile renders no cue — no chip means no restriction of its
    // own — and the badge rides the image, not the metadata rows, so it
    // still never prints owner names (#1567).
    expect(screen.queryByTestId('access-cue')).not.toBeInTheDocument()
    expect(screen.getByTestId('student-curated-badge')).toBeInTheDocument()
    expect(screen.queryByText(/Sam Student/)).not.toBeInTheDocument()
  })

  it('renders the badge above the program chips on a restricted student tile', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          visibility: 'restricted',
          programIds: [1],
          studentCurated: true,
        })}
        onOpen={vi.fn()}
        programs={[{ id: 1, name: 'Radiography' }]}
      />,
    )
    // The access cue suppresses itself once chips carry the restriction;
    // the badge sits on the media, which precedes the chip rows in the
    // card's DOM order.
    expect(screen.queryByTestId('access-cue')).not.toBeInTheDocument()
    const badge = screen.getByTestId('student-curated-badge')
    const chip = screen.getByTestId('program-chip')
    expect(badge.compareDocumentPosition(chip)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('renders the badge above the group chips when a restricted tile has no program chips', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          visibility: 'restricted',
          groupIds: [5],
          studentCurated: true,
        })}
        onOpen={vi.fn()}
        groups={[{ id: 5, name: 'Cohort A' }]}
      />,
    )
    const badge = screen.getByTestId('student-curated-badge')
    const chip = screen.getByTestId('group-chip')
    expect(badge.compareDocumentPosition(chip)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('omits the student badge on instructor/admin-curated tiles', () => {
    render(<CollectionCard collection={makeCollectionSummary()} onOpen={vi.fn()} />)
    expect(screen.queryByTestId('student-curated-badge')).not.toBeInTheDocument()
  })

  it('keeps the student badge on the minimal drawer tile', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({ studentCurated: true })}
        onOpen={vi.fn()}
        density="minimal"
      />,
    )
    // The badge rides the image, not the dropped metadata rows.
    expect(screen.getByTestId('student-curated-badge')).toBeInTheDocument()
  })

  it('opens the collection even when the badge itself is clicked', () => {
    // The badge sits inside the action area — it is not a dead zone.
    const onOpen = vi.fn()
    render(
      <CollectionCard
        collection={makeCollectionSummary({ visibility: 'public', studentCurated: true })}
        onOpen={onOpen}
      />,
    )
    fireEvent.click(screen.getByTestId('student-curated-badge'))
    expect(onOpen).toHaveBeenCalled()
  })

  it('opens the collection when the card body is clicked', () => {
    const onOpen = vi.fn()
    const collection = makeCollectionSummary()
    render(<CollectionCard collection={collection} onOpen={onOpen} />)
    fireEvent.click(screen.getByTestId('collection-card-action-area'))
    expect(onOpen).toHaveBeenCalledWith(collection)
  })

  it('shows edit only when the API grants the permission', () => {
    const onEdit = vi.fn()
    const collection = makeCollectionSummary({
      permissions: { canEdit: true, canDelete: false, canTransfer: false, canHide: false },
    })
    const onOpen = vi.fn()
    render(<CollectionCard collection={collection} onOpen={onOpen} onEdit={onEdit} />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit Skull comparison' }))
    expect(onEdit).toHaveBeenCalledWith(collection)
    // The pencil sits inside the card's click target — it must not also
    // navigate to the collection (#1567).
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('hides the edit action when the permission is not granted', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: false },
        })}
        onOpen={vi.fn()}
        onEdit={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument()
  })

  it('hides actions when no handlers are supplied even if permitted', () => {
    render(<CollectionCard collection={makeCollectionSummary()} onOpen={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Manage/ })).not.toBeInTheDocument()
    // Delete lives only inside the edit dialog (#1554), never on the card.
    expect(screen.queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument()
  })

  it('shows the manage-images affordance only when the API grants edit (#2102)', () => {
    const onManage = vi.fn()
    const collection = makeCollectionSummary({
      permissions: { canEdit: true, canDelete: false, canTransfer: false, canHide: false },
    })
    const onOpen = vi.fn()
    render(<CollectionCard collection={collection} onOpen={onOpen} onManage={onManage} />)
    fireEvent.click(screen.getByRole('button', { name: 'Manage Skull comparison images' }))
    expect(onManage).toHaveBeenCalledWith(collection)
    // Like the edit pencil, the button must not also open the collection.
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('hides the manage-images affordance without the edit permission or handler (#2102)', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: false },
        })}
        onOpen={vi.fn()}
        onManage={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: /^Manage .* images$/ })).not.toBeInTheDocument()
  })

  it('never renders an owners affordance — transfer lives on the detail view and manage table', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          name: 'Mine',
          permissions: { canEdit: false, canDelete: false, canTransfer: true, canHide: false },
        })}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: /^Manage owners/ })).not.toBeInTheDocument()
  })

  it('shows a move affordance whenever onMove is supplied (#1529 — role-gated, not permission-gated)', () => {
    const onMove = vi.fn()
    const collection = makeCollectionSummary({
      name: 'Shared',
      // Move must appear even when the viewer cannot edit the collection:
      // filing is curatorial (any admin/instructor), unlike edit/delete.
      permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: false },
    })
    render(<CollectionCard collection={collection} onOpen={vi.fn()} onMove={onMove} />)
    fireEvent.click(screen.getByRole('button', { name: 'Move Shared to a category' }))
    expect(onMove).toHaveBeenCalledWith(collection)
  })

  it('hides the move affordance when onMove is not supplied', () => {
    render(<CollectionCard collection={makeCollectionSummary({ name: 'Mine' })} onOpen={vi.fn()} />)
    expect(
      screen.queryByRole('button', { name: 'Move Mine to a category' }),
    ).not.toBeInTheDocument()
  })

  it('signals the cover picker on overlay click (CategoryTile convention)', () => {
    const onPickCoverImage = vi.fn()
    const collection = makeCollectionSummary({
      permissions: { canEdit: true, canDelete: false, canTransfer: false, canHide: false },
    })
    const onOpen = vi.fn()
    render(
      <CollectionCard
        collection={collection}
        onOpen={onOpen}
        onPickCoverImage={onPickCoverImage}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Set Skull comparison cover image' }))
    expect(onPickCoverImage).toHaveBeenCalledWith(collection)
    // The overlay button must not also navigate into the collection.
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('gates the cover picker on canEdit like the edit pencil', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: false },
        })}
        onOpen={vi.fn()}
        onPickCoverImage={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: /Set .* cover image/ })).not.toBeInTheDocument()
    // And it stays off without a handler even when permitted.
    render(<CollectionCard collection={makeCollectionSummary()} onOpen={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /Set .* cover image/ })).not.toBeInTheDocument()
  })

  it('does not open the collection when an action button is clicked', () => {
    const onOpen = vi.fn()
    const onMove = vi.fn()
    render(<CollectionCard collection={makeCollectionSummary()} onOpen={onOpen} onMove={onMove} />)
    fireEvent.click(screen.getByRole('button', { name: 'Move Skull comparison to a category' }))
    expect(onMove).toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('keeps the type icon beside the title with curatorial actions pinned top-right (#1567)', () => {
    const collection = makeCollectionSummary({
      permissions: { canEdit: true, canDelete: true, canTransfer: true, canHide: true },
    })
    render(<CollectionCard collection={collection} onOpen={vi.fn()} onMove={vi.fn()} />)
    // The top-left type/owner overlay is gone — the title row carries the
    // type glyph (before the name), actions stay in the top-right overlay.
    expect(screen.queryByTestId('collection-type-overlay')).not.toBeInTheDocument()
    const right = screen.getByTestId('collection-actions-overlay')
    expect(within(right).getByRole('button', { name: /Move .* to a category/ })).toBeInTheDocument()
    const titleRow = screen.getByText('Skull comparison').parentElement as HTMLElement
    const icon = within(titleRow).getByRole('img', { name: 'Synchronized' })
    const title = screen.getByText('Skull comparison')
    expect(icon.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows a hidden indicator and desaturated treatment on hidden collections (#1559)', () => {
    render(<CollectionCard collection={makeCollectionSummary({ hidden: true })} onOpen={vi.fn()} />)
    expect(screen.getByRole('img', { name: 'Visibility: Hidden' })).toBeInTheDocument()
  })

  it('omits the hidden indicator on visible collections', () => {
    render(<CollectionCard collection={makeCollectionSummary()} onOpen={vi.fn()} />)
    expect(screen.queryByRole('img', { name: 'Visibility: Hidden' })).not.toBeInTheDocument()
  })

  it('desaturates a category-hidden collection without a marker icon', () => {
    render(<CollectionCard collection={makeCollectionSummary()} onOpen={vi.fn()} categoryHidden />)
    // Desaturation alone conveys the inherited state — the eye-off marker
    // is reserved for the collection's own hidden flag (ImageTile rule).
    expect(screen.getByTestId('collection-card-action-area')).toHaveStyle({
      filter: 'grayscale(1)',
    })
    expect(screen.queryByRole('img', { name: 'Hidden by category' })).not.toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Visibility: Hidden' })).not.toBeInTheDocument()
  })

  it('keeps the own-hidden marker when the collection is also category-hidden', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({ hidden: true })}
        onOpen={vi.fn()}
        categoryHidden
      />,
    )
    expect(screen.getByRole('img', { name: 'Visibility: Hidden' })).toBeInTheDocument()
  })

  it('renders own restriction chips solid and inherited scope dimmed (#1567)', () => {
    const programs = [
      { id: 1, name: 'Radiography' },
      { id: 2, name: 'Dental' },
    ]
    const groups = [
      { id: 5, name: 'Cohort A' },
      { id: 6, name: 'Cohort B' },
    ]
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          visibility: 'restricted',
          programIds: [1],
          groupIds: [5],
        })}
        onOpen={vi.fn()}
        programs={programs}
        groups={groups}
        inheritedProgramIds={[2]}
        inheritedGroupIds={[6]}
      />,
    )
    const chips = screen.getAllByTestId('program-chip')
    expect(chips.map((c) => c.textContent)).toEqual(['Radiography', 'Dental'])
    // Inherited scope renders at the shared 0.6 opacity (#1567).
    expect(chips[1]).toHaveStyle({ opacity: 0.6 })
    const groupChips = screen.getAllByTestId('group-chip')
    expect(groupChips.map((c) => c.textContent)).toEqual(['Cohort A', 'Cohort B'])
    expect(groupChips[1]).toHaveStyle({ opacity: 0.6 })
  })

  it('renders no restriction chips for non-restricted or unrestricted-scope collections', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({ visibility: 'public', programIds: [1] })}
        onOpen={vi.fn()}
        programs={[{ id: 1, name: 'Radiography' }]}
      />,
    )
    expect(screen.queryByTestId('program-chip')).not.toBeInTheDocument()
  })

  it('falls back to id labels when lookups are unavailable (#1567)', () => {
    // Students/staff never load the groups list — the chips must still render
    // (the detail header's `Group {id}` fallback convention) rather than
    // silently dropping the restriction.
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          visibility: 'restricted',
          programIds: [7],
          groupIds: [9],
        })}
        onOpen={vi.fn()}
        programs={[]}
        groups={[]}
      />,
    )
    expect(screen.getByTestId('program-chip')).toHaveTextContent('Program 7')
    expect(screen.getByTestId('group-chip')).toHaveTextContent('Group 9')
  })
})

describe('AccessCue on tiles (#1979)', () => {
  it('renders the grey lock cue on a private tile', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({ visibility: 'private' })}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.getByTestId('access-cue')).toHaveTextContent('Private')
  })

  it('renders no cue for a public tile — no restriction of its own', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({ visibility: 'public' })}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('access-cue')).not.toBeInTheDocument()
  })

  it('keeps only the eye-off marker on a hidden tile — the cue does not duplicate it', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({ hidden: true, visibility: 'public' })}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.getByRole('img', { name: 'Visibility: Hidden' })).toBeInTheDocument()
    expect(screen.queryByTestId('access-cue')).not.toBeInTheDocument()
  })

  it('still shows the lock on a hidden private tile — the eye-off marker only covers the hidden level', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({ hidden: true, visibility: 'private' })}
        onOpen={vi.fn()}
      />,
    )
    // Both cues render: the eye-off name marker says "hidden", the lock
    // chip says "private" — matching the table icon and detail header,
    // where deriveAccessLevel ranks private over hidden (#1979).
    expect(screen.getByRole('img', { name: 'Visibility: Hidden' })).toBeInTheDocument()
    expect(screen.getByTestId('access-cue')).toHaveTextContent('Private')
  })

  it('renders the fallback Restricted cue when no scope chips carry the restriction', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          visibility: 'restricted',
          programIds: [],
          groupIds: [],
        })}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.getByTestId('access-cue')).toHaveTextContent('Restricted')
  })

  it('shows the lock to a student on their own private collection', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({
          visibility: 'private',
          owners: [{ kind: 'user', userId: 9, name: 'Sam Student', role: 'student' }],
        })}
        onOpen={vi.fn()}
        currentUser={makeUser({ id: 9, role: 'student' })}
      />,
    )
    expect(screen.getByTestId('access-cue')).toHaveTextContent('Private')
  })

  it('renders no cue for a student on collections they do not own', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({ visibility: 'private' })}
        onOpen={vi.fn()}
        currentUser={makeUser({ id: 9, role: 'student' })}
      />,
    )
    expect(screen.queryByTestId('access-cue')).not.toBeInTheDocument()
  })

  it('still shows the cue to non-student viewers on collections they do not own', () => {
    render(
      <CollectionCard
        collection={makeCollectionSummary({ visibility: 'private' })}
        onOpen={vi.fn()}
        currentUser={makeUser({ id: 2, role: 'instructor' })}
      />,
    )
    expect(screen.getByTestId('access-cue')).toHaveTextContent('Private')
  })
})

describe('CollectionTypeChip / CollectionTypeIcon', () => {
  it.each(['sequence', 'synchronized'] as const)('labels the %s chip and icon', (type) => {
    const label = type === 'sequence' ? 'Sequence' : 'Synchronized'
    render(
      <>
        <CollectionTypeChip type={type} />
        <CollectionTypeIcon type={type} />
      </>,
    )
    const chip = screen.getByTestId('collection-type-chip')
    expect(chip).toHaveTextContent(label)
    // The shared pill is the red primary outline with its icon.
    expect(chip).toHaveClass('MuiChip-outlined')
    expect(chip.querySelector('.MuiChip-icon')).not.toBeNull()
    // The standalone glyph uses the role="img" informational convention —
    // the chip's own icon stays decorative (the label text names it).
    expect(screen.getByRole('img', { name: label })).toBeInTheDocument()
    expect(chip.querySelector('[role="img"]')).toBeNull()
  })

  it('merges an sx override onto the chip', () => {
    render(<CollectionTypeChip type="sequence" sx={{ opacity: 0.5 }} />)
    expect(screen.getByTestId('collection-type-chip')).toHaveStyle({ opacity: '0.5' })
  })
})
