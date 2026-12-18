import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { ImageLocationNavigation } from '../../src/imageLocationNavigation'
import { makeCategory, makeCollectionSummary } from '../helpers/fixtures'
import ImageDetailsDrawer, {
  ImageDetailsContent,
  ImageDetailsTrigger,
  type ImageDetailsDrawerProps,
} from '../../src/components/ImageDetailsDrawer'

function makeProps(
  overrides: Partial<ImageDetailsDrawerProps> = {},
): Omit<ImageDetailsDrawerProps, 'open' | 'onOpenChange' | 'triggerRef'> {
  return {
    image: {},
    programNames: [],
    groupNames: [],
    ...overrides,
  }
}

interface HarnessProps extends Omit<
  ImageDetailsDrawerProps,
  'open' | 'onOpenChange' | 'triggerRef'
> {
  disabled?: boolean
}

function Harness({ disabled = false, ...props }: HarnessProps) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  return (
    <div style={{ position: 'relative' }}>
      <ImageDetailsTrigger
        open={open}
        onOpenChange={setOpen}
        disabled={disabled}
        triggerRef={triggerRef}
      />
      <ImageDetailsDrawer {...props} open={open} onOpenChange={setOpen} triggerRef={triggerRef} />
    </div>
  )
}

const trigger = () => screen.getByRole('button', { name: 'Image details' })

const populatedProps = makeProps({
  image: {
    copyright: '© Museum archive',
    createdAt: '2025-01-02T03:04:05Z',
    updatedAt: '2025-02-03T04:05:06Z',
    width: 2400,
    height: 1600,
    fileSize: 1536,
  },
  programNames: ['Fine Art', 'History'],
  groupNames: ['Curators'],
  measurement: { scale: 4, unit: 'mm' },
  sourceInfo: {
    originalFilename: 'duomo-scan.tif',
    fileType: 'TIF',
    uploadedByName: 'Mira Patel',
  },
})

function expectField(label: string, value: string) {
  const field = screen.getByText(label, { exact: true }).parentElement as HTMLElement
  expect(field).toHaveTextContent(`${label} ${value}`)
  expect(field).toHaveAttribute('title', `${label} ${value}`)
}

describe('ImageDetailsDrawer', () => {
  it('renders a labelled trigger with the panel absent while closed', () => {
    render(<Harness {...makeProps()} />)

    expect(trigger()).toHaveAttribute('aria-expanded', 'false')
    expect(trigger()).toHaveAttribute('aria-controls', 'image-details-drawer')
    expect(screen.queryByRole('heading', { name: 'Image details' })).not.toBeInTheDocument()
  })

  it('opens the panel on trigger click and focuses the close button', async () => {
    render(<Harness {...makeProps()} />)

    fireEvent.click(trigger())

    expect(trigger()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('heading', { name: 'Image details' })).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Close image details' })).toHaveFocus()
    })
  })

  it('shows each populated field with the full value in title', async () => {
    render(<Harness {...populatedProps} />)
    fireEvent.click(trigger())

    await screen.findByRole('heading', { name: 'Image details' })
    expectField('Copyright:', '© Museum archive')
    expectField('Programs:', 'Fine Art, History')
    expectField('Group:', 'Curators')
    for (const [label, iso] of [
      ['Created:', populatedProps.image.createdAt],
      ['Modified:', populatedProps.image.updatedAt],
    ] as const) {
      const field = screen.getByText(label, { exact: true }).parentElement as HTMLElement
      expect(field).toHaveTextContent(
        `${label} ${new Date(iso as string).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}`,
      )
      // The exact timestamp moved to a tap/focus-friendly tooltip.
      expect(field).not.toHaveAttribute('title')
      expect(field).toHaveAttribute('tabindex', '0')
    }
    expectField('Dimensions:', '2400 × 1600')
    expectField('Size:', '1.5 KB')
    expectField('Measurement:', '4 px/mm')
    expectField('Original file:', 'duomo-scan.tif')
    expectField('File type:', 'TIF')
    expectField('Uploaded by:', 'Mira Patel')
  })

  it('shows the exact Created timestamp on hover, touch and focus', async () => {
    render(<Harness {...populatedProps} />)
    fireEvent.click(trigger())
    await screen.findByRole('heading', { name: 'Image details' })

    const expected = `Created: ${new Date(populatedProps.image.createdAt as string).toLocaleString()}`
    const value = screen.getByText('Created:', { exact: true }).parentElement as HTMLElement
    const user = userEvent.setup()
    // The touch case lingers for leaveTouchDelay (3s) after touchend.
    for (const [show, hide, hideTimeout] of [
      [() => user.hover(value), () => user.unhover(value), 1000],
      [async () => fireEvent.touchStart(value), async () => fireEvent.touchEnd(value), 4000],
      // MUI's focus-visible check needs a keyboard event before focus opens the tooltip.
      [
        async () => {
          fireEvent.keyDown(document.body, { key: 'Tab' })
          act(() => value.focus())
        },
        async () => act(() => value.blur()),
        1000,
      ],
    ] as const) {
      await show()
      expect(await screen.findByRole('tooltip')).toHaveTextContent(expected)
      await hide()
      await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument(), {
        timeout: hideTimeout,
      })
    }
  })

  it('omits empty fields and shows the empty state when nothing is populated', async () => {
    render(
      <Harness
        {...makeProps({
          image: {
            copyright: '',
            createdAt: null,
            updatedAt: null,
            width: null,
            height: null,
            fileSize: null,
          },
          measurement: null,
          sourceInfo: null,
        })}
      />,
    )
    fireEvent.click(trigger())
    await screen.findByRole('heading', { name: 'Image details' })

    for (const label of [
      'Copyright:',
      'Program:',
      'Programs:',
      'Group:',
      'Groups:',
      'Created:',
      'Modified:',
      'Dimensions:',
      'Size:',
      'Measurement:',
      'Original file:',
      'File type:',
      'Uploaded by:',
    ]) {
      expect(screen.queryByText(label, { exact: true })).not.toBeInTheDocument()
    }
    expect(screen.getByText('No details available.')).toBeInTheDocument()
  })

  it('shows a wrapping instructor note block below the metadata, after a divider', async () => {
    render(
      <Harness
        {...makeProps({
          ...populatedProps,
          image: { ...populatedProps.image, instructorNote: 'Discuss\nafter the quiz' },
        })}
      />,
    )
    fireEvent.click(trigger())
    await screen.findByRole('heading', { name: 'Image details' })

    const block = screen.getByTestId('image-details-instructor-note')
    expect(block).toHaveTextContent('Instructor note: Discuss after the quiz')
    expect(block).toHaveStyle({ whiteSpace: 'pre-wrap' })
    expect(within(block).getByTitle('Visible to instructors, staff and admins')).toBeInTheDocument()
    const after = (a: Node, b: Node) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    const uploadedBy = screen.getByText('Uploaded by:', { exact: true })
    const divider = screen.getByRole('separator')
    expect(after(uploadedBy, divider)).toBe(true)
    expect(after(divider, block)).toBe(true)
  })

  it('omits the instructor note block when there is none', async () => {
    for (const instructorNote of [null, undefined, '  ']) {
      const { unmount } = render(
        <Harness
          {...makeProps({ ...populatedProps, image: { ...populatedProps.image, instructorNote } })}
        />,
      )
      fireEvent.click(trigger())
      await screen.findByRole('heading', { name: 'Image details' })
      expect(screen.queryByTestId('image-details-instructor-note')).not.toBeInTheDocument()
      unmount()
    }
  })

  it('shows the instructor note instead of the empty state when it is the only detail', async () => {
    render(
      <Harness
        {...makeProps({
          image: { instructorNote: 'Staff only' },
          measurement: null,
          sourceInfo: null,
        })}
      />,
    )
    fireEvent.click(trigger())
    await screen.findByRole('heading', { name: 'Image details' })

    expect(screen.getByTestId('image-details-instructor-note')).toBeInTheDocument()
    expect(screen.queryByText('No details available.')).not.toBeInTheDocument()
    // Nothing above it to separate from.
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
  })

  it('lists every field with a dash for absent values when showAll is set', () => {
    render(
      <ImageDetailsContent
        showAll
        image={{ copyright: 'BCIT' }}
        programNames={[]}
        groupNames={[]}
        sourceInfo={{ originalFilename: null, fileType: null, uploadedByName: 'Mira Patel' }}
      />,
    )
    const row = (label: string) => screen.getByText(label, { exact: true }).parentElement
    expect(row('Copyright:')).toHaveTextContent('Copyright: BCIT')
    expect(row('Uploaded by:')).toHaveTextContent('Uploaded by: Mira Patel')
    for (const label of [
      'Program:',
      'Group:',
      'Created:',
      'Modified:',
      'Dimensions:',
      'Size:',
      'Measurement:',
      'Objective:',
      'Original file:',
      'File type:',
    ])
      expect(row(label)).toHaveTextContent(`${label} —`)
    expect(screen.queryByText('No details available.')).not.toBeInTheDocument()
  })
  it('uses singular and plural program labels', async () => {
    const { rerender } = render(
      <div style={{ position: 'relative' }}>
        <ImageDetailsDrawer
          {...makeProps({ programNames: ['Art'] })}
          open
          onOpenChange={() => {}}
          triggerRef={{ current: null }}
        />
      </div>,
    )

    await screen.findByRole('heading', { name: 'Image details' })
    expectField('Program:', 'Art')

    rerender(
      <div style={{ position: 'relative' }}>
        <ImageDetailsDrawer
          {...makeProps({ programNames: ['Art', 'History'] })}
          open
          onOpenChange={() => {}}
          triggerRef={{ current: null }}
        />
      </div>,
    )
    expectField('Programs:', 'Art, History')
  })

  it.each([
    [{ scale: 4, unit: 'mm' }, '4 px/mm'],
    [{ scale: 4 }, '4 px'],
    [{ unit: 'mm' }, 'mm'],
  ])('formats measurement config %#', async (measurement, expected) => {
    render(<Harness {...makeProps({ measurement })} />)
    fireEvent.click(trigger())
    await screen.findByRole('heading', { name: 'Image details' })

    expectField('Measurement:', expected)
  })

  it.each([
    [{ objective_power: 40 }, '×40'],
    [{ objective_power: 2.5 }, '×2.5'],
  ])('shows the stored objective %#', async (metadataExtra, expected) => {
    render(<Harness {...makeProps({ image: { metadataExtra } })} />)
    fireEvent.click(trigger())
    await screen.findByRole('heading', { name: 'Image details' })
    expectField('Objective:', expected)
  })

  it('omits the objective row when none is stored', async () => {
    render(<Harness {...makeProps({ image: { metadataExtra: { measurement_scale: 4 } } })} />)
    fireEvent.click(trigger())
    await screen.findByRole('heading', { name: 'Image details' })
    expect(screen.queryByText('Objective:')).not.toBeInTheDocument()
  })

  it('does not contain notes or collections; instructions live in the footer', async () => {
    render(<Harness {...populatedProps} />)
    fireEvent.click(trigger())
    await screen.findByRole('heading', { name: 'Image details' })

    const panel = document.getElementById('image-details-drawer') as HTMLElement
    expect(panel).not.toHaveTextContent('Note:')
    expect(panel).not.toHaveTextContent('Collections:')
    const list = within(screen.getByRole('region', { name: 'Viewer controls' })).getByRole('list')
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Scroll or tap to zoom',
      'Drag to move/pan',
      'Bottom left buttons control view',
      'Bottom right mini-map shows current view',
    ])
  })

  it('renders the membership slot below the field list inside the scroll region', async () => {
    render(
      <Harness
        {...populatedProps}
        membership={<p data-testid="membership-slot">Italian Cathedrals</p>}
      />,
    )
    fireEvent.click(trigger())
    await screen.findByRole('heading', { name: 'Image details' })

    const slot = screen.getByTestId('membership-slot')
    const field = screen.getByText('Copyright:', { exact: true }).parentElement as HTMLElement
    // Inside the scrolling region, ordered after the fields; the pinned
    // footer stays outside.
    const scrollRegion = field.parentElement?.parentElement as HTMLElement
    expect(scrollRegion).toContainElement(slot)
    expect(field.compareDocumentPosition(slot)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(slot.compareDocumentPosition(screen.getByText(/Scroll or tap to zoom/))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('pins the instructions footer outside the scrolling field list', async () => {
    render(<Harness {...populatedProps} />)
    fireEvent.click(trigger())
    await screen.findByRole('heading', { name: 'Image details' })

    const instructions = screen.getByText(/Scroll or tap to zoom/)
    const field = screen.getByText('Copyright:', { exact: true }).parentElement as HTMLElement
    const scrollRegion = field.parentElement?.parentElement as HTMLElement
    expect(scrollRegion).toContainElement(field)
    expect(scrollRegion).not.toContainElement(instructions)

    // The footer is its own labelled, scrollable region (short viewports).
    const region = screen.getByRole('region', { name: 'Viewer controls' })
    expect(region).toHaveStyle({ overflowY: 'auto' })
    expect(region).toContainElement(instructions)
    expect(within(region).getByRole('heading', { name: 'Viewer controls' })).toBeInTheDocument()
    expect(scrollRegion).not.toContainElement(region)
  })

  it('closes via the ✕ button and returns focus to the trigger', async () => {
    render(<Harness {...makeProps()} />)
    fireEvent.click(trigger())
    const closeButton = await screen.findByRole('button', { name: 'Close image details' })

    fireEvent.click(closeButton)

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Image details' })).not.toBeInTheDocument()
    })
    expect(trigger()).toHaveAttribute('aria-expanded', 'false')
    expect(trigger()).toHaveFocus()
  })

  it('closes on Escape inside the panel', async () => {
    render(<Harness {...makeProps()} />)
    fireEvent.click(trigger())
    const panel = await screen.findByRole('heading', { name: 'Image details' })
    fireEvent.keyDown(panel.closest('[id="image-details-drawer"]') as HTMLElement, {
      key: 'Escape',
    })

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Image details' })).not.toBeInTheDocument()
    })
    expect(trigger()).toHaveFocus()
  })

  it('closes when the trigger is clicked again', async () => {
    render(<Harness {...makeProps()} />)
    fireEvent.click(trigger())
    await screen.findByRole('heading', { name: 'Image details' })

    fireEvent.click(trigger())

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Image details' })).not.toBeInTheDocument()
    })
  })

  it('disables the trigger when disabled', () => {
    render(<Harness {...makeProps()} disabled />)
    expect(trigger()).toBeDisabled()
  })

  it('carries the OSD toolbar trigger styling hooks', () => {
    render(<Harness {...makeProps()} />)
    // Native title tooltip like the OSD buttons, no MUI tooltip.
    expect(trigger()).toHaveAttribute('title', 'Image details')
    expect(trigger()).toHaveAttribute('type', 'button')
    expect(trigger()).toHaveStyle({
      backgroundImage: `url("${new URL('/openseadragon-svg-icons/info_rest.svg', document.baseURI).href}")`,
    })
    // No native ButtonFace fill behind the translucent svg.
    expect(getComputedStyle(trigger()).backgroundColor).toBe('rgba(0, 0, 0, 0)')
  })

  it('marks trigger and panel with data-hriv-canvas-ui', async () => {
    render(<Harness {...makeProps()} />)
    expect(trigger()).toHaveAttribute('data-hriv-canvas-ui')

    fireEvent.click(trigger())
    const panel = document.getElementById('image-details-drawer')
    expect(panel).toHaveAttribute('data-hriv-canvas-ui')
  })

  describe('Location / Also in rows (#2101)', () => {
    const homedLocation = {
      categoryPath: 'Histology',
      homeCollectionId: 7,
      homeCollectionName: 'Epithelium',
    }
    const contentProps = (overrides: Record<string, unknown> = {}) => ({
      image: { copyright: 'BCIT' },
      programNames: [],
      groupNames: [],
      ...overrides,
    })
    const row = (label: string) =>
      screen.getByText(label, { exact: true }).parentElement as HTMLElement

    it('renders neither row when the homes flag is off, even with location data', () => {
      render(
        <ImageDetailsContent
          {...contentProps({
            image: { copyright: 'BCIT', location: homedLocation },
            alsoIn: [{ id: 9, name: 'Review deck' }],
          })}
        />,
      )

      expect(screen.queryByText('Location:', { exact: true })).not.toBeInTheDocument()
      expect(screen.queryByText('Also in:', { exact: true })).not.toBeInTheDocument()
    })

    it('names a homed image location as filing path › home, linking the home', () => {
      render(
        <ImageDetailsContent
          {...contentProps({
            collectionHomesEnabled: true,
            image: { copyright: 'BCIT', location: homedLocation },
          })}
        />,
      )

      const field = row('Location:')
      expect(field).toHaveTextContent('Location: Histology › Epithelium')
      const link = within(field).getByRole('link', { name: 'Epithelium' })
      expect(link).toHaveAttribute('href', `${window.location.pathname}?collection=7`)
      expect(within(link).getByTestId('CollectionsIcon')).toBeInTheDocument()
    })

    it('navigates in-app on a plain click of the home link, not on modifier clicks', () => {
      const opened: number[] = []
      render(
        <ImageDetailsContent
          {...contentProps({
            collectionHomesEnabled: true,
            image: { copyright: 'BCIT', location: homedLocation },
            onOpenCollection: (id: number) => opened.push(id),
          })}
        />,
      )

      const link = within(row('Location:')).getByRole('link', { name: 'Epithelium' })
      fireEvent.click(link)
      expect(opened).toEqual([7])
      fireEvent.click(link, { metaKey: true })
      expect(opened).toEqual([7])
    })

    it('shows just the collection name when the home collection is unfiled', () => {
      render(
        <ImageDetailsContent
          {...contentProps({
            collectionHomesEnabled: true,
            image: {
              location: {
                categoryPath: null,
                homeCollectionId: 7,
                homeCollectionName: 'Epithelium',
              },
            },
          })}
        />,
      )

      expect(row('Location:')).toHaveTextContent('Location: Epithelium')
    })

    it.each([false, true])(
      'links each category via its ID (collection home: %s)',
      (inCollection) => {
        const child = makeCategory({
          id: 4,
          label: 'Slides',
          parentId: 3,
          collections: [makeCollectionSummary({ id: 7, categoryId: 4, name: 'Epithelium' })],
        })
        const parent = makeCategory({ id: 3, label: 'Histology', children: [child] })
        const navigation = {
          categories: [parent],
          onNavigateCategory: vi.fn(),
          onOpenCollection: vi.fn(),
        }
        render(
          <ImageLocationNavigation.Provider value={navigation}>
            <ImageDetailsContent
              {...contentProps({
                collectionHomesEnabled: true,
                image: {
                  categoryId: inCollection ? null : 4,
                  location: inCollection
                    ? homedLocation
                    : {
                        categoryPath: 'Histology › Slides',
                        homeCollectionId: null,
                        homeCollectionName: null,
                      },
                },
              })}
            />
          </ImageLocationNavigation.Provider>,
        )
        const field = within(row('Location:'))
        const leaf = field.getByRole('link', { name: 'Slides' })
        expect(leaf).toHaveAttribute('href', '/?cat=3,4')
        fireEvent.click(leaf)
        expect(navigation.onNavigateCategory).toHaveBeenCalledExactlyOnceWith([parent, child])
        const ancestor = field.getByRole('link', { name: 'Histology' })
        expect(ancestor).toHaveAttribute('href', '/?cat=3')
        fireEvent.click(ancestor)
        expect(navigation.onNavigateCategory).toHaveBeenLastCalledWith([parent])
        if (inCollection) {
          fireEvent.click(field.getByRole('link', { name: 'Epithelium' }))
          expect(navigation.onOpenCollection).toHaveBeenCalledExactlyOnceWith(7)
        }
      },
    )

    it('links the category by leaf ID when the tree has not loaded', () => {
      render(
        <ImageDetailsContent
          {...contentProps({
            collectionHomesEnabled: true,
            image: {
              categoryId: 4,
              location: {
                categoryPath: 'Histology › Epithelium',
                homeCollectionId: null,
                homeCollectionName: null,
              },
            },
          })}
        />,
      )

      const field = row('Location:')
      expect(field).toHaveTextContent('Location: Histology › Epithelium')
      expect(within(field).getByRole('link')).toHaveAttribute('href', '/?cat=4')
    })

    it('shows Browse root for an unfiled category home', () => {
      render(
        <ImageDetailsContent
          {...contentProps({
            collectionHomesEnabled: true,
            image: {
              location: { categoryPath: null, homeCollectionId: null, homeCollectionName: null },
            },
          })}
        />,
      )

      expect(row('Location:')).toHaveTextContent('Location: Browse root')
      expect(within(row('Location:')).getByRole('link')).toHaveAttribute('href', '/')
    })

    it('shows only the filing path when the server withholds the home identity', () => {
      render(
        <ImageDetailsContent
          {...contentProps({
            collectionHomesEnabled: true,
            image: {
              location: {
                categoryPath: 'Histology',
                homeCollectionId: null,
                homeCollectionName: null,
              },
            },
          })}
        />,
      )

      const field = row('Location:')
      expect(field).toHaveTextContent('Location: Histology')
      expect(within(field).queryByRole('link')).not.toBeInTheDocument()
    })

    it('omits the Location row when the image carries no location payload', () => {
      render(
        <ImageDetailsContent
          {...contentProps({ collectionHomesEnabled: true, image: { copyright: 'BCIT' } })}
        />,
      )

      expect(screen.queryByText('Location:', { exact: true })).not.toBeInTheDocument()
    })

    it('links up to three Also in entries, tailing the rest as plain text', () => {
      render(
        <ImageDetailsContent
          {...contentProps({
            collectionHomesEnabled: true,
            alsoIn: [
              { id: 9, name: 'Review deck' },
              { id: 10, name: 'Quiz bank' },
              { id: 11, name: 'Histology 101' },
              { id: 12, name: 'Extra' },
              { id: 13, name: 'Overflow' },
            ],
          })}
        />,
      )

      const field = row('Also in:')
      expect(field).toHaveTextContent('Also in: Review deck, Quiz bank, Histology 101 (+2 more)')
      expect(within(field).getAllByRole('link')).toHaveLength(3)
      expect(within(field).queryByRole('link', { name: 'Extra' })).not.toBeInTheDocument()
      // The title tooltip still names every collection.
      expect(field).toHaveAttribute(
        'title',
        'Also in: Review deck, Quiz bank, Histology 101, Extra, Overflow',
      )
    })

    it('navigates in-app on a plain click of an Also in link', () => {
      const opened: number[] = []
      render(
        <ImageDetailsContent
          {...contentProps({
            collectionHomesEnabled: true,
            alsoIn: [{ id: 9, name: 'Review deck' }],
            onOpenCollection: (id: number) => opened.push(id),
          })}
        />,
      )

      fireEvent.click(within(row('Also in:')).getByRole('link', { name: 'Review deck' }))
      expect(opened).toEqual([9])
    })

    it('omits the Also in row when there are no other memberships or no data', () => {
      const { rerender } = render(
        <ImageDetailsContent {...contentProps({ collectionHomesEnabled: true, alsoIn: [] })} />,
      )
      expect(screen.queryByText('Also in:', { exact: true })).not.toBeInTheDocument()

      rerender(<ImageDetailsContent {...contentProps({ collectionHomesEnabled: true })} />)
      expect(screen.queryByText('Also in:', { exact: true })).not.toBeInTheDocument()
    })
  })
})
