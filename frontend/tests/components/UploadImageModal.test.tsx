import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>()
  return {
    ...actual,
    uploadSourceImage: vi.fn(),
    bulkImportImages: vi.fn(),
  }
})

// CategoryPickerSelect is mocked as a native select speaking the
// discriminated-destination encoding; it records includeCollections so the
// modal tests can assert the prop is threaded.
vi.mock('../../src/components/CategoryPickerSelect', () => ({
  default: ({
    value,
    onChange,
    label,
    includeCollections,
  }: {
    value: { kind: string; categoryId?: number; collectionId?: number } | null
    onChange: (v: unknown) => void
    label?: string
    includeCollections?: boolean
  }) => {
    const encoded =
      value == null
        ? ''
        : value.kind === 'root'
          ? 'root'
          : value.kind === 'category'
            ? `cat:${value.categoryId}`
            : `col:${value.collectionId}`
    return (
      <select
        data-testid="category-picker"
        data-include-collections={String(!!includeCollections)}
        aria-label={label}
        value={encoded}
        onChange={(e) => {
          const v = e.target.value
          onChange(
            v === ''
              ? null
              : v === 'root'
                ? { kind: 'root' }
                : v.startsWith('cat:')
                  ? { kind: 'category', categoryId: Number(v.slice(4)) }
                  : { kind: 'collection', collectionId: Number(v.slice(4)) },
          )
        }}
      >
        <option value="">Root</option>
        <option value="root">Browse root</option>
        <option value="cat:1">Category 1</option>
        <option value="col:42">Collection 42</option>
      </select>
    )
  },
}))

import UploadImageModal from '../../src/components/UploadImageModal'
import { uploadSourceImage, bulkImportImages } from '../../src/api'
import type { Category, Program } from '../../src/types'

const categories: Category[] = [
  {
    id: 1,
    label: 'Root',
    parentId: null,
    children: [],
    images: [],
    programIds: [],
    groupIds: [],
    sortOrder: 0,
    version: 1,
    cardImageId: null,
    hidden: false,
  },
]

const programs: Program[] = [
  { id: 1, name: 'Medical Lab', oidc_group: null, created_at: '', updated_at: '' },
]

describe('UploadImageModal', () => {
  beforeEach(() => vi.resetAllMocks())

  it('renders title and upload area when open', () => {
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
      />,
    )
    expect(screen.getByText('Upload Images')).toBeInTheDocument()
    expect(screen.getByText(/drag.*drop|choose.*files/i)).toBeInTheDocument()
  })

  it('renders Cancel button', () => {
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
      />,
    )
    expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument()
  })

  it('renders category picker', () => {
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
      />,
    )
    expect(screen.getByTestId('category-picker')).toBeInTheDocument()
  })

  it('orders fields dropzone → name → description → copyright → instructor note → picker (#2102 follow-up)', () => {
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
      />,
    )
    const dropZone = screen.getByText(/Drag and drop images/)
    const name = screen.getByLabelText('Name')
    const description = screen.getByRole('textbox', { name: 'Description' })
    const copyright = screen.getByRole('textbox', { name: 'Copyright' })
    const note = screen.getByRole('textbox', { name: 'Instructor note' })
    const picker = screen.getByTestId('category-picker')
    const chain = [dropZone, name, description, copyright, note, picker]
    for (let i = 0; i < chain.length - 1; i += 1) {
      expect(
        chain[i].compareDocumentPosition(chain[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
  })

  it('toggles visibility with the Hide/Show header button (#2102 follow-up)', async () => {
    vi.mocked(uploadSourceImage).mockResolvedValue({ id: 123 } as never)

    const user = userEvent.setup()
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
      />,
    )

    // New uploads default to active — the header button offers Hide.
    const hideButton = screen.getByRole('button', { name: 'Hide Image from students' })
    expect(hideButton).toHaveTextContent('Hide Image')
    await user.click(hideButton)
    expect(screen.getByRole('button', { name: 'Show Image to students' })).toHaveTextContent(
      'Show Image',
    )

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['image-data'], 'slide.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [file] } })
    await user.click(screen.getByRole('button', { name: 'Add' }))

    await waitFor(() => expect(uploadSourceImage).toHaveBeenCalledTimes(1))
    // active rides position 6
    expect(vi.mocked(uploadSourceImage).mock.calls[0][6]).toBe(false)
  })

  it('renders combined helper text', () => {
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
      />,
    )
    expect(
      screen.getByText(/Uploaded images are processed into zoomable views/),
    ).toBeInTheDocument()
    expect(screen.getByText(/ZIP uploads are automatically extracted/)).toBeInTheDocument()
  })

  it('renders nothing when closed', () => {
    const { container } = render(
      <UploadImageModal
        open={false}
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
      />,
    )
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })

  it('submits from the Name field when Enter is pressed', async () => {
    vi.mocked(uploadSourceImage).mockResolvedValue({
      id: 123,
    } as never)

    const user = userEvent.setup()
    const onUploaded = vi.fn()
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={onUploaded}
        categories={categories}
        programs={programs}
      />,
    )

    const fileInput = document.querySelector('input[type="file"]')
    expect(fileInput).not.toBeNull()
    const file = new File(['image-data'], 'slide.png', { type: 'image/png' })
    fireEvent.change(fileInput as HTMLInputElement, { target: { files: [file] } })

    const nameField = await screen.findByLabelText('Name')
    await user.type(screen.getByRole('textbox', { name: 'Description' }), 'Public text')
    await user.type(screen.getByRole('textbox', { name: 'Instructor note' }), 'Staff text')
    await user.clear(nameField)
    await user.type(nameField, 'Edited slide')
    await user.keyboard('{Enter}')

    await waitFor(() => {
      expect(uploadSourceImage).toHaveBeenCalledTimes(1)
    })
    expect(uploadSourceImage).toHaveBeenCalledWith(
      file,
      'Edited slide',
      undefined,
      undefined,
      'Public text',
      'Staff text',
      true,
      expect.any(Function),
      expect.any(AbortSignal),
      null,
    )
    expect(onUploaded).toHaveBeenCalledTimes(1)
  })

  it('switches to bulk mode with chips and imports multiple files', async () => {
    const job = { id: 7 } as never
    vi.mocked(bulkImportImages).mockResolvedValue(job)

    const user = userEvent.setup()
    const onClose = vi.fn()
    const onBulkImportStarted = vi.fn()
    const onUploadStarted = vi.fn()
    render(
      <UploadImageModal
        open
        onClose={onClose}
        onUploaded={vi.fn()}
        onBulkImportStarted={onBulkImportStarted}
        onUploadStarted={onUploadStarted}
        categories={categories}
        programs={programs}
      />,
    )

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const a = new File(['a'], 'a.png', { type: 'image/png' })
    const b = new File(['bb'], 'b.jpg', { type: 'image/jpeg' })
    fireEvent.change(fileInput, { target: { files: [a, b] } })

    expect(screen.getByText('2 files selected')).toBeInTheDocument()
    expect(screen.getByText('a.png')).toBeInTheDocument()
    expect(screen.getByText('b.jpg')).toBeInTheDocument()
    // Name field is hidden in bulk mode
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Import 2 files' }))

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(bulkImportImages).toHaveBeenCalledTimes(1)
    expect(onUploadStarted).toHaveBeenCalledWith(expect.any(Number), '2 files', 3)
    expect(onBulkImportStarted).toHaveBeenCalledWith(job, '2 files', 3, expect.any(Number))
  })

  it('treats a single zip file as bulk mode', () => {
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
      />,
    )

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const zip = new File(['zip-data'], 'batch.zip', { type: 'application/zip' })
    fireEvent.change(fileInput, { target: { files: [zip] } })

    expect(screen.getByRole('button', { name: 'Import 1 file' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument()
  })

  it('returns to single-image mode when a chip is removed', async () => {
    const user = userEvent.setup()
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
      />,
    )

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const a = new File(['a'], 'first.png', { type: 'image/png' })
    const b = new File(['b'], 'second.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [a, b] } })

    const chip = screen.getByText('second.png').closest('.MuiChip-root') as HTMLElement
    await user.click(within(chip).getByTestId('CancelIcon'))

    // Back in single mode: name auto-filled from the remaining file
    expect(await screen.findByLabelText('Name')).toHaveValue('first')
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument()
  })

  it('accepts files dropped onto the drop zone', () => {
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
      />,
    )

    const dropZone = screen.getByText(/Drag and drop images/).parentElement as HTMLElement
    const file = new File(['x'], 'dropped.png', { type: 'image/png' })
    fireEvent.dragOver(dropZone, { dataTransfer: { files: [file] } })
    fireEvent.drop(dropZone, { dataTransfer: { files: [file] } })

    expect(screen.getByText('dropped.png')).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveValue('dropped')
  })

  it('ignores dropped files with unsupported types', () => {
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
      />,
    )

    const dropZone = screen.getByText(/Drag and drop images/).parentElement as HTMLElement
    const file = new File(['x'], 'notes.txt', { type: 'text/plain' })
    fireEvent.drop(dropZone, { dataTransfer: { files: [file] } })

    expect(screen.queryByText('notes.txt')).not.toBeInTheDocument()
    expect(screen.getByText(/Drag and drop images/)).toBeInTheDocument()
  })

  it('pre-populates from initialFiles and derives the name', () => {
    const file = new File(['x'], 'preloaded.png', { type: 'image/png' })
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        categories={categories}
        programs={programs}
        initialFiles={[file]}
      />,
    )

    expect(screen.getByText('preloaded.png')).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveValue('preloaded')
  })

  it('shows an error alert and notifies onUploadFailed when a single upload fails', async () => {
    vi.mocked(uploadSourceImage).mockRejectedValue(new Error('disk full'))
    // userMessage falls back to the generic message for plain Errors

    const user = userEvent.setup()
    const onUploadFailed = vi.fn()
    const onClose = vi.fn()
    render(
      <UploadImageModal
        open
        onClose={onClose}
        onUploaded={vi.fn()}
        onUploadFailed={onUploadFailed}
        categories={categories}
        programs={programs}
      />,
    )

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['x'], 'fail.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [file] } })

    await user.click(screen.getByRole('button', { name: 'Add' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Upload failed')
    expect(onUploadFailed).toHaveBeenCalledWith(expect.any(Number), 'Upload failed')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes quietly when a bulk upload is cancelled via Cancel', async () => {
    vi.mocked(bulkImportImages).mockImplementationOnce(
      (_files, _cat, _c, _n, _i, _a, _p, signal?: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }) as never,
    )

    const user = userEvent.setup()
    const onClose = vi.fn()
    const onUploadFailed = vi.fn()
    render(
      <UploadImageModal
        open
        onClose={onClose}
        onUploaded={vi.fn()}
        onUploadFailed={onUploadFailed}
        categories={categories}
        programs={programs}
      />,
    )

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const a = new File(['a'], 'a.png', { type: 'image/png' })
    const b = new File(['b'], 'b.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [a, b] } })

    await user.click(screen.getByRole('button', { name: 'Import 2 files' }))
    expect(await screen.findByRole('button', { name: 'Uploading...' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: /cancel/i }))

    await waitFor(() =>
      expect(onUploadFailed).toHaveBeenCalledWith(expect.any(Number), 'Upload cancelled'),
    )
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('reports upload progress with formatted byte counts', async () => {
    let emitProgress: (fraction: number) => void = () => {}
    vi.mocked(uploadSourceImage).mockImplementationOnce(
      (_file, _name, _cat, _c, _n, _i, _a, onProgress?: (fraction: number) => void) => {
        emitProgress = onProgress ?? emitProgress
        return new Promise(() => {}) as never
      },
    )

    const user = userEvent.setup()
    const onUploadProgress = vi.fn()
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={vi.fn()}
        onUploadProgress={onUploadProgress}
        categories={categories}
        programs={programs}
      />,
    )

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File([new Uint8Array(2048)], 'big.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [file] } })
    expect(screen.getByText('2.0 KB')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(uploadSourceImage).toHaveBeenCalledTimes(1))

    act(() => emitProgress(0.5))
    expect(await screen.findByText(/Uploading: 50%/)).toBeInTheDocument()
    expect(onUploadProgress).toHaveBeenCalledWith(expect.any(Number), 0.5)
  })

  it('uploads only once when submitted twice synchronously', async () => {
    let resolveUpload: (value: { id: number }) => void = () => {}
    vi.mocked(uploadSourceImage).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpload = resolve
        }) as never,
    )

    const onUploaded = vi.fn()
    render(
      <UploadImageModal
        open
        onClose={vi.fn()}
        onUploaded={onUploaded}
        categories={categories}
        programs={programs}
      />,
    )

    const fileInput = document.querySelector('input[type="file"]')
    expect(fileInput).not.toBeNull()
    const file = new File(['image-data'], 'slide.png', { type: 'image/png' })
    fireEvent.change(fileInput as HTMLInputElement, { target: { files: [file] } })

    const nameField = await screen.findByLabelText('Name')
    // Two synchronous Enter presses before React re-renders with
    // uploading=true — the ref guard must dedupe them.
    fireEvent.keyDown(nameField, { key: 'Enter' })
    fireEvent.keyDown(nameField, { key: 'Enter' })

    await waitFor(() => {
      expect(uploadSourceImage).toHaveBeenCalledTimes(1)
    })
    resolveUpload({ id: 123 })
    await waitFor(() => {
      expect(onUploaded).toHaveBeenCalledTimes(1)
    })
    expect(uploadSourceImage).toHaveBeenCalledTimes(1)
  })

  describe('collection destinations (epic #2091/#2098)', () => {
    it('threads includeCollections to the picker only when the flag is on', () => {
      const { rerender } = render(
        <UploadImageModal
          open
          onClose={vi.fn()}
          onUploaded={vi.fn()}
          categories={categories}
          programs={programs}
        />,
      )
      expect(screen.getByTestId('category-picker').dataset.includeCollections).toBe('false')

      rerender(
        <UploadImageModal
          open
          onClose={vi.fn()}
          onUploaded={vi.fn()}
          categories={categories}
          collectionHomesEnabled
          programs={programs}
        />,
      )
      expect(screen.getByTestId('category-picker').dataset.includeCollections).toBe('true')
    })

    it('uploads a single image into a home collection', async () => {
      vi.mocked(uploadSourceImage).mockResolvedValue({ id: 123 } as never)

      const user = userEvent.setup()
      render(
        <UploadImageModal
          open
          onClose={vi.fn()}
          onUploaded={vi.fn()}
          categories={categories}
          collectionHomesEnabled
          programs={programs}
        />,
      )

      await user.selectOptions(screen.getByTestId('category-picker'), 'col:42')
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
      const file = new File(['image-data'], 'slide.png', { type: 'image/png' })
      fireEvent.change(fileInput, { target: { files: [file] } })
      await user.click(screen.getByRole('button', { name: 'Add' }))

      await waitFor(() => {
        expect(uploadSourceImage).toHaveBeenCalledTimes(1)
      })
      const args = vi.mocked(uploadSourceImage).mock.calls[0]
      // category stays unset; the home collection rides position 10
      expect(args[2]).toBeUndefined()
      expect(args[9]).toBe(42)
    })

    it('bulk-imports into a home collection', async () => {
      const job = { id: 7 } as never
      vi.mocked(bulkImportImages).mockResolvedValue(job)

      const user = userEvent.setup()
      render(
        <UploadImageModal
          open
          onClose={vi.fn()}
          onUploaded={vi.fn()}
          categories={categories}
          collectionHomesEnabled
          programs={programs}
        />,
      )

      await user.selectOptions(screen.getByTestId('category-picker'), 'col:42')
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
      const a = new File(['a'], 'a.png', { type: 'image/png' })
      const b = new File(['b'], 'b.png', { type: 'image/png' })
      fireEvent.change(fileInput, { target: { files: [a, b] } })
      await user.click(screen.getByRole('button', { name: 'Import 2 files' }))

      await waitFor(() => expect(bulkImportImages).toHaveBeenCalledTimes(1))
      const args = vi.mocked(bulkImportImages).mock.calls[0]
      expect(args[1]).toBeNull()
      expect(args[8]).toBe(42)
    })

    it('pre-selects the collection destination from the collectionId prop and renders no picker (#2101, #2102 follow-up)', async () => {
      vi.mocked(uploadSourceImage).mockResolvedValue({ id: 123 } as never)

      const user = userEvent.setup()
      render(
        <UploadImageModal
          open
          onClose={vi.fn()}
          onUploaded={vi.fn()}
          categories={categories}
          collectionId={42}
          collectionHomesEnabled
          programs={programs}
        />,
      )

      // Opened from a collection's Upload affordance the destination is
      // fixed to it — no picker renders.
      expect(screen.queryByTestId('category-picker')).not.toBeInTheDocument()

      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
      const file = new File(['image-data'], 'slide.png', { type: 'image/png' })
      fireEvent.change(fileInput, { target: { files: [file] } })
      await user.click(screen.getByRole('button', { name: 'Add' }))

      await waitFor(() => expect(uploadSourceImage).toHaveBeenCalledTimes(1))
      expect(vi.mocked(uploadSourceImage).mock.calls[0][9]).toBe(42)
    })

    it('uploads to the Browse root with neither key set', async () => {
      vi.mocked(uploadSourceImage).mockResolvedValue({ id: 123 } as never)

      const user = userEvent.setup()
      render(
        <UploadImageModal
          open
          onClose={vi.fn()}
          onUploaded={vi.fn()}
          categories={categories}
          collectionHomesEnabled
          programs={programs}
        />,
      )

      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
      const file = new File(['image-data'], 'slide.png', { type: 'image/png' })
      fireEvent.change(fileInput, { target: { files: [file] } })
      await user.click(screen.getByRole('button', { name: 'Add' }))

      await waitFor(() => {
        expect(uploadSourceImage).toHaveBeenCalledTimes(1)
      })
      const args = vi.mocked(uploadSourceImage).mock.calls[0]
      expect(args[2]).toBeUndefined()
      expect(args[9]).toBeNull()
    })
  })
})
