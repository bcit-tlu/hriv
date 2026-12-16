/**
 * Unit tests for the core api.ts module — covers the generic request helper,
 * token management, ApiError, and every thin wrapper function not already
 * covered by adminTaskApi.test.ts.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ── Mock fetch globally ──────────────────────────────────────────────────
const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

// Stub localStorage
const storage: Record<string, string> = {}
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage[key] ?? null,
  setItem: (key: string, val: string) => {
    storage[key] = val
  },
  removeItem: (key: string) => {
    delete storage[key]
  },
  clear: () => {
    for (const key of Object.keys(storage)) delete storage[key]
  },
  get length() {
    return Object.keys(storage).length
  },
  key: (i: number) => Object.keys(storage)[i] ?? null,
})

// Stub crypto.randomUUID (SESSION_ID is captured at module load, so this
// must be stubbed before the import — Vitest hoists stubGlobal).
vi.stubGlobal('crypto', { randomUUID: () => 'test-session-id' })

import {
  setToken,
  getToken,
  clearUserStorage,
  ApiError,
  ApiTransportError,
  fetchStatus,
  fetchCategoryTree,
  createCategory,
  updateCategory,
  deleteCategory,
  fetchImage,
  fetchImages,
  fetchUncategorizedImages,
  updateImage,
  deleteImage,
  fetchImageSourceInfo,
  bulkUpdateImages,
  bulkDeleteImages,
  fetchRecycleBinImages,
  restoreRecycleBinImages,
  purgeRecycleBinImages,
  convertCategoryToCollection,
  convertCollectionToCategory,
  fetchCategoryDeleteImpact,
  fetchCollectionDeleteImpact,
  fetchConvertToCategoryImpact,
  getTileOrder,
  putTileOrder,
  tileOrderConflictCurrent,
  type TileOrderResponse,
  fetchCollections,
  fetchCollectionsPaged,
  fetchCollectionsGraph,
  fetchCollectionOwners,
  fetchCollection,
  fetchImageCollections,
  createCollection,
  updateCollection,
  deleteCollection,
  replaceCollectionImages,
  saveCollectionViewport,
  moveCollection,
  replaceCollectionOwners,
  transferCollection,
  collectionConflictCurrent,
  fetchOidcEnabled,
  getOidcLoginUrl,
  fetchUsers,
  loginUser,
  createUser,
  mintPasswordSetupLink,
  updateUser,
  deleteUser as apiDeleteUser,
  bulkUpdateUserProgram,
  fetchUsersPaged,
  bulkUpdateUserRole,
  bulkDeleteUsers,
  addGroupMembersBulk,
  removeGroupMembersBulk,
  addGroupInstructorsBulk,
  removeGroupInstructorsBulk,
  fetchFilesImportArchives,
  rerunFilesImportArchive,
  deleteFilesImportArchive,
  listExportArchives,
  purgeExportArchive,
  startRebuildTiles,
  getUploadStatus,
  finalizeUpload,
  uploadTaskFile,
  type FilesImportArchive,
  type FilesImportArchiveDeleteResponse,
  type ExportArchive,
  fetchPrograms,
  createProgram,
  updateProgram,
  deleteProgram,
  fetchGroups,
  createGroup,
  updateGroup,
  deleteGroup,
  fetchGroupMembers,
  addGroupMember,
  removeGroupMember,
  fetchGroupInstructors,
  addGroupInstructor,
  removeGroupInstructor,
  fetchSourceImage,
  listSourceImages,
  fetchBulkImportJob,
  reportIssue,
  fetchVersions,
  fetchFeatures,
  fetchFrontendVersion,
  downloadAdminTaskResult,
  startDbExport,
  startFilesExport,
  initFilesImport,
  fetchAdminTasks,
  fetchAdminTask,
  cancelAdminTask,
  listJobs,
  fetchRebuildTilesCapability,
  startParallelRebuildTiles,
  fetchJobItems,
  cancelJob,
  retryJobItem,
  retryFailedJobItems,
  uploadSourceImage,
  bulkImportImages,
  replaceImage,
  type ApiCategory,
  type ApiCategoryTree,
  type ApiImage,
  attachedCategoriesFromError,
  reassignRequiredFromError,
  type ApiUser,
  type ApiProgram,
  type ApiSourceImage,
  setApiFailureObserver,
  userMessage,
} from '../src/api'

import { setClientSyntheticMode } from '../src/syntheticMode'
import { makeApiCollection, makeApiCollectionSummary } from './helpers/fixtures'

// ── Helpers ──────────────────────────────────────────────────────────────

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    statusText: 'OK',
    headers: { get: () => null },
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  })
}

function noContentResponse() {
  return Promise.resolve({
    ok: true,
    status: 204,
    statusText: 'No Content',
    headers: { get: () => null },
    json: () => Promise.reject(new Error('no body')),
    text: () => Promise.resolve(''),
  })
}

function errorResponse(status: number, body: string, requestId?: string) {
  return Promise.resolve({
    ok: false,
    status,
    statusText: body,
    headers: { get: (key: string) => (key === 'X-Request-ID' ? (requestId ?? null) : null) },
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(body),
  })
}

const CATEGORY_FIXTURE: ApiCategory = {
  id: 1,
  label: 'Architecture',
  parent_id: null,
  program_ids: [],
  group_ids: [],
  status: null,
  sort_order: 0,
  version: 1,
  metadata_extra: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const TREE_FIXTURE: ApiCategoryTree = {
  ...CATEGORY_FIXTURE,
  children: [],
  images: [],
}

const IMAGE_FIXTURE: ApiImage = {
  id: 1,
  name: 'test.jpg',
  thumb: '/thumb/1.jpg',
  tile_sources: '/tiles/1',
  category_id: 1,
  copyright: null,
  description: null,
  active: true,
  sort_order: 0,
  metadata_extra: null,
  version: 1,
  width: 100,
  height: 100,
  file_size: 1024,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const USER_FIXTURE: ApiUser = {
  id: 1,
  name: 'Admin',
  email: 'admin@example.ca',
  role: 'admin',
  program_ids: [],
  program_names: [],
  group_ids: [],
  group_names: [],
  last_access: null,
  metadata_extra: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const PROGRAM_FIXTURE: ApiProgram = {
  id: 1,
  name: 'Medical Lab',
  oidc_group: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

// ── Tests ────────────────────────────────────────────────────────────────

describe('Token management', () => {
  afterEach(() => setToken(null))

  it('setToken stores and getToken retrieves', () => {
    setToken('abc123')
    expect(getToken()).toBe('abc123')
    expect(storage['hriv_token']).toBe('abc123')
  })

  it('setToken(null) clears the token', () => {
    setToken('abc123')
    setToken(null)
    expect(getToken()).toBeNull()
    expect(storage['hriv_token']).toBeUndefined()
  })

  it('clearUserStorage removes all hriv_ and hriv- keys', () => {
    storage['hriv_token'] = 'jwt'
    storage['hriv_user'] = '{"id":1}'
    storage['hriv-color-mode'] = 'dark'
    storage['other-app-key'] = 'keep-me'
    setToken('jwt')

    clearUserStorage()

    expect(getToken()).toBeNull()
    expect(storage['hriv_token']).toBeUndefined()
    expect(storage['hriv_user']).toBeUndefined()
    expect(storage['hriv-color-mode']).toBeUndefined()
    expect(storage['other-app-key']).toBe('keep-me')
  })
})

describe('ApiError', () => {
  it('has correct status and message', () => {
    const err = new ApiError(404, 'Not Found')
    expect(err.status).toBe(404)
    expect(err.message).toBe('API 404: Not Found')
    expect(err.name).toBe('ApiError')
    expect(err).toBeInstanceOf(Error)
  })
})

describe('ApiTransportError', () => {
  it('has the transport request context', () => {
    const err = new ApiTransportError('Network error', { method: 'GET', path: '/status' })
    expect(err.name).toBe('ApiTransportError')
    expect(err.method).toBe('GET')
    expect(err.path).toBe('/status')
  })
})

describe('userMessage', () => {
  afterEach(() => {
    setApiFailureObserver(null)
  })

  it('returns friendly message for concurrency-style 409s', () => {
    const err = new ApiError(409, 'Resource has been modified by another client')
    expect(userMessage(err, 'fallback')).toBe(
      'This item was modified by another user. Please refresh and try again.',
    )
  })

  it('returns friendly message for 409s without usable detail', () => {
    const err = new ApiError(409, '')
    expect(userMessage(err, 'fallback')).toBe(
      'This item was modified by another user. Please refresh and try again.',
    )
  })

  it('returns specific detail for 409 conflicts with usable backend messages', () => {
    const err = new ApiError(409, 'Group name already exists')
    expect(userMessage(err, 'fallback')).toBe('Group name already exists')
  })

  it('extracts attached categories from structured 409 details', () => {
    const err = new ApiError(409, 'Group is attached to one or more categories', {
      message: 'Group is attached to one or more categories',
      category_ids: [1, 2],
      categories: [
        { id: 1, label: 'Italian' },
        { id: 2, label: 'Gothic' },
      ],
    })

    expect(attachedCategoriesFromError(err)).toEqual([
      { id: 1, label: 'Italian' },
      { id: 2, label: 'Gothic' },
    ])
  })

  it('returns null for non-structured attached categories errors', () => {
    expect(
      attachedCategoriesFromError(new ApiError(409, 'Group is attached to one or more categories')),
    ).toBeNull()
    expect(attachedCategoriesFromError(new TypeError('nope'))).toBeNull()
  })

  it('extracts affected collections from reassign_required 409 details', () => {
    const err = new ApiError(409, 'These collections hold images', {
      code: 'reassign_required',
      message: 'These collections hold images',
      collections: [
        { id: 1, name: 'Histology Set', type: 'sequence' },
        { id: 2, name: 'Gross Anatomy', type: 'synchronized' },
      ],
    })

    expect(reassignRequiredFromError(err)).toEqual([
      { id: 1, name: 'Histology Set', type: 'sequence' },
      { id: 2, name: 'Gross Anatomy', type: 'synchronized' },
    ])
  })

  it('returns null for non-structured or wrong-status reassign errors', () => {
    expect(reassignRequiredFromError(new ApiError(409, 'plain conflict'))).toBeNull()
    // Only a 409 carries the retry contract — a 422 validation error with a
    // lookalike payload must not arm the picker.
    expect(
      reassignRequiredFromError(
        new ApiError(422, 'x', { code: 'reassign_required', message: 'x', collections: [] }),
      ),
    ).toBeNull()
    expect(
      reassignRequiredFromError(
        new ApiError(409, 'x', { code: 'other_code', message: 'x', collections: [] }),
      ),
    ).toBeNull()
    expect(reassignRequiredFromError(new TypeError('nope'))).toBeNull()
  })

  it('returns detail for short 4xx errors', () => {
    const err = new ApiError(422, 'Name already exists')
    expect(userMessage(err, 'fallback')).toBe('Name already exists')
  })

  it('returns a clear message for 413 detail', () => {
    const err = new ApiError(413, '<!DOCTYPE html><html>error page</html>')
    expect(userMessage(err, 'Too large')).toBe('This file is too large to upload.')
  })

  it('returns the backend detail for 413 zip-limit rejections', () => {
    const detail = "Zip archive 'batch.zip' contains more than 2000 image files"
    const err = new ApiError(413, detail)
    expect(userMessage(err, 'Too large')).toBe(detail)
  })

  it('returns a clear message for 413 without usable detail', () => {
    const err = new ApiError(413, '')
    expect(userMessage(err, 'Too large')).toBe('This file is too large to upload.')
  })

  it('returns detail for 507 storage errors', () => {
    const err = new ApiError(
      507,
      'Insufficient space to upload archive: required 1 bytes, available 0 bytes',
    )
    expect(userMessage(err, 'fallback')).toBe(
      'Insufficient space to upload archive: required 1 bytes, available 0 bytes',
    )
  })

  it('returns fallback for detail exceeding 200 chars', () => {
    const err = new ApiError(400, 'x'.repeat(201))
    expect(userMessage(err, 'fallback')).toBe('fallback')
  })

  it('returns fallback for empty detail', () => {
    const err = new ApiError(400, '')
    expect(userMessage(err, 'fallback')).toBe('fallback')
  })

  it('returns fallback for whitespace-only detail', () => {
    const err = new ApiError(400, '   ')
    expect(userMessage(err, 'fallback')).toBe('fallback')
  })

  it('returns fallback for 5xx errors', () => {
    const err = new ApiError(500, 'Internal Server Error')
    expect(userMessage(err, 'fallback')).toBe('fallback')
  })

  it('can surface a usable server detail without changing the default policy', () => {
    const err = new ApiError(500, 'Unable to store the collection snapshot')
    expect(userMessage(err, 'fallback', { includeServerDetail: true })).toBe(err.detail)
  })

  it.each(['', '   ', '<html>Internal Server Error</html>', 'x'.repeat(201)])(
    'keeps the fallback for unusable server detail %j',
    (detail) => {
      expect(
        userMessage(new ApiError(500, detail), 'fallback', { includeServerDetail: true }),
      ).toBe('fallback')
    },
  )

  it('returns network message for TypeError', () => {
    expect(userMessage(new TypeError('Failed to fetch'), 'fallback')).toBe(
      'Network error \u2014 check your connection and try again.',
    )
  })

  it('notifies the API failure observer for ApiError values', () => {
    const observer = vi.fn()
    setApiFailureObserver(observer)

    expect(
      userMessage(
        new ApiError(503, 'Backend unavailable', undefined, {
          method: 'GET',
          path: '/images',
          requestId: 'req-123',
        }),
        'fallback',
      ),
    ).toBe('fallback')
    expect(observer).toHaveBeenCalledWith(
      expect.any(ApiError),
      expect.objectContaining({
        method: 'GET',
        path: '/images',
        requestId: 'req-123',
        status: 503,
      }),
    )
  })

  it('notifies the API failure observer for transport errors', () => {
    const observer = vi.fn()
    setApiFailureObserver(observer)

    expect(
      userMessage(
        new ApiTransportError('Network error', { method: 'POST', path: '/images' }),
        'fallback',
      ),
    ).toBe('Network error \u2014 check your connection and try again.')
    expect(observer).toHaveBeenCalledWith(
      expect.any(ApiTransportError),
      expect.objectContaining({
        method: 'POST',
        path: '/images',
      }),
    )
  })

  it('returns fallback for AbortError', () => {
    const err = new DOMException('Aborted', 'AbortError')
    expect(userMessage(err, 'fallback')).toBe('fallback')
  })

  it('returns fallback for unknown error types', () => {
    expect(userMessage('unexpected', 'fallback')).toBe('fallback')
    expect(userMessage(42, 'fallback')).toBe('fallback')
    expect(userMessage(null, 'fallback')).toBe('fallback')
  })

  it('returns a clear message for HTML fragment detail on 413', () => {
    expect(userMessage(new ApiError(400, '<div>Service Unavailable</div>'), 'fallback')).toBe(
      'fallback',
    )
    expect(
      userMessage(new ApiError(413, '<h1>413 Request Entity Too Large</h1>'), 'fallback'),
    ).toBe('This file is too large to upload.')
    expect(userMessage(new ApiError(400, '<pre>Error details</pre>'), 'fallback')).toBe('fallback')
    expect(
      userMessage(new ApiError(400, '<table><tr><td>Error</td></tr></table>'), 'fallback'),
    ).toBe('fallback')
  })
})

describe('request helper (via wrapper functions)', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('test-jwt')
  })
  afterEach(() => setToken(null))

  it('sends auth + session headers on every request', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([]))
    await fetchCategoryTree()

    const [, init] = mockFetch.mock.calls[0]
    expect(init.headers['Authorization']).toBe('Bearer test-jwt')
    expect(init.headers['X-Session-ID']).toBeDefined()
    expect(init.headers['Content-Type']).toBe('application/json')
  })

  it('omits Authorization header when no token is set', async () => {
    setToken(null)
    mockFetch.mockReturnValueOnce(jsonResponse([]))
    await fetchCategoryTree()

    const [, init] = mockFetch.mock.calls[0]
    expect(init.headers['Authorization']).toBeUndefined()
    expect(init.headers['X-Session-ID']).toBeDefined()
  })

  it('throws ApiError on non-OK response', async () => {
    mockFetch.mockReturnValueOnce(errorResponse(403, 'Forbidden'))
    await expect(fetchCategoryTree()).rejects.toThrow(ApiError)
  })

  it('throws ApiError with correct status code', async () => {
    mockFetch.mockReturnValueOnce(errorResponse(422, 'Validation Error', 'req-422'))
    try {
      await fetchCategoryTree()
      expect.fail('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError)
      expect((e as ApiError).status).toBe(422)
      expect((e as ApiError).message).toContain('422')
      expect((e as ApiError).requestId).toBe('req-422')
    }
  })

  it('throws ApiTransportError on fetch network failures', async () => {
    mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(fetchCategoryTree()).rejects.toThrow(ApiTransportError)
  })

  it('falls back to statusText when text() rejects', async () => {
    mockFetch.mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        headers: { get: () => null },
        json: () => Promise.reject(new Error('no json')),
        text: () => Promise.reject(new Error('no text')),
      }),
    )
    try {
      await fetchCategoryTree()
      expect.fail('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError)
      expect((e as ApiError).status).toBe(500)
      expect((e as ApiError).message).toContain('Internal Server Error')
    }
  })

  it('surfaces object detail messages from error payloads', async () => {
    mockFetch.mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 409,
        statusText: 'Conflict',
        headers: { get: () => null },
        json: () =>
          Promise.resolve({
            detail: { message: 'Group is attached to one or more categories', category_ids: [1] },
          }),
        text: () =>
          Promise.resolve(
            JSON.stringify({
              detail: {
                message: 'Group is attached to one or more categories',
                category_ids: [1],
              },
            }),
          ),
      }),
    )

    await expect(createGroup({ name: 'New Group' })).rejects.toMatchObject({
      status: 409,
      detail: 'Group is attached to one or more categories',
      data: {
        message: 'Group is attached to one or more categories',
        category_ids: [1],
      },
    })
  })

  it('never surfaces "[object Object]" for structured detail without a message field', async () => {
    const body = JSON.stringify({ detail: { category_ids: [1] } })
    mockFetch.mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: { get: () => null },
        json: () => Promise.resolve({ detail: { category_ids: [1] } }),
        text: () => Promise.resolve(body),
      }),
    )

    try {
      await createGroup({ name: 'New Group' })
      expect.unreachable('createGroup should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError)
      const err = e as ApiError
      expect(err.status).toBe(400)
      expect(err.detail).toBe('')
      expect(err.data).toEqual({ category_ids: [1] })
      expect(userMessage(err, 'fallback')).toBe('fallback')
    }
  })

  it('never surfaces "null" for a null detail', async () => {
    const body = JSON.stringify({ detail: null })
    mockFetch.mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: { get: () => null },
        json: () => Promise.resolve({ detail: null }),
        text: () => Promise.resolve(body),
      }),
    )

    try {
      await createGroup({ name: 'New Group' })
      expect.unreachable('createGroup should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError)
      const err = e as ApiError
      expect(err.detail).toBe('')
      expect(userMessage(err, 'fallback')).toBe('fallback')
    }
  })
})

// ── Status ───────────────────────────────────────────────────────────────

describe('fetchStatus', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('sends GET to /api/status without auth or Content-Type headers', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ maintenance: false, version: '1.0.0' }))
    const result = await fetchStatus()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/status')
    expect(mockFetch.mock.calls[0][1]).toBeUndefined()
    expect(result).toEqual({ maintenance: false, version: '1.0.0' })
  })

  it('throws ApiError on non-OK response', async () => {
    mockFetch.mockReturnValueOnce(errorResponse(503, 'Service Unavailable'))
    await expect(fetchStatus()).rejects.toThrow(ApiError)
  })
})

// ── Categories ───────────────────────────────────────────────────────────

describe('Category API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('fetchCategoryTree sends GET to /api/categories/tree', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([TREE_FIXTURE]))
    const result = await fetchCategoryTree()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/categories/tree')
    expect(result).toEqual([TREE_FIXTURE])
  })

  it('fetchCategoryTree returns tree and reports browse headers', async () => {
    mockFetch.mockReturnValueOnce(
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: {
          get: (name: string) =>
            name.toLowerCase() === 'etag'
              ? 'W/"abc"'
              : name.toLowerCase() === 'x-browse-revision'
                ? '7'
                : null,
        },
        json: () => Promise.resolve([TREE_FIXTURE]),
        text: () => Promise.resolve(JSON.stringify([TREE_FIXTURE])),
      }),
    )
    const onHeaders = vi.fn()
    const result = await fetchCategoryTree(undefined, onHeaders)
    expect(result).toEqual([TREE_FIXTURE])
    expect(onHeaders).toHaveBeenCalledWith({ etag: 'W/"abc"', revision: 7, status: 200 })
  })

  it('fetchCategoryTree returns null on 304 and reports browse headers', async () => {
    mockFetch.mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 304,
        statusText: 'Not Modified',
        headers: {
          get: (name: string) => (name.toLowerCase() === 'x-browse-revision' ? '7' : null),
        },
        json: () => Promise.resolve(null),
        text: () => Promise.resolve(''),
      }),
    )
    const onHeaders = vi.fn()
    const result = await fetchCategoryTree(undefined, onHeaders)
    expect(result).toBeNull()
    expect(onHeaders).toHaveBeenCalledWith({ etag: null, revision: 7, status: 304 })
  })

  it('createCategory sends POST with body', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(CATEGORY_FIXTURE))
    const result = await createCategory({ label: 'Architecture' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/categories/')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ label: 'Architecture' })
    expect(result).toEqual(CATEGORY_FIXTURE)
  })

  it('updateCategory sends PATCH with body', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(CATEGORY_FIXTURE))
    await updateCategory(1, { label: 'New Label' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/categories/1')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual({ label: 'New Label' })
  })

  it('updateCategory sends If-Match header when version is provided', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(CATEGORY_FIXTURE))
    await updateCategory(1, { label: 'New Label' }, 5)
    const [, init] = mockFetch.mock.calls[0]
    expect(init.headers['If-Match']).toBe('"5"')
  })

  it('updateCategory omits If-Match header when version is undefined', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(CATEGORY_FIXTURE))
    await updateCategory(1, { label: 'New Label' })
    const [, init] = mockFetch.mock.calls[0]
    expect(init.headers['If-Match']).toBeUndefined()
  })

  it('deleteCategory sends DELETE', async () => {
    mockFetch.mockReturnValueOnce(noContentResponse())
    await deleteCategory(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/categories/1')
    expect(init.method).toBe('DELETE')
  })
})

// ── Images ───────────────────────────────────────────────────────────────

describe('Image API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('fetchImage sends GET to /api/images/:id', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(IMAGE_FIXTURE))
    const result = await fetchImage(1)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/images/1')
    expect(result).toEqual(IMAGE_FIXTURE)
  })

  it('fetchImageSourceInfo maps the source-info response to camel case', async () => {
    mockFetch.mockReturnValueOnce(
      jsonResponse({
        original_filename: 'scan.tif',
        file_type: 'TIF',
        uploaded_by_name: 'Image Uploader',
      }),
    )

    const result = await fetchImageSourceInfo(1)

    expect(mockFetch.mock.calls[0][0]).toBe('/api/images/1/source-info')
    expect(result).toEqual({
      originalFilename: 'scan.tif',
      fileType: 'TIF',
      uploadedByName: 'Image Uploader',
    })
  })

  it('fetchImages without category sends GET to /api/images/', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([IMAGE_FIXTURE]))
    await fetchImages()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/images/')
  })

  it('fetchImages with category appends query param', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([IMAGE_FIXTURE]))
    await fetchImages(5)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/images/?category_id=5')
  })

  it('fetchUncategorizedImages sends correct query', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([]))
    await fetchUncategorizedImages()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/images/?uncategorized=true')
  })

  it('updateImage sends PATCH with body', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(IMAGE_FIXTURE))
    await updateImage(1, { name: 'renamed.jpg' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/images/1')
    expect(init.method).toBe('PATCH')
  })

  it('updateImage sends If-Match header when version is provided', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(IMAGE_FIXTURE))
    await updateImage(1, { name: 'renamed.jpg' }, 3)
    const [, init] = mockFetch.mock.calls[0]
    expect(init.headers['If-Match']).toBe('"3"')
  })

  it('updateImage omits If-Match header when version is undefined', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(IMAGE_FIXTURE))
    await updateImage(1, { name: 'renamed.jpg' })
    const [, init] = mockFetch.mock.calls[0]
    expect(init.headers['If-Match']).toBeUndefined()
  })

  it('deleteImage sends DELETE', async () => {
    mockFetch.mockReturnValueOnce(noContentResponse())
    await deleteImage(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/images/1')
    expect(init.method).toBe('DELETE')
    expect(init.headers['X-Client-Synthetic']).toBe('false')
  })

  it('deleteImage propagates the client synthetic header when enabled', async () => {
    setClientSyntheticMode(true)
    mockFetch.mockReturnValueOnce(noContentResponse())
    await deleteImage(1)
    const [, init] = mockFetch.mock.calls[0]
    expect(init.headers['X-Client-Synthetic']).toBe('true')
    setClientSyntheticMode(false)
  })

  it('bulkUpdateImages sends PATCH to /api/images/bulk', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([IMAGE_FIXTURE]))
    await bulkUpdateImages({ image_ids: [1, 2], active: false })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/images/bulk')
    expect(init.method).toBe('PATCH')
  })

  it('updateImage passes home_collection_id and keep_link through (epic #2091)', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(IMAGE_FIXTURE))
    await updateImage(1, { home_collection_id: 12, keep_link: true })
    const [, init] = mockFetch.mock.calls[0]
    expect(JSON.parse(init.body as string)).toMatchObject({
      home_collection_id: 12,
      keep_link: true,
    })
  })

  it('updateImage sends explicit nulls for the Browse-root move', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(IMAGE_FIXTURE))
    await updateImage(1, { category_id: null, home_collection_id: null })
    const [, init] = mockFetch.mock.calls[0]
    const body = JSON.parse(init.body as string)
    expect(body).toHaveProperty('category_id', null)
    expect(body).toHaveProperty('home_collection_id', null)
  })

  it('bulkUpdateImages passes home_collection_id and keep_link through (epic #2091)', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([IMAGE_FIXTURE]))
    await bulkUpdateImages({ image_ids: [1, 2], home_collection_id: 7, keep_link: true })
    const [, init] = mockFetch.mock.calls[0]
    expect(JSON.parse(init.body as string)).toMatchObject({
      image_ids: [1, 2],
      home_collection_id: 7,
      keep_link: true,
    })
  })

  it('bulkDeleteImages sends DELETE to /api/images/bulk', async () => {
    mockFetch.mockReturnValueOnce(noContentResponse())
    await bulkDeleteImages({ image_ids: [1, 2] })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/images/bulk')
    expect(init.method).toBe('DELETE')
    expect(init.headers['X-Client-Synthetic']).toBe('false')
  })

  it('bulkDeleteImages propagates the client synthetic header when enabled', async () => {
    setClientSyntheticMode(true)
    mockFetch.mockReturnValueOnce(noContentResponse())
    await bulkDeleteImages({ image_ids: [1, 2] })
    const [, init] = mockFetch.mock.calls[0]
    expect(init.headers['X-Client-Synthetic']).toBe('true')
    setClientSyntheticMode(false)
  })
})

// ── Recycle bin (#2089) ──────────────────────────────────────────────────

describe('Recycle bin API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('fetchRecycleBinImages pages via limit/offset query params', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ items: [], total: 0 }))
    await fetchRecycleBinImages(25, 50)
    const [url] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/recycle-bin/images?limit=25&offset=50')
  })

  it('restoreRecycleBinImages omits category_id unless given', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ restored: [1], dropped_memberships: [] }))
    await restoreRecycleBinImages([1])
    const [, init] = mockFetch.mock.calls[0]
    expect(mockFetch.mock.calls[0][0]).toBe('/api/admin/recycle-bin/images/restore')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ image_ids: [1] })
  })

  it('restoreRecycleBinImages sends an explicit null destination for the Browse root', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ restored: [1], dropped_memberships: [] }))
    await restoreRecycleBinImages([1], null)
    const [, init] = mockFetch.mock.calls[0]
    expect(JSON.parse(init.body as string)).toEqual({ image_ids: [1], category_id: null })
  })

  it('restoreRecycleBinImages sends a chosen destination category', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ restored: [1], dropped_memberships: [] }))
    await restoreRecycleBinImages([1], 7)
    const [, init] = mockFetch.mock.calls[0]
    expect(JSON.parse(init.body as string)).toEqual({ image_ids: [1], category_id: 7 })
  })

  it('restoreRecycleBinImages sends a collection destination (#2101)', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ restored: [1], dropped_memberships: [] }))
    await restoreRecycleBinImages([1], undefined, undefined, 30)
    const [, init] = mockFetch.mock.calls[0]
    expect(JSON.parse(init.body as string)).toEqual({ image_ids: [1], collection_id: 30 })
  })

  it('restoreRecycleBinImages sends a fallback destination for orphaned images', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ restored: [1], dropped_memberships: [] }))
    mockFetch.mockReturnValueOnce(jsonResponse({ restored: [1], dropped_memberships: [] }))
    await restoreRecycleBinImages([1, 2], undefined, 7)
    const [, init] = mockFetch.mock.calls[0]
    expect(JSON.parse(init.body as string)).toEqual({ image_ids: [1, 2], fallback_category_id: 7 })
    await restoreRecycleBinImages([1, 2], undefined, null)
    const [, init2] = mockFetch.mock.calls[1]
    expect(JSON.parse(init2.body as string)).toEqual({
      image_ids: [1, 2],
      fallback_category_id: null,
    })
  })

  it('purgeRecycleBinImages sends DELETE with the id selection', async () => {
    mockFetch.mockReturnValueOnce(noContentResponse())
    await purgeRecycleBinImages([1, 2])
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/recycle-bin/images')
    expect(init.method).toBe('DELETE')
    expect(JSON.parse(init.body as string)).toEqual({ image_ids: [1, 2] })
  })

  it('fetchCategoryDeleteImpact GETs the preflight endpoint', async () => {
    mockFetch.mockReturnValueOnce(
      jsonResponse({ subcategory_count: 1, image_count: 7, collection_count: 2 }),
    )
    const impact = await fetchCategoryDeleteImpact(3)
    const [url] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/categories/3/delete-impact')
    expect(impact.image_count).toBe(7)
  })

  it('convertCategoryToCollection POSTs the conversion endpoint with no body (#2099)', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ id: 30 }))
    await convertCategoryToCollection(3)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/categories/3/convert-to-collection')
    expect(init.method).toBe('POST')
    expect(init.body).toBeUndefined()
  })

  it('fetchCollectionDeleteImpact GETs the collection preflight endpoint (#2099)', async () => {
    mockFetch.mockReturnValueOnce(
      jsonResponse({ homed_count: 3, linked_count: 2, linked_elsewhere: [] }),
    )
    const impact = await fetchCollectionDeleteImpact(30)
    const [url] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections/30/delete-impact')
    expect(impact.homed_count).toBe(3)
  })

  it('fetchConvertToCategoryImpact GETs the conversion preflight endpoint (#2099)', async () => {
    mockFetch.mockReturnValueOnce(
      jsonResponse({
        linked_members: [],
        saved_view_count: 2,
        label_count: 1,
        linked_elsewhere: [],
      }),
    )
    const impact = await fetchConvertToCategoryImpact(30)
    const [url] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections/30/convert-to-category-impact')
    expect(impact.saved_view_count).toBe(2)
  })

  it('convertCollectionToCategory POSTs the parent id body (#2099)', async () => {
    mockFetch.mockReturnValueOnce(
      jsonResponse({
        category: { id: 9 },
        dropped_members: [],
        discarded_saved_views: 0,
        discarded_labels: 0,
      }),
    )
    await convertCollectionToCategory(30, { parent_category_id: 5 })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections/30/convert-to-category')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ parent_category_id: 5 })
  })
})

// ── Tile order ───────────────────────────────────────────────────────────

describe('Tile order API', () => {
  const TILE_ORDER_FIXTURE: TileOrderResponse = {
    scope: { parent_category_id: 5 },
    revision: 3,
    items: [
      { type: 'category', id: 1, sort_order: 0 },
      { type: 'image', id: 2, sort_order: 1 },
    ],
  }

  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('getTileOrder with a numeric scope appends parent_category_id query param and bypasses cache', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(TILE_ORDER_FIXTURE))
    const result = await getTileOrder(5)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/tile-order?parent_category_id=5')
    expect(init.cache).toBe('no-store')
    expect(result).toEqual(TILE_ORDER_FIXTURE)
  })

  it('getTileOrder with the root scope sends no query string and bypasses cache', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(TILE_ORDER_FIXTURE))
    await getTileOrder(null)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/tile-order')
    expect(init.cache).toBe('no-store')
  })

  it('putTileOrder sends PUT with scope, expected_revision, operation_id, and items', async () => {
    // The operation ID travels only in the body; the unused
    // X-Reorder-Operation-Id header was removed in #998.
    mockFetch.mockReturnValueOnce(jsonResponse(TILE_ORDER_FIXTURE))
    await putTileOrder(
      5,
      3,
      [
        { type: 'category', id: 1 },
        { type: 'image', id: 2 },
      ],
      'op-123',
    )
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/tile-order')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body)).toEqual({
      scope: { parent_category_id: 5 },
      expected_revision: 3,
      operation_id: 'op-123',
      items: [
        { type: 'category', id: 1 },
        { type: 'image', id: 2 },
      ],
    })
    expect(init.headers?.['X-Reorder-Operation-Id']).toBeUndefined()
  })

  it('putTileOrder without an operationId sends null operation_id', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(TILE_ORDER_FIXTURE))
    await putTileOrder(null, 0, [{ type: 'image', id: 9 }])
    const [, init] = mockFetch.mock.calls[0]
    expect(JSON.parse(init.body)).toEqual({
      scope: { parent_category_id: null },
      expected_revision: 0,
      operation_id: null,
      items: [{ type: 'image', id: 9 }],
    })
    expect(init.headers?.['X-Reorder-Operation-Id']).toBeUndefined()
  })

  it('tileOrderConflictCurrent returns the current payload for a 409 ApiError', () => {
    const err = new ApiError(409, 'stale revision', { current: TILE_ORDER_FIXTURE })
    expect(tileOrderConflictCurrent(err)).toEqual(TILE_ORDER_FIXTURE)
  })

  it('tileOrderConflictCurrent returns null for non-409 and non-ApiError values', () => {
    expect(
      tileOrderConflictCurrent(new ApiError(400, 'bad request', { current: TILE_ORDER_FIXTURE })),
    ).toBeNull()
    expect(tileOrderConflictCurrent(new ApiError(409, 'stale revision', {}))).toBeNull()
    expect(tileOrderConflictCurrent(new Error('boom'))).toBeNull()
    expect(tileOrderConflictCurrent(undefined)).toBeNull()
  })
})

// ── Collections (#1414) ──────────────────────────────────────────────────

describe('Collections API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('fetchCollections with no filters hits /api/collections without a query string', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([makeApiCollectionSummary()]))
    const result = await fetchCollections()
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections')
    expect(init.method ?? 'GET').toBe('GET')
    expect(init.headers.Authorization).toBe('Bearer jwt')
    expect(result).toHaveLength(1)
  })

  it('fetchCollections bypasses the HTTP cache so callers never see a 304 (#1892)', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([makeApiCollectionSummary()]))
    await fetchCollections({ mine: true, limit: 8 })
    const [, init] = mockFetch.mock.calls[0]
    // Without no-store the browser revalidates the endpoint's ETag +
    // `private, no-cache` and returns a bare 304 — resolved as `undefined`
    // and crashed every caller's `.map` (hid the My collections trigger).
    expect(init.cache).toBe('no-store')
  })

  it('fetchCollections keeps the unfiled-queue filter as a query param', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([]))
    await fetchCollections({
      type: 'sequence',
      mine: true,
      owner_user_id: 7,
      owner_program_id: 3,
      limit: 5,
      orphaned: true,
      uncategorized: true,
    })
    const [url] = mockFetch.mock.calls[0]
    const qs = new URL(url, 'http://x').searchParams
    expect(qs.get('type')).toBe('sequence')
    expect(qs.get('mine')).toBe('true')
    expect(qs.get('owner_user_id')).toBe('7')
    expect(qs.get('owner_program_id')).toBe('3')
    expect(qs.get('limit')).toBe('5')
    expect(qs.get('orphaned')).toBe('true')
    expect(qs.get('uncategorized')).toBe('true')
  })

  it('fetchCollections omits falsy boolean filters (never sends mine=false / orphaned=false)', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([]))
    await fetchCollections({ mine: false, orphaned: false })
    const [url] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections')
  })

  it('fetchCollections serializes the search/sort/page params with repeated list values (#1631)', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([]))
    await fetchCollections({
      q: 'skull',
      visibility: ['public', 'private'],
      category_ids: [10, 12],
      sort: 'name',
      direction: 'asc',
      page: 2,
      page_size: 25,
    })
    const [url] = mockFetch.mock.calls[0]
    const qs = new URL(url, 'http://x').searchParams
    expect(qs.get('q')).toBe('skull')
    expect(qs.getAll('visibility')).toEqual(['public', 'private'])
    expect(qs.getAll('category_id')).toEqual(['10', '12'])
    expect(qs.get('sort')).toBe('name')
    expect(qs.get('direction')).toBe('asc')
    expect(qs.get('page')).toBe('2')
    expect(qs.get('page_size')).toBe('25')
  })

  it('fetchCollectionsPaged returns the X-Total-Count header total (#1631)', async () => {
    const rows = [makeApiCollectionSummary({ id: 1 })]
    mockFetch.mockReturnValueOnce(
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: { get: (k: string) => (k === 'X-Total-Count' ? '42' : null) },
        json: () => Promise.resolve(rows),
        text: () => Promise.resolve(JSON.stringify(rows)),
      }),
    )
    const result = await fetchCollectionsPaged({ page: 1, page_size: 5 })
    expect(result.items).toEqual(rows)
    expect(result.total).toBe(42)
    expect(result.notModified).toBe(false)
    expect(result.etag).toBeNull()
    const qs = new URL(mockFetch.mock.calls[0][0] as string, 'http://x').searchParams
    expect(qs.get('page')).toBe('1')
    expect(qs.get('page_size')).toBe('5')
  })

  it('fetchCollectionsPaged defaults to no-store and returns the ETag (#1619)', async () => {
    const rows = [makeApiCollectionSummary({ id: 1 })]
    mockFetch.mockReturnValueOnce(
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: {
          get: (k: string) =>
            k === 'X-Total-Count'
              ? '1'
              : k.toLowerCase() === 'etag'
                ? 'W/"collections-7-abc"'
                : null,
        },
        json: () => Promise.resolve(rows),
        text: () => Promise.resolve(JSON.stringify(rows)),
      }),
    )
    const result = await fetchCollectionsPaged()
    expect(result.etag).toBe('W/"collections-7-abc"')
    expect(result.notModified).toBe(false)
    const init = mockFetch.mock.calls[0][1] as RequestInit
    expect(init.cache).toBe('no-store')
    expect((init.headers as Record<string, string>)['if-none-match']).toBeUndefined()
  })

  it('fetchCollectionsPaged sends If-None-Match and maps a 304 (#1619)', async () => {
    mockFetch.mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 304,
        statusText: 'Not Modified',
        headers: {
          get: (k: string) => (k.toLowerCase() === 'etag' ? 'W/"collections-8-def"' : null),
        },
        json: () => Promise.reject(new Error('no body')),
        text: () => Promise.resolve(''),
      }),
    )
    const result = await fetchCollectionsPaged({}, undefined, {
      ifNoneMatch: 'W/"collections-8-def"',
    })
    expect(result).toEqual({
      items: [],
      total: 0,
      etag: 'W/"collections-8-def"',
      notModified: true,
    })
    const init = mockFetch.mock.calls[0][1] as RequestInit
    expect((init.headers as Record<string, string>)['if-none-match']).toBe('W/"collections-8-def"')
  })

  it('fetchCollectionsPaged falls back to the row count when the header is absent or NaN (#1631)', async () => {
    const rows = [makeApiCollectionSummary({ id: 1 }), makeApiCollectionSummary({ id: 2 })]
    mockFetch.mockReturnValueOnce(jsonResponse(rows))
    expect((await fetchCollectionsPaged()).total).toBe(2)

    mockFetch.mockReturnValueOnce(
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: { get: (k: string) => (k === 'X-Total-Count' ? 'bogus' : null) },
        json: () => Promise.resolve(rows),
        text: () => Promise.resolve(JSON.stringify(rows)),
      }),
    )
    expect((await fetchCollectionsPaged()).total).toBe(2)
  })

  it('fetchCollectionOwners hits /api/collections/owners with an optional type (#1631)', async () => {
    const owners = [
      { user_id: 7, name: 'Zed' },
      { program_id: 3, name: 'Anatomy' },
    ]
    mockFetch.mockReturnValueOnce(jsonResponse(owners))
    const result = await fetchCollectionOwners()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/collections/owners')
    expect(result).toEqual(owners)

    mockFetch.mockReturnValueOnce(jsonResponse([]))
    await fetchCollectionOwners('sequence')
    const qs = new URL(mockFetch.mock.calls[1][0] as string, 'http://x').searchParams
    expect(qs.get('type')).toBe('sequence')
  })

  it('scopes inventory list, owner facet and graph without affecting detail links', async () => {
    for (let i = 0; i < 4; i++) mockFetch.mockReturnValueOnce(jsonResponse([]))
    await fetchCollectionsPaged({ domain: 'personal', page: 2, page_size: 25 })
    await fetchCollectionOwners('sequence', undefined, false, 'course')
    await fetchCollectionsGraph(3, undefined, true, 'all')
    await fetchCollection(7)
    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/collections?domain=personal&page=2&page_size=25',
      '/api/collections/owners?domain=course&type=sequence',
      '/api/collections/graph?order=3&domain=all&admin_access=true',
      '/api/collections/7',
    ])
  })

  it('fetchCollection hits /api/collections/{id}', async () => {
    const fixture = makeApiCollection({ id: 42 })
    mockFetch.mockReturnValueOnce(jsonResponse(fixture))
    const result = await fetchCollection(42)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/collections/42')
    expect(result).toEqual(fixture)
  })

  it('fetchImageCollections hits /api/images/{id}/collections and returns the array (#1586)', async () => {
    const rows = [
      makeApiCollectionSummary({ id: 1, name: 'Alpha' }),
      makeApiCollectionSummary({ id: 2, name: 'Beta' }),
    ]
    mockFetch.mockReturnValueOnce(jsonResponse(rows))
    const result = await fetchImageCollections(7)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/images/7/collections')
    expect(init.method ?? 'GET').toBe('GET')
    expect(init.headers.Authorization).toBe('Bearer jwt')
    expect(result.map((c) => c.name)).toEqual(['Alpha', 'Beta'])
  })

  it('createCollection POSTs the body verbatim (empty image_ids allowed)', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(makeApiCollection(), 201))
    await createCollection({
      name: 'New',
      description: null,
      type: 'sequence',
      visibility: 'restricted',
      image_ids: [],
      program_ids: [1],
      group_ids: [2],
    })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      name: 'New',
      description: null,
      type: 'sequence',
      visibility: 'restricted',
      image_ids: [],
      program_ids: [1],
      group_ids: [2],
    })
  })

  it('updateCollection PATCHes with version in the body (not If-Match)', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(makeApiCollection({ version: 3 })))
    await updateCollection(5, { name: 'Renamed', version: 2 })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections/5')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual({ name: 'Renamed', version: 2 })
    expect(init.headers['If-Match']).toBeUndefined()
  })

  it('deleteCollection sends DELETE and resolves on 204', async () => {
    mockFetch.mockReturnValueOnce(noContentResponse())
    await expect(deleteCollection(5)).resolves.toBeUndefined()
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections/5')
    expect(init.method).toBe('DELETE')
  })

  it('replaceCollectionImages PUTs the whole ordered list with version', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(makeApiCollection()))
    await replaceCollectionImages(5, { image_ids: [3, 1, 2], version: 4 })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections/5/images')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body)).toEqual({ image_ids: [3, 1, 2], version: 4 })
  })

  it('saveCollectionViewport PUTs viewport_state with version', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(makeApiCollection()))
    await saveCollectionViewport(5, { viewport_state: { zoom: 2 }, version: 4 })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections/5/viewport')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body)).toEqual({ viewport_state: { zoom: 2 }, version: 4 })
  })

  it('moveCollection POSTs category_id with version (null = root)', async () => {
    mockFetch.mockReturnValue(jsonResponse(makeApiCollection()))
    await moveCollection(5, { category_id: 12, version: 4 })
    let [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections/5/move')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ category_id: 12, version: 4 })

    await moveCollection(5, { category_id: null, version: 5 })
    ;[url, init] = mockFetch.mock.calls[1]
    expect(url).toBe('/api/collections/5/move')
    expect(JSON.parse(init.body)).toEqual({ category_id: null, version: 5 })
  })

  it('transferCollection POSTs the program owner with version (#1531)', async () => {
    mockFetch.mockReturnValue(jsonResponse(makeApiCollection()))
    await transferCollection(5, { program_id: 3, version: 4 })
    let [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections/5/transfer')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ program_id: 3, version: 4 })

    // `null` clears the program owner back to user ownership.
    await transferCollection(5, { program_id: null, version: 5 })
    ;[url, init] = mockFetch.mock.calls[1]
    expect(url).toBe('/api/collections/5/transfer')
    expect(JSON.parse(init.body)).toEqual({ program_id: null, version: 5 })
  })

  it('replaceCollectionOwners PUTs the user-owner set with version (#1531)', async () => {
    mockFetch.mockReturnValue(jsonResponse(makeApiCollection()))
    await replaceCollectionOwners(5, { user_ids: [7, 9], version: 4 })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/collections/5/owners')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body)).toEqual({ user_ids: [7, 9], version: 4 })
  })

  it('a stale-version 409 exposes the current CollectionOut via collectionConflictCurrent', async () => {
    const current = makeApiCollection({ version: 9, name: 'Renamed elsewhere' })
    mockFetch.mockReturnValueOnce(errorResponse(409, JSON.stringify({ detail: current })))
    let caught: unknown
    try {
      await updateCollection(1, { name: 'Mine', version: 1 })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(ApiError)
    expect((caught as ApiError).status).toBe(409)
    expect(collectionConflictCurrent(caught)).toEqual(current)
  })

  it('collectionConflictCurrent returns null for non-409, non-collection, and non-ApiError values', () => {
    expect(collectionConflictCurrent(new ApiError(400, 'bad', makeApiCollection()))).toBeNull()
    expect(collectionConflictCurrent(new ApiError(409, 'stale', { id: 1, version: 2 }))).toBeNull()
    expect(collectionConflictCurrent(new ApiError(409, 'stale', 'Conflict'))).toBeNull()
    expect(collectionConflictCurrent(new Error('boom'))).toBeNull()
    expect(collectionConflictCurrent(undefined)).toBeNull()
  })
})

// ── OIDC ─────────────────────────────────────────────────────────────────

describe('OIDC API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('fetchOidcEnabled sends GET to /api/auth/oidc/enabled', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ enabled: true }))
    const result = await fetchOidcEnabled()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/auth/oidc/enabled')
    expect(result).toEqual({ enabled: true })
  })

  it('getOidcLoginUrl returns the login endpoint URL', () => {
    expect(getOidcLoginUrl()).toBe('/api/auth/oidc/login')
  })
})

// ── Users ────────────────────────────────────────────────────────────────

describe('User API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('fetchUsers sends GET to /api/users/', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([USER_FIXTURE]))
    const result = await fetchUsers()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/users/')
    expect(result).toEqual([USER_FIXTURE])
  })

  it('fetchUsers appends a role query parameter when provided', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([USER_FIXTURE]))
    await fetchUsers('instructor')
    expect(mockFetch.mock.calls[0][0]).toBe('/api/users/?role=instructor')
  })

  it('loginUser sends POST with credentials', async () => {
    const loginResp = { access_token: 'tok', token_type: 'bearer', user: USER_FIXTURE }
    mockFetch.mockReturnValueOnce(jsonResponse(loginResp))
    const result = await loginUser('admin@example.ca', 'password')
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/auth/login')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ email: 'admin@example.ca', password: 'password' })
    expect(result).toEqual(loginResp)
  })

  it('createUser sends POST to /api/users/', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(USER_FIXTURE))
    await createUser({ name: 'Test', email: 'test@example.ca', role: 'student', password: 'pw' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/users/')
    expect(init.method).toBe('POST')
  })

  it('mints a setup token using the backend response contract', async () => {
    const data = { setup_token: 'test-token', expires_at: '2030-01-02T12:00:00Z' }
    mockFetch.mockReturnValueOnce(jsonResponse(data))
    expect(await mintPasswordSetupLink(9)).toEqual(data)
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/users/9/password-setup-link'),
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('omits password on invite creation and sends explicit null when clearing', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ id: 9 }))
    await createUser({ name: 'Guest', email: 'guest@example.invalid', role: 'student' })
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).not.toHaveProperty('password')
    mockFetch.mockReturnValueOnce(jsonResponse({ id: 9 }))
    await updateUser(9, { password: null })
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({ password: null })
  })

  it('updateUser sends PATCH to /api/users/:id', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(USER_FIXTURE))
    await updateUser(1, { name: 'Updated' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/users/1')
    expect(init.method).toBe('PATCH')
  })

  it('deleteUser sends DELETE to /api/users/:id', async () => {
    mockFetch.mockReturnValueOnce(noContentResponse())
    await apiDeleteUser(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/users/1')
    expect(init.method).toBe('DELETE')
  })

  it('bulkUpdateUserProgram sends PATCH to /api/users/bulk/program', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([USER_FIXTURE]))
    await bulkUpdateUserProgram({ user_ids: [1, 2], program_ids: [3] })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/users/bulk/program')
    expect(init.method).toBe('PATCH')
  })
})

// ── Programs ─────────────────────────────────────────────────────────────

describe('Program API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('fetchPrograms sends GET', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([PROGRAM_FIXTURE]))
    const result = await fetchPrograms()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/programs/')
    expect(result).toEqual([PROGRAM_FIXTURE])
  })

  it('createProgram sends POST', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(PROGRAM_FIXTURE))
    await createProgram({ name: 'Medical Lab' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/programs/')
    expect(init.method).toBe('POST')
  })

  it('updateProgram sends PATCH', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(PROGRAM_FIXTURE))
    await updateProgram(1, { name: 'Updated' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/programs/1')
    expect(init.method).toBe('PATCH')
  })

  it('deleteProgram sends DELETE', async () => {
    mockFetch.mockReturnValueOnce(noContentResponse())
    await deleteProgram(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/programs/1')
    expect(init.method).toBe('DELETE')
  })
})

// ── Groups ───────────────────────────────────────────────────────────────

describe('Group API', () => {
  const GROUP_FIXTURE = {
    id: 1,
    name: 'Cohort A',
    description: null,
    created_by_user_id: 10,
    member_ids: [101],
    instructor_ids: [10],
    created_at: '',
    updated_at: '',
  }
  const MEMBER_FIXTURE = { id: 101, name: 'Alice', email: 'alice@bcit.ca', role: 'student' }

  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('fetchGroups sends GET to /api/groups/', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([GROUP_FIXTURE]))
    const result = await fetchGroups()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/groups/')
    expect(result).toEqual([GROUP_FIXTURE])
  })

  it('createGroup sends POST with body', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(GROUP_FIXTURE))
    await createGroup({ name: 'Cohort A', description: 'desc' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/groups/')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ name: 'Cohort A', description: 'desc' })
  })

  it('updateGroup sends PATCH to /api/groups/:id', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(GROUP_FIXTURE))
    await updateGroup(1, { name: 'Renamed' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/groups/1')
    expect(init.method).toBe('PATCH')
  })

  it('deleteGroup sends DELETE to /api/groups/:id', async () => {
    mockFetch.mockReturnValueOnce(noContentResponse())
    await deleteGroup(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/groups/1')
    expect(init.method).toBe('DELETE')
  })

  it('fetchGroupMembers sends GET to /api/groups/:id/members', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([MEMBER_FIXTURE]))
    const result = await fetchGroupMembers(1)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/groups/1/members')
    expect(result).toEqual([MEMBER_FIXTURE])
  })

  it('addGroupMember sends POST to /api/groups/:id/members/:userId', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(GROUP_FIXTURE))
    await addGroupMember(1, 101)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/groups/1/members/101')
    expect(init.method).toBe('POST')
  })

  it('removeGroupMember sends DELETE to /api/groups/:id/members/:userId', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(GROUP_FIXTURE))
    await removeGroupMember(1, 101)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/groups/1/members/101')
    expect(init.method).toBe('DELETE')
  })

  it('fetchGroupInstructors sends GET to /api/groups/:id/instructors', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([MEMBER_FIXTURE]))
    await fetchGroupInstructors(1)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/groups/1/instructors')
  })

  it('addGroupInstructor sends POST to /api/groups/:id/instructors/:userId', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(GROUP_FIXTURE))
    await addGroupInstructor(1, 10)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/groups/1/instructors/10')
    expect(init.method).toBe('POST')
  })

  it('removeGroupInstructor sends DELETE to /api/groups/:id/instructors/:userId', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(GROUP_FIXTURE))
    await removeGroupInstructor(1, 10)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/groups/1/instructors/10')
    expect(init.method).toBe('DELETE')
  })
})

// ── Source Images ─────────────────────────────────────────────────────────

describe('Source Image API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('fetchSourceImage sends GET', async () => {
    const fixture: ApiSourceImage = {
      id: 1,
      original_filename: 'test.tiff',
      status: 'completed',
      progress: 100,
      error_message: null,
      status_message: null,
      name: 'test',
      category_id: 1,
      copyright: null,
      description: null,
      active: true,
      image_id: 10,
      file_size: 5000,
      source_checksum: 'a'.repeat(64),
      tile_settings_hash: 'b'.repeat(64),
      tiles_generated_at: '2026-01-01T00:00:00Z',
      tile_cache_status: 'current',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    }
    mockFetch.mockReturnValueOnce(jsonResponse(fixture))
    const result = await fetchSourceImage(1)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/source-images/1')
    expect(result).toEqual(fixture)
  })

  it('listSourceImages sends GET without a query when unfiltered', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([]))
    await listSourceImages()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/source-images/')
  })

  it('listSourceImages serializes status and limit', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([]))
    await listSourceImages({ status: 'failed', limit: 20 })
    expect(mockFetch.mock.calls[0][0]).toBe('/api/source-images/?status=failed&limit=20')
  })
})

// ── Bulk Import ──────────────────────────────────────────────────────────

describe('Bulk Import API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('fetchBulkImportJob sends GET', async () => {
    const fixture = {
      id: 5,
      status: 'completed',
      category_id: 2,
      total_count: 3,
      completed_count: 3,
      failed_count: 0,
      errors: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    }
    mockFetch.mockReturnValueOnce(jsonResponse(fixture))
    const result = await fetchBulkImportJob(5)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/admin/bulk-import/5')
    expect(result).toEqual(fixture)
  })
})

// ── Issues ───────────────────────────────────────────────────────────────

describe('Issue API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('reportIssue sends POST', async () => {
    mockFetch.mockReturnValueOnce(
      jsonResponse({
        destination: 'email',
        tracking_url: null,
        issue_url: null,
      }),
    )
    const result = await reportIssue({
      description: 'Bug',
      page_url: 'http://localhost',
      feedback_type: 'problem_or_issue',
    })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/issues/report')
    expect(init.method).toBe('POST')
    expect(init.body).toBe(
      JSON.stringify({
        description: 'Bug',
        page_url: 'http://localhost',
        feedback_type: 'problem_or_issue',
      }),
    )
    expect(result.destination).toBe('email')
    expect(result.tracking_url).toBeNull()
    expect(result.issue_url).toBeNull()
  })
})

// ── Versions ─────────────────────────────────────────────────────────────

describe('Version API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('fetchVersions sends GET to /api/admin/version', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ backend: '1.0.0', backup: '1.0.0' }))
    const result = await fetchVersions()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/admin/version')
    expect(result).toEqual({ backend: '1.0.0', backup: '1.0.0' })
  })

  it('fetchFeatures sends GET to /api/features', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ collections: true }))
    const result = await fetchFeatures()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/features')
    expect(result).toEqual({ collections: true })
  })

  it('fetchFrontendVersion sends GET to /version (not /api/version)', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ frontend: '1.0.0' }))
    const result = await fetchFrontendVersion()
    // Should use absolute /version, not BASE-prefixed
    expect(mockFetch.mock.calls[0][0]).toBe('/version')
    expect(result).toEqual({ frontend: '1.0.0' })
  })

  it('fetchFrontendVersion throws on non-OK response', async () => {
    mockFetch.mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        headers: { get: () => null },
      }),
    )
    await expect(fetchFrontendVersion()).rejects.toThrow('Frontend /version 404')
  })
})

// ── Download ─────────────────────────────────────────────────────────────

describe('downloadAdminTaskResult', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('mints the download cookie then navigates to the cookie-authed URL', async () => {
    // POST returns 204 — the credential is an HttpOnly cookie, not a body.
    mockFetch.mockReturnValueOnce(noContentResponse())

    const originalLocation = window.location
    let assignedHref = ''
    Object.defineProperty(window, 'location', {
      value: {
        ...originalLocation,
        get href() {
          return assignedHref
        },
        set href(val: string) {
          assignedHref = val
        },
      },
      writable: true,
      configurable: true,
    })

    try {
      await downloadAdminTaskResult(42)

      const [url, init] = mockFetch.mock.calls[0]
      expect(url).toBe('/api/admin/tasks/42/download-token')
      expect(init.method).toBe('POST')
      expect(init.credentials).toBe('include')
      // No token in the URL — the credential never enters logs/history
      expect(assignedHref).toBe('/api/admin/tasks/42/download')
    } finally {
      Object.defineProperty(window, 'location', {
        value: originalLocation,
        writable: true,
        configurable: true,
      })
    }
  })
})

// ── Admin Tasks ──────────────────────────────────────────────────────────

describe('Admin Tasks API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  const TASK_FIXTURE = {
    id: 1,
    task_type: 'db_export',
    status: 'completed',
    progress: 100,
    log: '',
    result_filename: 'export.json',
    error_message: null,
    created_by: 1,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:01:00Z',
  }

  it('startDbExport sends POST to /admin/tasks/db-export', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(TASK_FIXTURE))
    const result = await startDbExport()
    expect(result).toEqual(TASK_FIXTURE)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/tasks/db-export')
    expect(init.method).toBe('POST')
  })

  it('startFilesExport sends POST to /admin/tasks/files-export', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(TASK_FIXTURE))
    const result = await startFilesExport()
    expect(result).toEqual(TASK_FIXTURE)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/tasks/files-export')
    expect(init.method).toBe('POST')
  })

  it('initFilesImport sends POST with filename query param', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(TASK_FIXTURE))
    const result = await initFilesImport('archive.tar.gz')
    expect(result).toEqual(TASK_FIXTURE)
    const [url] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/tasks/files-import?filename=archive.tar.gz')
  })

  it('fetchAdminTasks sends GET to /admin/tasks', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([TASK_FIXTURE]))
    const result = await fetchAdminTasks()
    expect(result).toEqual([TASK_FIXTURE])
    expect(mockFetch.mock.calls[0][0]).toBe('/api/admin/tasks')
  })

  it('fetchAdminTask sends GET to /admin/tasks/:id', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(TASK_FIXTURE))
    const result = await fetchAdminTask(42)
    expect(result).toEqual(TASK_FIXTURE)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/admin/tasks/42')
  })

  it('cancelAdminTask sends POST to /admin/tasks/:id/cancel', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ ...TASK_FIXTURE, status: 'cancelled' }))
    const result = await cancelAdminTask(42)
    expect(result.status).toBe('cancelled')
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/tasks/42/cancel')
    expect(init.method).toBe('POST')
  })
})

// ── XHR upload abort tests (#266, #295) ──────────────────────────────────

describe('XHR upload abort support', () => {
  let xhrInstances: Array<{
    open: ReturnType<typeof vi.fn>
    send: ReturnType<typeof vi.fn>
    abort: ReturnType<typeof vi.fn>
    setRequestHeader: ReturnType<typeof vi.fn>
    upload: { addEventListener: ReturnType<typeof vi.fn> }
    addEventListener: ReturnType<typeof vi.fn>
    status: number
    responseText: string
    listeners: Record<string, (() => void)[]>
  }>

  beforeEach(() => {
    xhrInstances = []
    // Must use `function` keyword (not arrow) so `new XMLHttpRequest()` works.
    function MockXHR(this: (typeof xhrInstances)[0]) {
      const listeners: Record<string, (() => void)[]> = {}
      this.open = vi.fn()
      this.send = vi.fn()
      this.abort = vi.fn().mockImplementation(() => {
        for (const cb of listeners['abort'] ?? []) cb()
      })
      this.setRequestHeader = vi.fn()
      this.upload = { addEventListener: vi.fn() }
      this.addEventListener = vi.fn().mockImplementation((event: string, cb: () => void) => {
        if (!listeners[event]) listeners[event] = []
        listeners[event].push(cb)
      })
      this.status = 200
      this.responseText = '{}'
      this.listeners = listeners
      xhrInstances.push(this)
    }
    vi.stubGlobal('XMLHttpRequest', MockXHR)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    // Re-stub the globals needed by other test blocks
    vi.stubGlobal('fetch', mockFetch)
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage[key] ?? null,
      setItem: (key: string, val: string) => {
        storage[key] = val
      },
      removeItem: (key: string) => {
        delete storage[key]
      },
      clear: () => {
        for (const key of Object.keys(storage)) delete storage[key]
      },
      get length() {
        return Object.keys(storage).length
      },
      key: (i: number) => Object.keys(storage)[i] ?? null,
    })
    vi.stubGlobal('crypto', { randomUUID: () => 'test-session-id' })
  })

  it('uploadSourceImage rejects with AbortError when signal is aborted', async () => {
    const ac = new AbortController()
    const file = new File(['test'], 'test.png', { type: 'image/png' })
    const promise = uploadSourceImage(
      file,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ac.signal,
    )
    ac.abort()
    await expect(promise).rejects.toThrow('Upload aborted')
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('bulkImportImages rejects with AbortError when signal is aborted', async () => {
    const ac = new AbortController()
    const file = new File(['test'], 'test.zip')
    const promise = bulkImportImages(
      [file],
      1,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ac.signal,
    )
    ac.abort()
    await expect(promise).rejects.toThrow('Upload aborted')
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('uploadSourceImage and bulkImportImages send the description form field', () => {
    const file = new File(['test'], 'test.png', { type: 'image/png' })
    void uploadSourceImage(file, undefined, undefined, undefined, 'Upload text', 'Upload staff')
    void bulkImportImages([file], null, undefined, 'Bulk text', 'Bulk staff')
    const [upload, bulk] = xhrInstances.map((xhr) => xhr.send.mock.calls[0][0] as FormData)
    expect(upload.get('description')).toBe('Upload text')
    expect(bulk.get('description')).toBe('Bulk text')
    expect(upload.get('instructor_note')).toBe('Upload staff')
    expect(bulk.get('instructor_note')).toBe('Bulk staff')
    expect(upload.has('note') || bulk.has('note')).toBe(false)
  })

  it('uploadSourceImage and bulkImportImages send home_collection_id only when set (#2098)', () => {
    const file = new File(['test'], 'test.png', { type: 'image/png' })
    void uploadSourceImage(
      file,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      12,
    )
    void bulkImportImages(
      [file],
      null,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      34,
    )
    const [upload, bulk] = xhrInstances.map((xhr) => xhr.send.mock.calls[0][0] as FormData)
    expect(upload.get('home_collection_id')).toBe('12')
    expect(bulk.get('home_collection_id')).toBe('34')
    expect(upload.has('category_id')).toBe(false)
    expect(bulk.has('category_id')).toBe(false)
  })

  it('uploadSourceImage omits home_collection_id for a category destination', () => {
    const file = new File(['test'], 'test.png', { type: 'image/png' })
    void uploadSourceImage(file, undefined, 5)
    const form = xhrInstances[0].send.mock.calls[0][0] as FormData
    expect(form.get('category_id')).toBe('5')
    expect(form.has('home_collection_id')).toBe(false)
  })

  it('replaceImage sends metadata.description as the description form field', () => {
    const file = new File(['test'], 'test.png', { type: 'image/png' })
    void replaceImage(1, file, undefined, undefined, { description: '', instructor_note: '' })
    const form = xhrInstances[0].send.mock.calls[0][0] as FormData
    // An explicit empty value is sent so the backend clears the stored text.
    expect(form.get('description')).toBe('')
    expect(form.get('instructor_note')).toBe('')
    expect(form.has('note')).toBe(false)
  })

  it('replaceImage rejects with AbortError when signal is aborted', async () => {
    const ac = new AbortController()
    const file = new File(['test'], 'test.png', { type: 'image/png' })
    const promise = replaceImage(1, file, undefined, ac.signal)
    ac.abort()
    await expect(promise).rejects.toThrow('Upload aborted')
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('uploadSourceImage calls xhr.abort() when signal fires', async () => {
    const ac = new AbortController()
    const file = new File(['test'], 'test.png', { type: 'image/png' })
    const promise = uploadSourceImage(
      file,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ac.signal,
    )
    expect(xhrInstances).toHaveLength(1)
    ac.abort()
    expect(xhrInstances[0].abort).toHaveBeenCalled()
    await expect(promise).rejects.toThrow()
  })

  it('does not abort when no signal is passed', () => {
    const file = new File(['test'], 'test.png', { type: 'image/png' })
    uploadSourceImage(file)
    expect(xhrInstances).toHaveLength(1)
    expect(xhrInstances[0].abort).not.toHaveBeenCalled()
  })

  it('rejects immediately when signal is already aborted', async () => {
    const ac = new AbortController()
    ac.abort()
    const file = new File(['test'], 'test.png', { type: 'image/png' })
    const promise = uploadSourceImage(
      file,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ac.signal,
    )
    await expect(promise).rejects.toThrow('Upload aborted')
    // Rejects directly without calling xhr.abort() (abort before send
    // doesn't fire the abort event per XHR spec).
    expect(xhrInstances[0].send).not.toHaveBeenCalled()
  })
})

// ── Chunked task-file upload (#125) ──────────────────────────────────────

describe('uploadTaskFile', () => {
  const CHUNK = 10 * 1024 * 1024

  let xhrInstances: Array<{
    open: ReturnType<typeof vi.fn>
    send: ReturnType<typeof vi.fn>
    abort: ReturnType<typeof vi.fn>
    setRequestHeader: ReturnType<typeof vi.fn>
    upload: { addEventListener: ReturnType<typeof vi.fn> }
    addEventListener: ReturnType<typeof vi.fn>
    getResponseHeader: ReturnType<typeof vi.fn>
    status: number
    responseText: string
    listeners: Record<string, (() => void)[]>
  }>

  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
    xhrInstances = []
    // Must use `function` keyword (not arrow) so `new XMLHttpRequest()` works.
    function MockXHR(this: (typeof xhrInstances)[0]) {
      const listeners: Record<string, (() => void)[]> = {}
      this.open = vi.fn()
      this.send = vi.fn()
      this.abort = vi.fn().mockImplementation(() => {
        for (const cb of listeners['abort'] ?? []) cb()
      })
      this.setRequestHeader = vi.fn()
      this.upload = { addEventListener: vi.fn() }
      this.addEventListener = vi.fn().mockImplementation((event: string, cb: () => void) => {
        if (!listeners[event]) listeners[event] = []
        listeners[event].push(cb)
      })
      this.getResponseHeader = vi.fn().mockReturnValue(null)
      this.status = 200
      this.responseText = '{}'
      this.listeners = listeners
      xhrInstances.push(this)
    }
    vi.stubGlobal('XMLHttpRequest', MockXHR)
  })

  afterEach(() => {
    setToken(null)
    vi.unstubAllGlobals()
    // Re-stub the globals needed by other test blocks
    vi.stubGlobal('fetch', mockFetch)
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage[key] ?? null,
      setItem: (key: string, val: string) => {
        storage[key] = val
      },
      removeItem: (key: string) => {
        delete storage[key]
      },
      clear: () => {
        for (const key of Object.keys(storage)) delete storage[key]
      },
      get length() {
        return Object.keys(storage).length
      },
      key: (i: number) => Object.keys(storage)[i] ?? null,
    })
    vi.stubGlobal('crypto', { randomUUID: () => 'test-session-id' })
  })

  const TASK = { id: 3, task_type: 'files_import', status: 'pending' }

  function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0))
  }

  function respond(index: number, status: number, body: string): void {
    const xhr = xhrInstances[index]
    xhr.status = status
    xhr.responseText = body
    for (const cb of xhr.listeners['load'] ?? []) cb()
  }

  function bigFile(size: number): File {
    return new File([new Uint8Array(size)], 'big.tar', { type: 'application/octet-stream' })
  }

  it('uses the single raw PUT fast path for files within one chunk', async () => {
    const file = new File(['abc'], 'small.tar')
    const promise = uploadTaskFile(3, file)
    expect(xhrInstances).toHaveLength(1)
    expect(xhrInstances[0].open).toHaveBeenCalledWith('PUT', '/api/admin/tasks/3/upload')
    respond(0, 200, JSON.stringify(TASK))
    await expect(promise).resolves.toEqual(TASK)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('raw PUT path rejects with ApiError on server failure', async () => {
    const file = new File(['abc'], 'small.tar')
    const promise = uploadTaskFile(3, file)
    respond(0, 500, JSON.stringify({ detail: 'disk full' }))
    const err = await promise.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).status).toBe(500)
    expect((err as ApiError).detail).toBe('disk full')
  })

  it('uploads a large file in sequential PATCH chunks and finalizes', async () => {
    const file = bigFile(CHUNK + 5)
    // resync → GET upload status, then finalize → POST
    mockFetch.mockReturnValueOnce(jsonResponse({ bytes_received: 0, status: 'uploading' }))
    mockFetch.mockReturnValueOnce(jsonResponse(TASK))
    const promise = uploadTaskFile(3, file)
    await flush()
    expect(xhrInstances).toHaveLength(1)
    expect(xhrInstances[0].open).toHaveBeenCalledWith('PATCH', '/api/admin/tasks/3/upload')
    expect(xhrInstances[0].setRequestHeader).toHaveBeenCalledWith('Upload-Offset', '0')
    expect(xhrInstances[0].setRequestHeader).toHaveBeenCalledWith(
      'Upload-Length',
      String(file.size),
    )
    respond(0, 200, JSON.stringify({ bytes_received: CHUNK, status: 'uploading' }))
    await flush()
    expect(xhrInstances).toHaveLength(2)
    expect(xhrInstances[1].setRequestHeader).toHaveBeenCalledWith('Upload-Offset', String(CHUNK))
    respond(1, 200, JSON.stringify({ bytes_received: file.size, status: 'uploading' }))
    await expect(promise).resolves.toEqual(TASK)
    const finalizeCall = mockFetch.mock.calls[1]
    expect(finalizeCall[0]).toBe('/api/admin/tasks/3/upload/finalize')
    expect(JSON.parse(finalizeCall[1].body)).toEqual({ total_bytes: file.size })
  })

  it('resumes from the server-reported offset on a 409 offset conflict', async () => {
    const file = bigFile(CHUNK + 5)
    mockFetch.mockReturnValueOnce(jsonResponse({ bytes_received: 0, status: 'uploading' }))
    mockFetch.mockReturnValueOnce(jsonResponse(TASK))
    const promise = uploadTaskFile(3, file)
    await flush()
    // Server already has the first chunk: conflict carries the real offset.
    respond(0, 409, JSON.stringify({ detail: { bytes_received: CHUNK, status: 'uploading' } }))
    await flush()
    expect(xhrInstances).toHaveLength(2)
    expect(xhrInstances[1].setRequestHeader).toHaveBeenCalledWith('Upload-Offset', String(CHUNK))
    respond(1, 200, JSON.stringify({ bytes_received: file.size, status: 'uploading' }))
    await expect(promise).resolves.toEqual(TASK)
  })

  it('rejects when the task is not in uploading state at resync', async () => {
    const file = bigFile(CHUNK + 5)
    mockFetch.mockReturnValueOnce(jsonResponse({ bytes_received: 0, status: 'processing' }))
    const err = await uploadTaskFile(3, file).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).status).toBe(409)
    expect((err as ApiError).detail).toContain("'processing'")
    expect(xhrInstances).toHaveLength(0)
  })

  it('rejects when a 409 chunk conflict reports a non-uploading task state', async () => {
    const file = bigFile(CHUNK + 5)
    mockFetch.mockReturnValueOnce(jsonResponse({ bytes_received: 0, status: 'uploading' }))
    const promise = uploadTaskFile(3, file)
    await flush()
    respond(0, 409, JSON.stringify({ detail: { bytes_received: CHUNK, status: 'cancelled' } }))
    const err = await promise.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).status).toBe(409)
    expect((err as ApiError).detail).toContain("'cancelled'")
  })

  it('rejects immediately when the signal is already aborted (chunked path)', async () => {
    const ac = new AbortController()
    ac.abort()
    const promise = uploadTaskFile(3, bigFile(CHUNK + 5), undefined, ac.signal)
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(mockFetch).not.toHaveBeenCalled()
    expect(xhrInstances).toHaveLength(0)
  })
})

// ── Paginated users (#125) ───────────────────────────────────────────────

describe('fetchUsersPaged', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  function pagedResponse(items: unknown[], totalHeader: string | null) {
    return Promise.resolve({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: (key: string) => (key === 'X-Total-Count' ? totalHeader : null) },
      json: () => Promise.resolve(items),
      text: () => Promise.resolve(JSON.stringify(items)),
    })
  }

  it('builds the query string from all params and reads X-Total-Count', async () => {
    mockFetch.mockReturnValueOnce(pagedResponse([USER_FIXTURE], '42'))
    const result = await fetchUsersPaged({
      role: 'student',
      programIds: [1, 2],
      q: '  smith  ',
      page: 3,
      pageSize: 25,
    })
    const [url] = mockFetch.mock.calls[0]
    expect(url).toBe(
      '/api/users/?role=student&program_id=1&program_id=2&q=smith&page=3&page_size=25',
    )
    expect(result).toEqual({ items: [USER_FIXTURE], total: 42 })
  })

  it('omits the query string entirely when no params are set', async () => {
    mockFetch.mockReturnValueOnce(pagedResponse([], null))
    const result = await fetchUsersPaged({})
    expect(mockFetch.mock.calls[0][0]).toBe('/api/users/')
    expect(result).toEqual({ items: [], total: 0 })
  })

  it('falls back to the item count when X-Total-Count is absent', async () => {
    mockFetch.mockReturnValueOnce(pagedResponse([USER_FIXTURE, USER_FIXTURE], null))
    const result = await fetchUsersPaged({ page: 1 })
    expect(result.total).toBe(2)
  })

  it('ignores a blank q filter', async () => {
    mockFetch.mockReturnValueOnce(pagedResponse([], null))
    await fetchUsersPaged({ q: '   ' })
    expect(mockFetch.mock.calls[0][0]).toBe('/api/users/')
  })

  it('throws ApiError with parsed detail on failure', async () => {
    mockFetch.mockReturnValueOnce(errorResponse(403, JSON.stringify({ detail: 'Forbidden' })))
    const err = await fetchUsersPaged({ role: 'student' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).status).toBe(403)
    expect((err as ApiError).detail).toBe('Forbidden')
  })
})

// ── Bulk user operations (#125) ──────────────────────────────────────────

describe('Bulk user API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('bulkUpdateUserRole sends PATCH to /api/users/bulk/role', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([USER_FIXTURE]))
    await bulkUpdateUserRole({ user_ids: [1, 2], role: 'instructor' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/users/bulk/role')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual({ user_ids: [1, 2], role: 'instructor' })
  })

  it('bulkDeleteUsers sends DELETE to /api/users/bulk', async () => {
    mockFetch.mockReturnValueOnce(noContentResponse())
    await bulkDeleteUsers({ user_ids: [1, 2, 3] })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/users/bulk')
    expect(init.method).toBe('DELETE')
    expect(JSON.parse(init.body)).toEqual({ user_ids: [1, 2, 3] })
  })
})

// ── Bulk group membership operations (#125) ──────────────────────────────

describe('Bulk group membership API', () => {
  const GROUP = { id: 7, name: 'Cohort A', description: null }

  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('addGroupMembersBulk sends POST to /groups/:id/members/bulk', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(GROUP))
    await addGroupMembersBulk(7, [1, 2])
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/groups/7/members/bulk')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ user_ids: [1, 2] })
  })

  it('removeGroupMembersBulk sends DELETE to /groups/:id/members/bulk', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(GROUP))
    await removeGroupMembersBulk(7, [3])
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/groups/7/members/bulk')
    expect(init.method).toBe('DELETE')
    expect(JSON.parse(init.body)).toEqual({ user_ids: [3] })
  })

  it('addGroupInstructorsBulk sends POST to /groups/:id/instructors/bulk', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(GROUP))
    await addGroupInstructorsBulk(7, [4, 5])
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/groups/7/instructors/bulk')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ user_ids: [4, 5] })
  })

  it('removeGroupInstructorsBulk sends DELETE to /groups/:id/instructors/bulk', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse(GROUP))
    await removeGroupInstructorsBulk(7, [6])
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/groups/7/instructors/bulk')
    expect(init.method).toBe('DELETE')
    expect(JSON.parse(init.body)).toEqual({ user_ids: [6] })
  })
})

// ── Admin archive management (#125) ──────────────────────────────────────

describe('Admin archive API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  const ARCHIVE: FilesImportArchive = {
    archive_task_id: 9,
    original_filename: 'import.tar.gz',
    size_bytes: 1024,
    created_at: '2026-01-01T00:00:00Z',
    last_status: 'completed',
  }

  const EXPORT_ARCHIVE: ExportArchive = {
    task_id: 5,
    task_type: 'files_export',
    artifact_role: 'result',
    filename: 'export.tar.gz',
    size_bytes: 2048,
    status: 'completed',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:01:00Z',
    purgeable: true,
  }

  it('fetchFilesImportArchives sends GET to the archives listing', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([ARCHIVE]))
    const result = await fetchFilesImportArchives()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/admin/tasks/files-import/archives')
    expect(result).toEqual([ARCHIVE])
  })

  it('rerunFilesImportArchive sends POST with the archive task id', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ id: 10, status: 'pending' }))
    await rerunFilesImportArchive(9)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/tasks/files-import/rerun')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ archive_task_id: 9 })
  })

  it('deleteFilesImportArchive sends DELETE to the archive path', async () => {
    const resp: FilesImportArchiveDeleteResponse = {
      archive_task_id: 9,
      deleted: true,
      path: '/data/import-archives/9.tar.gz',
    }
    mockFetch.mockReturnValueOnce(jsonResponse(resp))
    const result = await deleteFilesImportArchive(9)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/tasks/files-import/archives/9')
    expect(init.method).toBe('DELETE')
    expect(result).toEqual(resp)
  })

  it('listExportArchives sends GET to /admin/tasks/backup-archives', async () => {
    const resp = { archives: [EXPORT_ARCHIVE], total_size_bytes: 2048 }
    mockFetch.mockReturnValueOnce(jsonResponse(resp))
    const result = await listExportArchives()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/admin/tasks/backup-archives')
    expect(result).toEqual(resp)
  })

  it('purgeExportArchive sends DELETE to the archive artifact path', async () => {
    const resp = { deleted: true, task_id: 5, artifact_role: 'result', size_bytes: 100 }
    mockFetch.mockReturnValueOnce(jsonResponse(resp))
    const result = await purgeExportArchive(5, 'result')
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/tasks/backup-archives/5/result')
    expect(init.method).toBe('DELETE')
    expect(result).toEqual(resp)
  })

  it('startRebuildTiles defaults to the missing_stale scope', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ id: 11, status: 'pending' }))
    await startRebuildTiles()
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/tasks/rebuild-tiles')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ scope: 'missing_stale' })
  })

  it('startRebuildTiles forwards an explicit scope and image ids', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ id: 12, status: 'pending' }))
    await startRebuildTiles({ scope: 'all', image_ids: [1, 2] })
    const [, init] = mockFetch.mock.calls[0]
    expect(JSON.parse(init.body)).toEqual({ scope: 'all', image_ids: [1, 2] })
  })
})

// ── Chunked upload status helpers (#125) ─────────────────────────────────

describe('Upload status API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('getUploadStatus sends GET to /admin/tasks/:id/upload', async () => {
    const resp = { bytes_received: 2048, status: 'uploading' }
    mockFetch.mockReturnValueOnce(jsonResponse(resp))
    const result = await getUploadStatus(3)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/admin/tasks/3/upload')
    expect(result).toEqual(resp)
  })

  it('finalizeUpload sends POST with the total byte count', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ id: 3, status: 'pending' }))
    await finalizeUpload(3, 4096)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/tasks/3/upload/finalize')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ total_bytes: 4096 })
  })
})

// ── Durable jobs API (#1191) ─────────────────────────────────────────────

describe('Durable jobs API', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setToken('jwt')
  })
  afterEach(() => setToken(null))

  it('listJobs sends GET to /jobs/', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse([]))
    await listJobs()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/jobs/')
  })

  it('fetchRebuildTilesCapability sends GET to /jobs/rebuild-tiles', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ enabled: true, parallelism: 2 }))
    const result = await fetchRebuildTilesCapability()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/jobs/rebuild-tiles')
    expect(result).toEqual({ enabled: true, parallelism: 2 })
  })

  it('startParallelRebuildTiles POSTs the rebuild request body', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ id: 5, status: 'queued' }))
    await startParallelRebuildTiles({ scope: 'selected', image_ids: [3] })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/jobs/rebuild-tiles')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ scope: 'selected', image_ids: [3] })
  })

  it('startParallelRebuildTiles defaults to the missing_stale scope', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ id: 5, status: 'queued' }))
    await startParallelRebuildTiles()
    const [, init] = mockFetch.mock.calls[0]
    expect(JSON.parse(init.body)).toEqual({ scope: 'missing_stale' })
  })

  it('fetchJobItems builds the keyset query string', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ items: [], next_after_id: null }))
    await fetchJobItems(5, { status: 'failed', afterId: 42, limit: 50 })
    expect(mockFetch.mock.calls[0][0]).toBe('/api/jobs/5/items?status=failed&after_id=42&limit=50')
  })

  it('fetchJobItems omits optional params on the first page', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ items: [], next_after_id: 7 }))
    await fetchJobItems(5, { status: 'failed' })
    expect(mockFetch.mock.calls[0][0]).toBe('/api/jobs/5/items?status=failed')
  })

  it('cancelJob POSTs to /jobs/:id/cancel', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ id: 5, status: 'cancelling' }))
    await cancelJob(5)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/jobs/5/cancel')
    expect(init.method).toBe('POST')
  })

  it('retryJobItem POSTs to the nested item retry route', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ requeued_count: 1, job: { id: 5 } }))
    const result = await retryJobItem(5, 11)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/jobs/5/items/11/retry')
    expect(init.method).toBe('POST')
    expect(result.requeued_count).toBe(1)
  })

  it('retryFailedJobItems POSTs to /jobs/:id/retry-failed', async () => {
    mockFetch.mockReturnValueOnce(jsonResponse({ requeued_count: 250, job: { id: 5 } }))
    const result = await retryFailedJobItems(5)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/jobs/5/retry-failed')
    expect(init.method).toBe('POST')
    expect(result.requeued_count).toBe(250)
  })

  it('surfaces 409 conflicts as ApiError', async () => {
    mockFetch.mockReturnValueOnce(errorResponse(409, 'Parallel tile rebuilds are disabled'))
    await expect(startParallelRebuildTiles()).rejects.toMatchObject({
      status: 409,
    })
  })
})
