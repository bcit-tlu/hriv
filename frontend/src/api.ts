import { getClientSyntheticMode } from './syntheticMode'
import type { ImageSourceInfo, User, Role } from './types'
import type { CollectionSlot, SlotViewport } from './types'
import type {
  ApiBoard,
  ApiBoardSummary,
  ApiMarker,
  BoardAssignment,
  BoardVisibility,
  MarkerSource,
  MarkerView,
} from './types'
export type {
  ApiBoard,
  ApiBoardSummary,
  ApiMarker,
  BoardAssignment,
  BoardVisibility,
  MarkerSource,
  MarkerView,
} from './types'

const BASE = import.meta.env.VITE_API_URL ?? ''

/** Use only the cover credential, never the session JWT or a query parameter. */
export async function fetchCustomCover(reference: string, signal: AbortSignal): Promise<Blob> {
  const match =
    /^(\/api\/covers\/(?:categories|collections)\/\d+\/[a-f0-9]{32})#token=([\w.-]+)$/.exec(
      reference,
    )
  if (!match) throw new Error('Invalid cover reference')
  const [, path, token] = match
  const response = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'omit',
    redirect: 'error',
    signal,
  })
  if (!response.ok) throw new Error(`Cover request failed (${response.status})`)
  return response.blob()
}

function getStorage(): Storage | null {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    if (descriptor && 'value' in descriptor && descriptor.value) {
      return descriptor.value as Storage
    }
  } catch {
    // Continue to the browser window fallback below.
  }

  try {
    if (typeof window !== 'undefined') return window.localStorage ?? null
  } catch {
    // Storage can throw when blocked or unavailable.
  }

  return null
}

function readStoredToken(): string | null {
  try {
    return getStorage()?.getItem('hriv_token') ?? null
  } catch {
    return null
  }
}

let _token: string | null = readStoredToken()

// Unique per browser-tab identifier sent on every API call.  Allows the
// backend audit log to correlate all requests from a single tab, even when
// many students share the same JWT (shared "student@example.ca" account).
//
// Persisted in sessionStorage so the id survives in-tab reloads and SPA
// remounts (giving a stable notion of a "session" for usage analytics) while
// still being distinct per tab — sessionStorage is not shared between tabs.
function resolveSessionId(): string {
  const fresh = (): string => globalThis.crypto?.randomUUID?.() ?? 'test-session'
  try {
    const storage = globalThis.sessionStorage
    if (!storage) return fresh()
    const existing = storage.getItem('hriv.session_id')
    if (existing) return existing
    const id = fresh()
    storage.setItem('hriv.session_id', id)
    return id
  } catch {
    // Private-mode or disabled storage: fall back to an in-memory id.
    return fresh()
  }
}

export const SESSION_ID = resolveSessionId()

export function setToken(token: string | null): void {
  _token = token
  const storage = getStorage()
  if (!storage) return
  try {
    if (token) {
      storage.setItem('hriv_token', token)
    } else {
      storage.removeItem('hriv_token')
    }
  } catch {
    // Storage may be unavailable in private browsing or non-browser tests.
  }
}

export function getToken(): string | null {
  return _token
}

/**
 * Remove all HRIV-scoped localStorage keys (`hriv_*` and `hriv-*`).
 * Called on logout and when a different user logs in to prevent
 * cross-account state leakage on shared browsers.
 *
 * Deliberately excludes `hrivpref:` UI preference keys because those are
 * already user-scoped (for example, persisted table column selections) and
 * should survive logout/login cycles for the same browser profile.
 */
export function clearUserStorage(): void {
  const storage = getStorage()
  if (!storage) {
    _token = null
    return
  }

  const keysToRemove: string[] = []
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (key && (key.startsWith('hriv_') || key.startsWith('hriv-'))) {
        keysToRemove.push(key)
      }
    }
    keysToRemove.forEach((key) => storage.removeItem(key))
  } catch {
    // Ignore storage failures; clearing in-memory auth state is still useful.
  }
  _token = null
}

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = {
    'X-Session-ID': SESSION_ID,
    'X-Client-Synthetic': getClientSyntheticMode() ? 'true' : 'false',
  }
  if (_token) h['Authorization'] = `Bearer ${_token}`
  return h
}

export interface ApiFailureContext {
  method: string
  path: string
  requestId?: string | null
  status?: number
}

type ApiFailureObserver = (error: unknown, context: ApiFailureContext) => void

let _apiFailureObserver: ApiFailureObserver | null = null

export function setApiFailureObserver(observer: ApiFailureObserver | null): void {
  _apiFailureObserver = observer
}

function notifyVisibleApiFailure(error: unknown, context: ApiFailureContext): void {
  _apiFailureObserver?.(error, context)
}

export class ApiError extends Error {
  status: number
  detail: string
  data?: unknown
  requestId?: string | null
  method?: string
  path?: string
  constructor(
    status: number,
    detail: string,
    data?: unknown,
    context?: Omit<ApiFailureContext, 'status'>,
  ) {
    super(`API ${status}: ${detail}`)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
    this.data = data
    this.requestId = context?.requestId
    this.method = context?.method
    this.path = context?.path
    if (status === 403 && detail === 'password_change_required') {
      window.dispatchEvent(new Event('hriv:password-change-required'))
    }
  }
}

export class ApiTransportError extends TypeError {
  method: string
  path: string

  constructor(message: string, context: Omit<ApiFailureContext, 'status' | 'requestId'>) {
    super(message)
    this.name = 'ApiTransportError'
    this.method = context.method
    this.path = context.path
  }
}

export function isAuthFailure(err: unknown): err is ApiError {
  return err instanceof ApiError && (err.status === 401 || err.status === 403)
}

// Converts an API-layer error into a user-facing string. When the caller is
// about to surface the message to the user, this helper also notifies the
// optional observability hook so we can record user-visible API failures.
export function userMessage(
  err: unknown,
  fallback: string,
  options: { includeServerDetail?: boolean } = {},
): string {
  if (err instanceof ApiError) {
    notifyVisibleApiFailure(err, {
      method: err.method ?? 'GET',
      path: err.path ?? 'unknown',
      requestId: err.requestId,
      status: err.status,
    })
    const detail = err.detail.trim()
    const looksLikeHtml =
      /^<(!doctype|html|head|body|div|p|span|h[1-6]|pre|ul|ol|table|section|article)\b/i.test(
        detail,
      )
    const usable = detail.length > 0 && detail.length <= 200 && !looksLikeHtml

    if (err.status === 409) {
      if (!usable || /modified by another/i.test(detail)) {
        return 'This item was modified by another user. Please refresh and try again.'
      }
      return detail
    }
    if (err.status === 413) {
      if (usable) {
        return detail
      }
      return 'This file is too large to upload.'
    }
    if (err.status === 507) {
      if (usable) {
        return detail
      }
      return 'Not enough free space is available to upload this file.'
    }
    if (err.status >= 400 && (err.status < 500 || options.includeServerDetail)) {
      if (usable) {
        return detail
      }
    }
    return fallback
  }
  // Network failure: fetch rejects with TypeError (e.g. "Failed to fetch").
  // XHR-based handlers in this module also reject with TypeError for
  // consistency, so all network-level failures surface here.
  if (err instanceof ApiTransportError) {
    notifyVisibleApiFailure(err, {
      method: err.method,
      path: err.path,
    })
    return 'Network error — check your connection and try again.'
  }
  if (err instanceof TypeError) {
    return 'Network error — check your connection and try again.'
  }
  // User-initiated aborts should not surface as errors
  if (err instanceof DOMException && err.name === 'AbortError') {
    return fallback
  }
  return fallback
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isMessageDetail(value: unknown): value is { message: string } {
  return (
    isRecord(value) &&
    'message' in value &&
    typeof (value as { message?: unknown }).message === 'string'
  )
}

export interface AttachedCategory {
  id: number
  label: string
}

export interface AttachedCategoriesDetail {
  message: string
  category_ids: number[]
  categories: AttachedCategory[]
}

function isAttachedCategory(value: unknown): value is AttachedCategory {
  return isRecord(value) && typeof value.id === 'number' && typeof value.label === 'string'
}

export function isAttachedCategoriesDetail(value: unknown): value is AttachedCategoriesDetail {
  return (
    isRecord(value) &&
    typeof value.message === 'string' &&
    Array.isArray(value.category_ids) &&
    value.category_ids.every((id) => typeof id === 'number') &&
    Array.isArray(value.categories) &&
    value.categories.every(isAttachedCategory)
  )
}

export function attachedCategoriesFromError(err: unknown): AttachedCategory[] | null {
  if (err instanceof ApiError && isAttachedCategoriesDetail(err.data)) {
    return err.data.categories
  }
  return null
}

/**
 * Epic #2091 decision 21: the 409 a user/program delete, demotion, or
 * deactivation returns when it would strand collections that hold images.
 * The request must be retried with `reassign_to_user_id` naming an active
 * admin/instructor who takes ownership in the same transaction.
 */
export interface ReassignRequiredCollection {
  id: number
  name: string
  type: string
}

export interface ReassignRequiredDetail {
  code: 'reassign_required'
  message: string
  collections: ReassignRequiredCollection[]
}

function isReassignRequiredCollection(value: unknown): value is ReassignRequiredCollection {
  return (
    isRecord(value) &&
    typeof value.id === 'number' &&
    typeof value.name === 'string' &&
    typeof value.type === 'string'
  )
}

export function isReassignRequiredDetail(value: unknown): value is ReassignRequiredDetail {
  return (
    isRecord(value) &&
    value.code === 'reassign_required' &&
    typeof value.message === 'string' &&
    Array.isArray(value.collections) &&
    value.collections.every(isReassignRequiredCollection)
  )
}

export function reassignRequiredFromError(err: unknown): ReassignRequiredCollection[] | null {
  if (err instanceof ApiError && err.status === 409 && isReassignRequiredDetail(err.data)) {
    return err.data.collections
  }
  return null
}

function parseError(text: string): { message: string; data?: unknown } {
  let message = text
  let data: unknown = undefined
  try {
    const body: unknown = JSON.parse(text)
    if (isRecord(body) && 'detail' in body) {
      const bodyDetail = body.detail
      data = bodyDetail
      if (typeof bodyDetail === 'string') message = bodyDetail
      else if (Array.isArray(bodyDetail))
        message = bodyDetail
          .map((e: unknown) =>
            isRecord(e) && typeof e.msg === 'string' ? e.msg : JSON.stringify(e),
          )
          .join('; ')
      else if (isMessageDetail(bodyDetail)) message = bodyDetail.message
      // An object detail without a `message` field would stringify to
      // "[object Object]" (and null to "null"); leave the message empty so
      // userMessage falls back to the caller's message while `data` keeps
      // the structured payload.
      else if (bodyDetail === null || isRecord(bodyDetail)) message = ''
      else if (bodyDetail !== undefined) message = String(bodyDetail)
    }
  } catch {
    /* use raw text */
  }
  return { message, data }
}

interface RequestRawResult<T> {
  data: T | undefined
  response: Response
}

async function requestRaw<T>(path: string, init?: RequestInit): Promise<RequestRawResult<T>> {
  const { headers: initHeaders, ...restInit } = init ?? {}
  const method = init?.method ?? 'GET'
  let res: Response
  try {
    res = await fetch(`${BASE}/api${path}`, {
      ...restInit,
      headers: {
        // Multipart bodies need the browser-generated boundary, so let fetch set the type.
        ...(restInit.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...authHeaders(),
        ...initHeaders,
      },
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err
    }
    throw new ApiTransportError('Network error', { method, path })
  }
  if (res.status === 204 || res.status === 304) {
    return { data: undefined, response: res }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    const parsed = parseError(text)
    throw new ApiError(res.status, parsed.message, parsed.data, {
      method,
      path,
      requestId: res.headers.get('X-Request-ID'),
    })
  }
  const data = (await res.json()) as T
  return { data, response: res }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const { data } = await requestRaw<T>(path, init)
  return data as T
}

// ── Types matching the backend schemas ────────────────────

export interface ApiCategoryWarning {
  code: string
  message: string
}

export interface ApiCategory {
  id: number
  label: string
  parent_id: number | null
  program_ids: number[]
  group_ids: number[]
  status: string | null
  sort_order: number
  version: number
  metadata_extra: Record<string, unknown> | null
  created_at: string
  updated_at: string
  /** Non-blocking advisories returned on create/update (e.g. program/group intersection). */
  warnings?: ApiCategoryWarning[]
  /** Server-resolved card-image pin (#1609): the pinned image id when it
   *  resolves to an image in this category's subtree, else null. */
  card_image_id?: number | null
  /** Tokenized thumbnail URL for the card cover. Emitted with a
   *  thumbnail-only token so it renders even when the pinned image is not
   *  otherwise visible to the caller. */
  card_thumb?: string | null
  has_custom_cover?: boolean
}

export interface ApiCategoryTree extends ApiCategory {
  children: ApiCategoryTree[]
  images: ApiImage[]
  /** Collections filed into this category (#1527); `[]` when the
   *  COLLECTIONS_ENABLED flag is off. */
  collections: ApiCollectionSummary[]
}

/** Server-resolved image location (#2095). `category_path` is the `›`-joined
 *  label chain of the image's category — or, for a homed image, of the
 *  category its home collection is filed in. `home_collection_*` are set
 *  only for homed images. */
export interface ApiImageLocation {
  category_path: string | null
  home_collection_id: number | null
  home_collection_name: string | null
  home_collection_hidden?: boolean | null
}

export interface ApiImage {
  id: number
  name: string
  thumb: string
  tile_sources: string
  category_id: number | null
  /** Collection home (epic #2091): mutually exclusive with `category_id`;
   *  both null = Browse root. Read-only on responses. */
  home_collection_id?: number | null
  /** Resolved server-side where images are listed/opened (#2095); absent on
   *  payloads that never wire the resolver. */
  location?: ApiImageLocation | null
  copyright: string | null
  description: string | null
  /** Staff-only; null for students (scrubbed server-side). */
  instructor_note?: string | null
  active: boolean
  sort_order: number
  metadata_extra: Record<string, unknown> | null
  version: number
  width: number | null
  height: number | null
  file_size: number | null
  created_at: string
  updated_at: string
  /** Uploader's name, on list rows for admins and instructors only (#1657). */
  uploaded_by_name?: string | null
}

interface ApiImageSourceInfo {
  original_filename: string | null
  file_type: string | null
  uploaded_by_name: string | null
  uploaded_by_role: string | null
}

export interface ApiUser {
  id: number
  name: string
  email: string
  role: string
  active: boolean
  has_local_password?: boolean
  oidc_linked?: boolean
  must_change_password?: boolean
  program_ids: number[]
  program_names: string[]
  group_ids: number[]
  group_names: string[]
  last_access: string | null
  metadata_extra: Record<string, unknown> | null
  created_at: string
  updated_at: string
}

export interface ApiProgram {
  id: number
  name: string
  oidc_group: string | null
  created_at: string
  updated_at: string
}

export interface ApiGroup {
  id: number
  name: string
  description: string | null
  created_by_user_id: number | null
  member_ids: number[]
  instructor_ids: number[]
  created_at: string
  updated_at: string
}

/** Minimal user projection returned by group member/instructor listings. */
export interface ApiGroupMember {
  id: number
  name: string
  email: string
  role: string
}

// ── Status ────────────────────────────────────────────────

export interface ApiStatus {
  maintenance: boolean
  version: string
}

export async function fetchStatus(): Promise<ApiStatus> {
  const res = await fetch(`${BASE}/api/status`)
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    const parsed = parseError(text)
    throw new ApiError(res.status, parsed.message, parsed.data, {
      method: 'GET',
      path: '/status',
      requestId: res.headers.get('X-Request-ID'),
    })
  }
  return res.json() as Promise<ApiStatus>
}

// ── Categories ───────────────────────────────────────────

export interface CategoryTreeHeaders {
  etag: string | null
  revision: number | null
  status: number
}

export function fetchCategoryTree(
  init?: RequestInit,
  onHeaders?: (headers: CategoryTreeHeaders) => void,
): Promise<ApiCategoryTree[] | null> {
  // Default to no-store so the browser never synthesizes a 200 from a
  // revalidated cache entry; the 304 short-circuit must reach the app.
  const treeInit = { cache: 'no-store' as const, ...init }
  return requestRaw<ApiCategoryTree[]>('/categories/tree', treeInit).then(({ data, response }) => {
    const etag = response.headers.get('ETag') ?? response.headers.get('etag') ?? null
    const revHeader =
      response.headers.get('X-Browse-Revision') ?? response.headers.get('x-browse-revision')
    const revision = revHeader ? Number(revHeader) : null
    onHeaders?.({ etag, revision, status: response.status })
    if (response.status === 304) return null
    return (data as ApiCategoryTree[] | undefined) ?? null
  })
}

export function createCategory(body: {
  label: string
  parent_id?: number | null
  program_ids?: number[]
  group_ids?: number[]
  status?: string
}): Promise<ApiCategory> {
  return request('/categories/', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function updateCategory(
  id: number,
  body: {
    label?: string
    parent_id?: number | null
    program_ids?: number[]
    group_ids?: number[]
    status?: string
    metadata_extra?: Record<string, unknown>
    custom_cover?: string
  },
  /** Pass the current category version for optimistic concurrency control */
  version?: number,
): Promise<ApiCategory> {
  const headers: Record<string, string> = {}
  if (version !== undefined) {
    headers['If-Match'] = `"${version}"`
  }
  return request(`/categories/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
    headers,
  })
}

export function fetchCategory(id: number): Promise<ApiCategory> {
  return request(`/categories/${id}`)
}

export function deleteCategory(id: number): Promise<void> {
  return request(`/categories/${id}`, { method: 'DELETE' })
}

// ── Tile order (atomic combined ordering; docs/tile-ordering.md) ──

export interface TileOrderItemRef {
  type: 'category' | 'collection' | 'image'
  id: number
}

export interface TileOrderItem extends TileOrderItemRef {
  sort_order: number
}

export interface TileOrderResponse {
  scope: { parent_category_id: number | null }
  revision: number
  /** Global browse revision at the time of this order snapshot (issue #1066). */
  browse_revision: number
  items: TileOrderItem[]
}

export function getTileOrder(parentCategoryId: number | null): Promise<TileOrderResponse> {
  const qs = parentCategoryId != null ? `?parent_category_id=${parentCategoryId}` : ''
  // Cache-bust: the revision returned by this endpoint seeds the CAS token
  // for the next PUT, so a stale cached response would cause 409s and silent
  // conflict state on subsequent drags (issue #1083 / epic #975).
  return request(`/tile-order${qs}`, { cache: 'no-store' })
}

export function putTileOrder(
  parentCategoryId: number | null,
  expectedRevision: number,
  items: TileOrderItemRef[],
  /** Client-generated correlation ID for end-to-end reorder telemetry. */
  operationId?: string,
): Promise<TileOrderResponse> {
  return request('/tile-order', {
    method: 'PUT',
    body: JSON.stringify({
      scope: { parent_category_id: parentCategoryId },
      expected_revision: expectedRevision,
      operation_id: operationId ?? null,
      items,
    }),
  })
}

/** Extract the authoritative current order from a 409 stale-revision ApiError. */
export function tileOrderConflictCurrent(err: unknown): TileOrderResponse | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null
  // `ApiError.data` is the response body's `detail` object.
  const detail = err.data as { current?: TileOrderResponse } | undefined
  return detail?.current ?? null
}

// ── Images ───────────────────────────────────────────────

export function fetchImage(imageId: number): Promise<ApiImage> {
  return request(`/images/${imageId}`)
}

export async function fetchImageSourceInfo(imageId: number): Promise<ImageSourceInfo> {
  const info = await request<ApiImageSourceInfo>(`/images/${imageId}/source-info`)
  return {
    originalFilename: info.original_filename,
    fileType: info.file_type,
    uploadedByName: info.uploaded_by_name,
    uploadedByRole: info.uploaded_by_role,
  }
}

export function fetchImages(categoryId?: number): Promise<ApiImage[]> {
  const qs = categoryId != null ? `?category_id=${categoryId}` : ''
  return request(`/images/${qs}`)
}

export function fetchUncategorizedImages(init?: RequestInit): Promise<ApiImage[]> {
  return request('/images/?uncategorized=true', init)
}

export function updateImage(
  id: number,
  body: {
    name?: string
    thumb?: string
    tile_sources?: string
    category_id?: number | null
    /** Collection homes (epic #2091): non-null rehomes the image into the
     *  collection; explicit null moves a homed image to the Browse root.
     *  Mutually exclusive with a non-null `category_id`. */
    home_collection_id?: number | null
    /** On move-out of a home collection, keep the image as a linked member
     *  instead of dropping its membership (epic decision 8). */
    keep_link?: boolean
    copyright?: string
    description?: string
    instructor_note?: string
    active?: boolean
    metadata_extra?: Record<string, unknown>
    metadata_extra_merge?: Record<string, unknown | null>
  },
  /** Pass the current image version for optimistic concurrency control */
  version?: number,
): Promise<ApiImage> {
  const headers: Record<string, string> = {}
  if (version !== undefined) {
    headers['If-Match'] = `"${version}"`
  }
  return request(`/images/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
    headers,
  })
}

export function deleteImage(id: number): Promise<void> {
  return request(`/images/${id}`, { method: 'DELETE' })
}

export function bulkUpdateImages(body: {
  image_ids: number[]
  category_id?: number | null
  /** Collection homes (epic #2091): move every listed image's home to this
   *  collection; explicit null moves homed images to the Browse root.
   *  Mutually exclusive with a non-null `category_id`. */
  home_collection_id?: number | null
  /** On move-out of a home collection, keep images as linked members. */
  keep_link?: boolean
  copyright?: string
  description?: string
  instructor_note?: string
  active?: boolean
}): Promise<ApiImage[]> {
  return request('/images/bulk', {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function bulkDeleteImages(body: { image_ids: number[] }): Promise<void> {
  return request('/images/bulk', {
    method: 'DELETE',
    body: JSON.stringify(body),
  })
}

// ── Recycle bin (docs/recycle-bin.md; epic #2084) ─────────

/** One row of the admin Recently deleted list. */
export interface RecycleBinImage {
  id: number
  name: string
  /** Thumbnail URL with a thumbnail-only tile token already appended. */
  thumb: string | null
  /** Live category path, or the label snapshot when the category is gone;
   *  null means the Browse root. */
  original_location: string | null
  deleted_by: string | null
  deleted_at: string
  file_size: number | null
}

export interface RecycleBinPage {
  items: RecycleBinImage[]
  total: number
}

/** One membership dropped on restore (epic rule 4). Identity is null when
 *  the caller may not view the collection (owners-only Private, #1975 §5). */
export interface RecycleBinDroppedMembership {
  image_id: number
  collection_id: number | null
  collection_name: string | null
  reason: string
}

export interface RecycleBinRestoreResult {
  restored: number[]
  dropped_memberships: RecycleBinDroppedMembership[]
}

export function fetchRecycleBinImages(limit: number, offset: number): Promise<RecycleBinPage> {
  return request(`/admin/recycle-bin/images?limit=${limit}&offset=${offset}`)
}

/** Restore binned images. ``categoryId`` undefined returns each image to its
 *  original location (422 ``original_category_missing`` when it is gone);
 *  null files at the Browse root; an id files into that category.
 *  ``fallbackCategoryId`` instead keeps surviving original locations and
 *  files only orphaned images — null for the Browse root. ``collectionId``
 *  (epic #2091) homes every listed image in that collection. */
export async function restoreRecycleBinImages(
  imageIds: number[],
  categoryId?: number | null,
  fallbackCategoryId?: number | null,
  collectionId?: number,
): Promise<RecycleBinRestoreResult> {
  const body: {
    image_ids: number[]
    category_id?: number | null
    fallback_category_id?: number | null
    collection_id?: number
  } = { image_ids: imageIds }
  if (categoryId !== undefined) body.category_id = categoryId
  if (fallbackCategoryId !== undefined) body.fallback_category_id = fallbackCategoryId
  if (collectionId !== undefined) body.collection_id = collectionId
  return request('/admin/recycle-bin/images/restore', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function purgeRecycleBinImages(imageIds: number[]): Promise<void> {
  return request('/admin/recycle-bin/images', {
    method: 'DELETE',
    body: JSON.stringify({ image_ids: imageIds }),
  })
}

/** A bare `{id, name}` collection reference (epic #2091 warning payloads). */
export interface CollectionRef {
  id: number
  name: string
}

/**
 * One image plus the other collections that link it (#2096). `collections`
 * names only collections the caller may view; the rest fold into
 * `hidden_count`.
 */
export interface LinkedElsewhereImage {
  image_id: number
  image_name: string
  collections: CollectionRef[]
  hidden_count: number
}

/** Preflight counts for the delete-category confirmation (#2088, #2096). */
export interface CategoryDeleteImpact {
  subcategory_count: number
  image_count: number
  collection_count: number
  /** Collections anywhere in the subtree — non-empty blocks the delete
   *  (epic #2091 decision 24). */
  collections: CollectionRef[]
  /** Images that would be binned and are linked from collections elsewhere. */
  linked_elsewhere: LinkedElsewhereImage[]
}

export function fetchCategoryDeleteImpact(categoryId: number): Promise<CategoryDeleteImpact> {
  return request(`/categories/${categoryId}/delete-impact`)
}

export interface LinkedOriginalMove {
  image_id: number
  source_category_id: number | null
  source_collection_id: number | null
  destination_id: number
  destination_version: number
}

export function moveLinkedOriginals(moves: LinkedOriginalMove[]): Promise<void> {
  return request('/collections/move-linked-originals', {
    method: 'POST',
    body: JSON.stringify({ moves }),
  })
}

// ── Collections (docs/collections.md) ────────────────────

export type ApiCollectionType = 'synchronized' | 'sequence'
export type ApiCollectionVisibility = 'private' | 'public' | 'restricted'

/**
 * One owner entry in `owners` (#1531): a user (`user_id` set) or the owning
 * program (`program_id` set) — exactly one id is non-null. An empty `owners`
 * array means the collection is orphaned. `role` is the user owner's current
 * role (`student`/`staff`/`instructor`/`admin`); program entries omit it.
 */
export type ApiCollectionOwner = {
  user_id?: number | null
  program_id?: number | null
  name: string
  role?: string | null
}

export interface ApiCollectionPermissions {
  can_edit: boolean
  can_delete: boolean
  can_change_scope: boolean
  can_transfer: boolean
  can_hide: boolean
}

export interface ApiCollectionSummary {
  id: number
  name: string
  description: string | null
  type: ApiCollectionType
  visibility: ApiCollectionVisibility
  /** Curatorial hide (#1559): invisible to students who don't own it. */
  hidden: boolean
  /** Derived read-only access level (#1981). Optional — the list response is
   *  ETag-cached, so a payload written by an older API may not carry it. */
  access_level?: 'private' | 'hidden' | 'restricted' | 'public' | null
  owners: ApiCollectionOwner[]
  home_eligible?: boolean | null
  /** True when the creator or any user-owner is a student — drives the
   *  scope-cluster badge (tile, table Scope cell, detail header) and the
   *  graph legend. */
  student_curated: boolean
  image_count: number
  /** Visible-member split by home (epic #2091): members homed in this
   *  collection vs linked from elsewhere. Optional — the list response is
   *  ETag-cached, so a payload written by an older API may not carry them. */
  homed_count?: number
  linked_count?: number
  cover_thumb: string | null
  has_custom_cover?: boolean
  /** Pinned cover member, if any. */
  cover_image_id: number | null
  /** Explicit "no cover" pick — the tile renders the type-logo placeholder. */
  cover_blank: boolean
  version: number
  /** Category the collection is filed into; `null` = unfiled (not on Browse). */
  category_id: number | null
  /** Tile-order position inside its filed category scope. */
  sort_order: number
  /** Restriction scope (empty unless `visibility === 'restricted'`) — carried
   *  on summaries so tiles can render program/group chips (#1567). */
  program_ids: number[]
  group_ids: number[]
  created_at: string
  updated_at: string
  permissions: ApiCollectionPermissions
}

export interface ApiCollection extends ApiCollectionSummary {
  /** Ordered, visible-to-caller members with tokenized `thumb` / `tile_sources`. */
  images: ApiCollectionMember[]
  viewport_state: Record<string, unknown>
  /**
   * Nominal member count including members hidden from the caller
   * (#1529): `image_count` counts only visible members, so
   * `member_count > image_count` distinguishes "all restricted" from
   * "empty" on the detail view.
   */
  member_count: number
}

export type CollectionDomain = 'course' | 'personal' | 'all'

export interface CollectionFilters {
  domain?: CollectionDomain
  type?: ApiCollectionType
  mine?: boolean
  owner_user_id?: number
  owner_program_id?: number
  limit?: number
  /** Admin-only; the API returns 403 for anyone else, so callers must not set it for non-admins. */
  orphaned?: boolean
  /** Only unfiled collections (`category_id IS NULL`), not shown on Browse. */
  uncategorized?: boolean
  /** Case-insensitive substring over name, description and owner label (#1631). */
  q?: string
  /** Repeated `visibility` params; the server keeps rows whose visibility is in the set (#1631). */
  visibility?: ApiCollectionVisibility[]
  /** Repeated `category_id` params — ancestor-aware on the server (#1631). */
  category_ids?: number[]
  /** `student_curated` param — true keeps only student-curated rows, false
   *  keeps every other curator kind (the Scope facet). */
  student_curated?: boolean
  /** `hidden` param — the standalone Hidden facet (#1982): true keeps only
   *  hidden rows, false keeps only shown ones, absent is no constraint. */
  hidden?: boolean
  /** Admin opt-in to others' Private items (#1985): the server 403s it for
   *  non-admins and ignores it while the access-levels flag is off, so
   *  callers set it only for admins under the flag. */
  admin_access?: boolean
  /** Server-side sort key (#1631); the allowed values live on the endpoint. */
  sort?: string
  direction?: 'asc' | 'desc'
  /** 1-based page; the server requires `page_size` when `page` is sent (#1631). */
  page?: number
  page_size?: number
}

function collectionsQueryString(filters: CollectionFilters): string {
  const params = new URLSearchParams()
  if (filters.domain) params.set('domain', filters.domain)
  if (filters.type) params.set('type', filters.type)
  if (filters.mine) params.set('mine', 'true')
  if (filters.owner_user_id != null) params.set('owner_user_id', String(filters.owner_user_id))
  if (filters.owner_program_id != null)
    params.set('owner_program_id', String(filters.owner_program_id))
  if (filters.limit != null) params.set('limit', String(filters.limit))
  if (filters.orphaned) params.set('orphaned', 'true')
  if (filters.uncategorized) params.set('uncategorized', 'true')
  if (filters.q && filters.q.trim()) params.set('q', filters.q.trim())
  for (const visibility of filters.visibility ?? []) params.append('visibility', visibility)
  for (const id of filters.category_ids ?? []) params.append('category_id', String(id))
  if (filters.student_curated != null)
    params.set('student_curated', String(filters.student_curated))
  if (filters.hidden != null) params.set('hidden', String(filters.hidden))
  if (filters.admin_access) params.set('admin_access', 'true')
  if (filters.sort) params.set('sort', filters.sort)
  if (filters.direction) params.set('direction', filters.direction)
  if (filters.page != null) params.set('page', String(filters.page))
  if (filters.page_size != null) params.set('page_size', String(filters.page_size))
  return params.toString()
}

export function fetchCollections(
  filters: CollectionFilters = {},
  init?: RequestInit,
): Promise<ApiCollectionSummary[] | undefined> {
  const qs = collectionsQueryString(filters)
  // no-store (as in fetchCollectionsPaged): these callers never opt into
  // conditional requests, so a browser-synthesized If-None-Match → 304
  // would resolve `undefined` and crash their `.map(...)` (#1892).
  return request(`/collections${qs ? `?${qs}` : ''}`, { cache: 'no-store', ...init })
}

/**
 * Epic #2091 decision 18 / #2097: ownerless (orphaned) collections split
 * into "holds images" vs "links only" — backs the Admin page notice.
 * Admin-only on the server (403 otherwise).
 */
export interface OwnerlessCollectionsSummary {
  total: number
  holds_images: number
  links_only: number
}

export function fetchOwnerlessCollectionsSummary(): Promise<OwnerlessCollectionsSummary> {
  return request('/collections/ownerless-summary')
}

export interface PaginatedCollections {
  items: ApiCollectionSummary[]
  /** Total matching collections before pagination (from the X-Total-Count header). */
  total: number
  /**
   * Weak ETag (`W/"collections-{revision}-{hash}"`, #1619) from the
   * response, or null when the header is absent.
   */
  etag: string | null
  /** True on a 304 revalidation hit — `items`/`total` are empty placeholders. */
  notModified: boolean
}

/**
 * Server-side paged collection listing (#1631) — the same `GET /collections`
 * contract as `fetchCollections` but also returns `X-Total-Count`, falling
 * back to the item count when the header is absent or unparsable (e.g. a
 * stubbed unpaginated response).
 *
 * Conditional-request support (#1619): `options.ifNoneMatch` is sent as the
 * `If-None-Match` header and a 304 resolves to `{ notModified: true }` with
 * the response's ETag. Fetch defaults to `cache: 'no-store'` so the browser
 * never synthesizes a 200 from a revalidated cache entry — the 304
 * short-circuit must reach the app (same reason as `fetchCategoryTree`).
 */
export async function fetchCollectionsPaged(
  filters: CollectionFilters = {},
  init?: RequestInit,
  options?: { ifNoneMatch?: string | null },
): Promise<PaginatedCollections> {
  const qs = collectionsQueryString(filters)
  const { headers: initHeaders, ...restInit } = init ?? {}
  const headers = new Headers(initHeaders)
  if (options?.ifNoneMatch) {
    headers.set('If-None-Match', options.ifNoneMatch)
  }
  const { data, response } = await requestRaw<ApiCollectionSummary[]>(
    `/collections${qs ? `?${qs}` : ''}`,
    {
      cache: 'no-store',
      ...restInit,
      headers: Object.fromEntries(headers.entries()),
    },
  )
  const etag = response.headers.get('ETag') ?? response.headers.get('etag') ?? null
  if (response.status === 304) {
    return { items: [], total: 0, etag, notModified: true }
  }
  const items = data ?? []
  const header = response.headers.get('X-Total-Count')
  const parsed = header != null ? Number(header) : NaN
  return {
    items,
    total: Number.isNaN(parsed) ? items.length : parsed,
    etag,
    notModified: false,
  }
}

/**
 * Distinct owners across the caller-visible collections (#1631) — feeds the
 * Owner facet now that the list is paged and the option set can no longer be
 * derived from the loaded rows.
 */
export function fetchCollectionOwners(
  type?: ApiCollectionType,
  init?: RequestInit,
  adminAccess?: boolean,
  domain?: CollectionDomain,
): Promise<ApiCollectionOwner[]> {
  const params = new URLSearchParams()
  if (domain) params.set('domain', domain)
  if (type) params.set('type', type)
  if (adminAccess) params.set('admin_access', 'true')
  const qs = params.toString()
  return request(`/collections/owners${qs ? `?${qs}` : ''}`, init)
}

export function fetchCollection(id: number, adminAccess?: boolean): Promise<ApiCollection> {
  return request(`/collections/${id}${adminAccessQuery(adminAccess)}`)
}

/**
 * One collection node in a graph payload (#1628). `image_count` is the
 * visible-only member count — the same number `ApiCollectionSummary`
 * reports — so restricted members are never disclosed.
 */
export interface ApiCollectionGraphNode {
  id: number
  name: string
  type: ApiCollectionType
  image_count: number
  hidden: boolean
  /** Same marker `ApiCollectionSummary.student_curated` carries — the
   *  graph payload otherwise omits owners entirely. */
  student_curated: boolean
  category_id: number | null
}

/**
 * One image node: `collection_ids` lists every *visible* collection
 * containing it (edges are implied). `category_id` is populated at every
 * order (#1633); `null` for uncategorized images.
 */
export interface ApiCollectionGraphImage {
  id: number
  name: string
  collection_ids: number[]
  category_id: number | null
}

/**
 * One category node (#1633). `image_count` counts caller-visible images
 * filed directly in the category; `path` is the `›`-joined label chain.
 */
export interface ApiCollectionGraphCategory {
  id: number
  label: string
  path: string
  image_count: number
}

/**
 * `GET /api/collections/graph` — the hub-and-spoke payload behind the
 * Collections page graph view (#1629). `images` is populated for
 * `order` ≥ 2; `categories` only for `order=3` (includes categories whose
 * images are in no collection — they render as isolated nodes).
 */
export interface ApiCollectionsGraph {
  order: number
  collections: ApiCollectionGraphNode[]
  images: ApiCollectionGraphImage[]
  categories: ApiCollectionGraphCategory[]
}

export function fetchCollectionsGraph(
  order: 1 | 2 | 3 = 1,
  init?: RequestInit,
  adminAccess?: boolean,
  domain?: CollectionDomain,
): Promise<ApiCollectionsGraph> {
  const params = new URLSearchParams({ order: String(order) })
  if (domain) params.set('domain', domain)
  if (adminAccess) params.set('admin_access', 'true')
  return request(`/collections/graph?${params}`, init)
}

/**
 * `GET /api/collections/{id}/graph` — the single-collection perspective
 * behind the detail page's Graph View dialog (#1630). `images` are the
 * hub's caller-visible members in member order; `related_collections`
 * (order ≥ 2) are the other visible collections sharing ≥1 member;
 * `categories` (order 3) are the hub members' categories.
 */
export interface ApiCollectionGraph {
  order: number
  collection: ApiCollectionGraphNode
  images: ApiCollectionGraphImage[]
  related_collections: ApiCollectionGraphNode[]
  categories: ApiCollectionGraphCategory[]
}

export function fetchCollectionGraph(
  id: number,
  order: 1 | 2 | 3 = 1,
  init?: RequestInit,
  adminAccess?: boolean,
): Promise<ApiCollectionGraph> {
  return request(
    `/collections/${id}/graph?order=${order}${adminAccessQuery(adminAccess, true)}`,
    init,
  )
}

/**
 * Collections the given image belongs to that the caller may view (#1586).
 *
 * Server-filtered by visibility, so students never receive private/restricted
 * collections. Returns 404 when the image is hidden/inactive/missing (the same
 * gate as the image GET) or when the collections feature is dark-launched off.
 */
export function fetchImageCollections(
  imageId: number,
  init?: RequestInit,
): Promise<ApiCollectionSummary[]> {
  return request(`/images/${imageId}/collections`, init)
}

/** Thin `{id, name}` collection reference on the image-membership map. */
export interface ApiImageCollectionRef {
  id: number
  name: string
}

/**
 * Bulk sibling of `fetchImageCollections`: `{image_id: [{id, name}]}`
 * covering every membership where both the collection and the image are
 * caller-visible. Backs the Manage images Collections column, which fetches
 * it lazily while the column is enabled. 404 when collections are
 * dark-launched off.
 */
export function fetchImageCollectionsMap(
  init?: RequestInit,
): Promise<Record<number, ApiImageCollectionRef[]>> {
  return request(`/images/collections-map`, init)
}

export interface CollectionSlotInput {
  id?: number
  image_id: number
  marker_id?: number
  viewport_state?: SlotViewport | null
  label?: string | null
}

export interface CollectionSources {
  slots?: CollectionSlotInput[]
  marker_ids?: number[]
  source_board_id?: number
}

export interface ApiCollectionMember extends ApiImage {
  slot?: CollectionSlot | null
}

export function createCollection(
  body: CollectionSources & {
    name: string
    description?: string | null
    type: ApiCollectionType
    visibility: ApiCollectionVisibility
    category_id?: number
    image_ids?: number[]
    program_ids?: number[]
    group_ids?: number[]
  },
  adminAccess?: boolean,
): Promise<ApiCollection> {
  return request(`/collections${adminAccessQuery(adminAccess)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** `type` is immutable after creation (422) and therefore not accepted here. */
export function updateCollection(
  id: number,
  body: {
    name?: string
    description?: string | null
    visibility?: ApiCollectionVisibility
    program_ids?: number[]
    group_ids?: number[]
    hidden?: boolean
    /** Pinned cover member; `null` restores the first-member fallback. */
    cover_image_id?: number | null
    /** Explicit "no cover" pick — clears any pin when `true`. */
    cover_blank?: boolean
    custom_cover?: string
    version: number
  },
  adminAccess?: boolean,
): Promise<ApiCollection> {
  return request(`/collections/${id}${adminAccessQuery(adminAccess)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function deleteCollection(id: number, adminAccess?: boolean): Promise<void> {
  return request(`/collections/${id}${adminAccessQuery(adminAccess)}`, { method: 'DELETE' })
}

/** Replaces the whole ordered member list (add / remove / reorder in one call). */
export function replaceCollectionImages(
  id: number,
  body: CollectionSources & { image_ids?: number[]; version: number },
  adminAccess?: boolean,
): Promise<ApiCollection> {
  return request(`/collections/${id}/images${adminAccessQuery(adminAccess)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export function saveCollectionViewport(
  id: number,
  body: {
    viewport_state: Record<string, unknown>
    slot_viewports?: Record<string, SlotViewport | null>
    version: number
  },
  adminAccess?: boolean,
): Promise<ApiCollection> {
  return request(`/collections/${id}/viewport${adminAccessQuery(adminAccess)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

/**
 * Preflight for the delete-collection confirmation (#2096): homed images go
 * to the recycle bin, linked members die with the collection, and
 * `linked_elsewhere` names the other collections that link the homed images.
 */
export interface CollectionDeleteImpact {
  homed_count: number
  linked_count: number
  linked_elsewhere: LinkedElsewhereImage[]
}

export function fetchCollectionDeleteImpact(id: number): Promise<CollectionDeleteImpact> {
  return request(`/collections/${id}/delete-impact`)
}

/**
 * Which of a collection's homed images other collections link (#2095) —
 * the standalone lookup behind the convert/delete linked-elsewhere
 * warnings. #2101 consumes it for the homed-image delete confirmation and
 * the convert-to-personal warning. Linking collections the caller may view
 * are named; the rest fold into each entry's `hidden_count`.
 */
export function fetchLinkedElsewhere(id: number): Promise<{ images: LinkedElsewhereImage[] }> {
  return request(`/collections/${id}/linked-elsewhere`)
}

/**
 * Convert a leaf category into a sequence collection holding its images
 * (epic #2091 decision 24's escape hatch, #2096). 422 `category_not_convertible`
 * for root-level categories, sub-categories, filed collections, or in-flight
 * writes. Admin/instructor only.
 */
export function convertCategoryToCollection(categoryId: number): Promise<ApiCollection> {
  return request(`/categories/${categoryId}/convert-to-collection`, { method: 'POST' })
}

/** Preflight for the convert-to-category confirmation (#2096). */
export interface ConvertToCategoryImpact {
  /** Linked members dropped from the collection by the conversion. */
  linked_members: { image_id: number; image_name: string }[]
  saved_view_count: number
  label_count: number
  linked_elsewhere: LinkedElsewhereImage[]
}

export function fetchConvertToCategoryImpact(id: number): Promise<ConvertToCategoryImpact> {
  return request(`/collections/${id}/convert-to-category-impact`)
}

export interface ConvertToCategoryResult {
  category: ApiCategory
  dropped_members: { image_id: number; image_name: string }[]
  discarded_saved_views: number
  discarded_labels: number
}

/**
 * Convert a sequence collection back into a category (#2096, epic #2091
 * decision 23): homed images refile into the new category, linked members
 * are dropped. `parent_category_id` omitted reuses the collection's filed
 * location; explicit `null` files at the Browse root. 422
 * `collection_not_convertible` / `collection_holds_images` on the guarded
 * cases.
 */
export function convertCollectionToCategory(
  id: number,
  body: { parent_category_id?: number | null },
): Promise<ConvertToCategoryResult> {
  return request(`/collections/${id}/convert-to-category`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/**
 * One row of the one-category duplicates report (#2103, epic #2091
 * decision 15): a sequence course collection whose members are all homed
 * in the same category. `exact_copy` rows can be converted in one step;
 * the count fields describe what differs otherwise.
 */
export interface DuplicatesReportRow {
  collection: { id: number; name: string; category_id: number }
  category: { id: number; label: string; parent_id: number | null }
  member_count: number
  category_image_count: number
  exact_copy: boolean
  extra_in_category: number
  subcategory_count: number
  category_collection_count: number
}

/**
 * The one-category duplicates report (admin/instructor): candidate
 * collections sorted by name. Nothing is converted automatically.
 */
export function fetchCollectionDuplicatesReport(): Promise<DuplicatesReportRow[]> {
  return request('/collections/duplicates-report')
}

/**
 * Absorb the category a collection exactly duplicates (#2103): the images
 * re-home into the collection (member order, saved views and labels are
 * kept), the collection adopts the category's restrictions/Hidden state
 * and re-files where the category sat, and the emptied category is
 * removed. 422 `collection_not_exact_copy` when the pair is not exact.
 */
export function absorbCategoryIntoCollection(
  id: number,
  categoryId: number,
): Promise<ApiCollection> {
  return request(`/collections/${id}/absorb-category`, {
    method: 'POST',
    body: JSON.stringify({ category_id: categoryId }),
  })
}

/**
 * File a collection into a Browse category (#1527): `category_id: null`
 * unfiles it from Browse. Admin/instructor-only — filing is
 * curatorial like moving images/categories, independent of ownership.
 */
export function moveCollection(
  id: number,
  body: { category_id: number | null; version: number },
  adminAccess?: boolean,
): Promise<ApiCollection> {
  return request(`/collections/${id}/move${adminAccessQuery(adminAccess)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/**
 * Reassign *program* ownership (#1531): `program_id` sets the owning program
 * (which clears the user-owner rows) and `null` clears it. Authorization
 * lives on the server: admins may assign any program, instructors only
 * programs they belong to (403); user co-ownership is managed through
 * `replaceCollectionOwners` instead.
 */
export function transferCollection(
  id: number,
  body: { program_id: number | null; version: number },
  adminAccess?: boolean,
): Promise<ApiCollection> {
  return request(`/collections/${id}/transfer${adminAccessQuery(adminAccess)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/**
 * Replace the whole user-owner set (#1531). Targets must be active users
 * (422 otherwise); the result must not orphan the collection — at least one
 * owner row or a program owner is required. Admin / owning-instructor only.
 */
export function replaceCollectionOwners(
  id: number,
  body: { user_ids: number[]; version: number },
  adminAccess?: boolean,
): Promise<ApiCollection> {
  return request(`/collections/${id}/owners${adminAccessQuery(adminAccess)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

/**
 * Bulk-update curatorial fields on collections (#1578): `category_id`
 * refiles every listed collection (`null` = unfile from Browse) and `hidden`
 * hides/shows for students. Admin/instructor only — filing and hiding are
 * curatorial, independent of ownership. Scope fields (`visibility`,
 * `program_ids`, `group_ids`) are not bulk-editable. Returns the updated
 * summaries in request order; rows that actually change get `version + 1`.
 */
export function bulkUpdateCollections(
  body: {
    collection_ids: number[]
    category_id?: number | null
    hidden?: boolean
  },
  adminAccess?: boolean,
): Promise<ApiCollectionSummary[]> {
  return request(`/collections/bulk${adminAccessQuery(adminAccess)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

/**
 * Bulk-delete collections (#1578). Authority is per-collection (every id
 * must be viewable and pass the single-delete rule), so owners can use it
 * at scale; the whole call is atomic — one failure deletes nothing.
 */
export function bulkDeleteCollections(
  body: { collection_ids: number[] },
  adminAccess?: boolean,
): Promise<void> {
  return request(`/collections/bulk${adminAccessQuery(adminAccess)}`, {
    method: 'DELETE',
    body: JSON.stringify(body),
  })
}

/**
 * Extract the authoritative current collection from a 409 stale-version
 * ApiError (the backend puts the fresh `CollectionOut` in `detail`).
 */
export function collectionConflictCurrent(err: unknown): ApiCollection | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null
  const detail = err.data
  return isRecord(detail) &&
    typeof detail.id === 'number' &&
    typeof detail.version === 'number' &&
    typeof detail.name === 'string' &&
    Array.isArray(detail.images) &&
    isRecord(detail.permissions)
    ? (detail as unknown as ApiCollection)
    : null
}

// ── OIDC ────────────────────────────────────────────────

export interface OidcStatus {
  enabled: boolean
}

export function fetchOidcEnabled(): Promise<OidcStatus> {
  return request('/auth/oidc/enabled')
}

/**
 * Return the full URL the browser should navigate to in order to start the
 * OIDC login flow.  This is a backend redirect endpoint, not a JSON API.
 */
export function getOidcLoginUrl(): string {
  return `${BASE}/api/auth/oidc/login`
}

// ── Users ────────────────────────────────────────────────

export function fetchUsers(role?: string): Promise<ApiUser[]> {
  const query = role ? `?role=${encodeURIComponent(role)}` : ''
  return request(`/users/${query}`)
}

export interface UserListParams {
  role?: string
  /** OR-filter: users belonging to any of these programs. */
  programIds?: number[]
  q?: string
  page?: number
  pageSize?: number
}

export interface PaginatedUsers {
  items: ApiUser[]
  /** Total matching users before pagination (from the X-Total-Count header). */
  total: number
}

/**
 * Server-side filtered/paginated user listing for the membership picker.
 * Reads the `X-Total-Count` header to drive page controls; falls back to the
 * returned item count when the header is absent (e.g. unpaginated response).
 */
export async function fetchUsersPaged(params: UserListParams): Promise<PaginatedUsers> {
  const qs = new URLSearchParams()
  if (params.role) qs.set('role', params.role)
  for (const id of params.programIds ?? []) qs.append('program_id', String(id))
  if (params.q && params.q.trim()) qs.set('q', params.q.trim())
  if (params.page != null) qs.set('page', String(params.page))
  if (params.pageSize != null) qs.set('page_size', String(params.pageSize))
  const query = qs.toString()
  const res = await fetch(`${BASE}/api/users/${query ? `?${query}` : ''}`, {
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    const parsed = parseError(text)
    throw new ApiError(res.status, parsed.message, parsed.data)
  }
  const items = (await res.json()) as ApiUser[]
  const header = res.headers.get('X-Total-Count')
  const total = header != null ? Number(header) : items.length
  return { items, total }
}

export interface LoginResponse {
  access_token: string
  token_type: string
  user: ApiUser
}

export function loginUser(email: string, password: string): Promise<LoginResponse> {
  return request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

export function toUser(u: ApiUser): User {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role as Role,
    active: u.active,
    has_local_password: u.has_local_password ?? false,
    oidc_linked: u.oidc_linked ?? false,
    must_change_password: u.must_change_password ?? false,
    program_ids: u.program_ids ?? [],
    program_names: u.program_names ?? [],
    group_ids: u.group_ids ?? [],
    group_names: u.group_names ?? [],
    lastAccess: u.last_access,
    metadataExtra: u.metadata_extra,
  }
}

export function fetchCurrentUser(): Promise<ApiUser> {
  return request('/auth/me')
}

export function redeemPasswordSetup(token: string, password: string): Promise<LoginResponse> {
  return request('/auth/password-setup', {
    method: 'POST',
    body: JSON.stringify({ token, password }),
  })
}

export function changePassword(current: string, newPassword: string): Promise<void> {
  return request('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ current_password: current, new_password: newPassword }),
  })
}

export function createUser(body: {
  name: string
  email: string
  role: string
  password?: string
  must_change_password?: boolean
  active?: boolean
  program_ids?: number[]
}): Promise<ApiUser> {
  return request('/users/', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function updateUser(
  id: number,
  body: {
    name?: string
    email?: string
    role?: string
    active?: boolean
    password?: string | null
    must_change_password?: boolean
    program_ids?: number[]
    /** Epic #2091 decision 21 — ownership target when the edit strands
     *  collections that hold images (409 `reassign_required` without it). */
    reassign_to_user_id?: number
  },
): Promise<ApiUser> {
  return request(`/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function deleteUser(id: number, reassignToUserId?: number): Promise<void> {
  const qs = reassignToUserId != null ? `?reassign_to_user_id=${reassignToUserId}` : ''
  return request(`/users/${id}${qs}`, { method: 'DELETE' })
}

export interface PasswordSetupLink {
  setup_token: string
  expires_at: string
}

export function mintPasswordSetupLink(id: number): Promise<PasswordSetupLink> {
  return request(`/users/${id}/password-setup-link`, { method: 'POST' })
}

export function bulkUpdateUserProgram(
  body: {
    user_ids: number[]
    program_ids: number[]
  },
  init?: RequestInit,
): Promise<ApiUser[]> {
  return request('/users/bulk/program', {
    ...init,
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function bulkUpdateUserRole(
  body: { user_ids: number[]; role: string; reassign_to_user_id?: number },
  init?: RequestInit,
): Promise<ApiUser[]> {
  return request('/users/bulk/role', {
    ...init,
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function bulkUpdateUserActive(
  body: { user_ids: number[]; active: boolean; reassign_to_user_id?: number },
  init?: RequestInit,
): Promise<ApiUser[]> {
  return request('/users/bulk/active', {
    ...init,
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function bulkDeleteUsers(body: {
  user_ids: number[]
  reassign_to_user_id?: number
}): Promise<void> {
  return request('/users/bulk', {
    method: 'DELETE',
    body: JSON.stringify(body),
  })
}

// ── Programs ────────────────────────────────────────────

export function fetchPrograms(): Promise<ApiProgram[]> {
  return request('/programs/')
}

export function createProgram(body: {
  name: string
  oidc_group?: string | null
}): Promise<ApiProgram> {
  return request('/programs/', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function updateProgram(
  id: number,
  body: { name?: string; oidc_group?: string | null },
): Promise<ApiProgram> {
  return request(`/programs/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function deleteProgram(id: number, reassignToUserId?: number): Promise<void> {
  const qs = reassignToUserId != null ? `?reassign_to_user_id=${reassignToUserId}` : ''
  return request(`/programs/${id}${qs}`, { method: 'DELETE' })
}

// ── Groups ──────────────────────────────────────────────

export function fetchGroups(): Promise<ApiGroup[]> {
  return request('/groups/')
}

export function createGroup(body: {
  name: string
  description?: string | null
}): Promise<ApiGroup> {
  return request('/groups/', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function updateGroup(
  id: number,
  body: { name?: string; description?: string | null },
): Promise<ApiGroup> {
  return request(`/groups/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function deleteGroup(id: number): Promise<void> {
  return request(`/groups/${id}`, { method: 'DELETE' })
}

export function fetchGroupMembers(groupId: number): Promise<ApiGroupMember[]> {
  return request(`/groups/${groupId}/members`)
}

export function addGroupMember(groupId: number, userId: number): Promise<ApiGroup> {
  return request(`/groups/${groupId}/members/${userId}`, { method: 'POST' })
}

export function removeGroupMember(groupId: number, userId: number): Promise<ApiGroup> {
  return request(`/groups/${groupId}/members/${userId}`, {
    method: 'DELETE',
  })
}

export function fetchGroupInstructors(groupId: number): Promise<ApiGroupMember[]> {
  return request(`/groups/${groupId}/instructors`)
}

export function addGroupInstructor(groupId: number, userId: number): Promise<ApiGroup> {
  return request(`/groups/${groupId}/instructors/${userId}`, {
    method: 'POST',
  })
}

export function removeGroupInstructor(groupId: number, userId: number): Promise<ApiGroup> {
  return request(`/groups/${groupId}/instructors/${userId}`, {
    method: 'DELETE',
  })
}

export function addGroupMembersBulk(groupId: number, userIds: number[]): Promise<ApiGroup> {
  return request(`/groups/${groupId}/members/bulk`, {
    method: 'POST',
    body: JSON.stringify({ user_ids: userIds }),
  })
}

export function removeGroupMembersBulk(groupId: number, userIds: number[]): Promise<ApiGroup> {
  return request(`/groups/${groupId}/members/bulk`, {
    method: 'DELETE',
    body: JSON.stringify({ user_ids: userIds }),
  })
}

export function addGroupInstructorsBulk(groupId: number, userIds: number[]): Promise<ApiGroup> {
  return request(`/groups/${groupId}/instructors/bulk`, {
    method: 'POST',
    body: JSON.stringify({ user_ids: userIds }),
  })
}

export function removeGroupInstructorsBulk(groupId: number, userIds: number[]): Promise<ApiGroup> {
  return request(`/groups/${groupId}/instructors/bulk`, {
    method: 'DELETE',
    body: JSON.stringify({ user_ids: userIds }),
  })
}

// ── Announcement ────────────────────────────────────────

// ── Announcements (epic #1832) ───────────────────────────

export type AnnouncementKind =
  'notice' | 'event' | 'reminder' | 'celebration' | 'release' | 'warning'
export type AnnouncementAudience =
  'everyone' | 'staff' | 'admins' | 'instructors' | 'staff_only' | 'targeted'
export type AnnouncementStatus = 'draft' | 'scheduled' | 'live' | 'expired'
export type AnnouncementScope = 'inbox' | 'mine'

export interface ApiAnnouncement {
  id: number
  title: string
  message: string
  kind: AnnouncementKind
  icon: string
  severity: 'info' | 'success' | 'warning' | 'error'
  audience: AnnouncementAudience
  author_id: number | null
  author_name: string
  author_role?: string | null
  program_ids: number[]
  program_names: string[]
  group_ids: number[]
  group_names: string[]
  publish_at: string | null
  expires_at: string | null
  notified_at: string | null
  pinned: boolean
  banner: boolean
  status: AnnouncementStatus
  seen: boolean
  reactions: Record<string, number>
  my_reactions: string[]
  media_tokens: Record<string, string>
  can_edit: boolean
  /** Present only for admin/instructor/staff viewers (counts, never identities). */
  seen_count?: number | null
  audience_size?: number | null
  created_at: string
  updated_at: string
}

export interface ApiAnnouncementBroadcast {
  id: number
  title: string
  message: string
  kind: AnnouncementKind
  icon: string
  severity: string
  publish_at: string | null
  expires_at: string | null
  updated_at: string
  /** Stateless `/api/media/{id}` tokens so the login banner can render media. */
  media_tokens: Record<string, string>
}

export interface AnnouncementInput {
  title: string
  message: string
  kind: AnnouncementKind
  audience: AnnouncementAudience
  program_ids: number[]
  group_ids: number[]
  /** ISO timestamp; `null` publishes now (unless `draft`). */
  publish_at: string | null
  expires_at: string | null
  draft: boolean
  pinned: boolean
  banner: boolean
}

export interface AnnouncementUpdateInput extends Partial<AnnouncementInput> {
  clear_expires_at?: boolean
  /** Re-surface the post to readers (resets their seen state). */
  notify_again?: boolean
}

export interface ApiReactions {
  reactions: Record<string, number>
  my_reactions: string[]
}

export interface ApiMediaUpload {
  id: number
  url: string
  tokenized_url: string
  content_type: string
  size_bytes: number
  original_name: string
}

export function fetchAnnouncements(scope: AnnouncementScope = 'inbox'): Promise<ApiAnnouncement[]> {
  return request(`/announcements/?scope=${scope}`)
}

/** Public (unauthenticated) banner posts for the login screen. */
export function fetchAnnouncementBroadcast(): Promise<ApiAnnouncementBroadcast[]> {
  return request('/announcements/broadcast')
}

export function createAnnouncement(body: AnnouncementInput): Promise<ApiAnnouncement> {
  return request('/announcements/', { method: 'POST', body: JSON.stringify(body) })
}

export function updateAnnouncement(
  id: number,
  body: AnnouncementUpdateInput,
): Promise<ApiAnnouncement> {
  return request(`/announcements/${id}`, { method: 'PATCH', body: JSON.stringify(body) })
}

export function deleteAnnouncement(id: number): Promise<void> {
  return request(`/announcements/${id}`, { method: 'DELETE' })
}

export function markAnnouncementSeen(id: number): Promise<void> {
  return request(`/announcements/${id}/seen`, { method: 'PUT' })
}

export function addAnnouncementReaction(id: number, emoji: string): Promise<ApiReactions> {
  return request(`/announcements/${id}/reactions/${encodeURIComponent(emoji)}`, { method: 'PUT' })
}

export function removeAnnouncementReaction(id: number, emoji: string): Promise<ApiReactions> {
  return request(`/announcements/${id}/reactions/${encodeURIComponent(emoji)}`, {
    method: 'DELETE',
  })
}

/** Upload an announcement image/video; the body is multipart so no JSON content type. */
export function uploadMedia(file: File): Promise<ApiMediaUpload> {
  const form = new FormData()
  form.append('file', file)
  return request('/media/', { method: 'POST', body: form })
}

// ── Source Images ───────────────────────────────────────

export interface ApiSourceImage {
  id: number
  original_filename: string
  status: string
  progress: number
  error_message: string | null
  status_message: string | null
  name: string | null
  category_id: number | null
  copyright: string | null
  description: string | null
  /** Staff-only; null for students (scrubbed server-side). */
  instructor_note?: string | null
  active: boolean
  image_id: number | null
  file_size: number | null
  source_checksum: string | null
  tile_settings_hash: string | null
  tiles_generated_at: string | null
  tile_cache_status: 'current' | 'missing' | 'stale' | 'failed'
  created_at: string
  updated_at: string
}

export async function uploadSourceImage(
  file: File,
  name?: string,
  categoryId?: number | null,
  copyright?: string,
  description?: string,
  instructorNote?: string,
  active?: boolean,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
  /** Collection homes (epic #2091): home the processed image in this
   *  collection. Mutually exclusive with a non-null `categoryId`. */
  homeCollectionId?: number | null,
): Promise<ApiSourceImage> {
  const form = new FormData()
  form.append('file', file)
  if (name) form.append('name', name)
  if (categoryId != null) form.append('category_id', String(categoryId))
  if (homeCollectionId != null) form.append('home_collection_id', String(homeCollectionId))
  if (copyright) form.append('copyright', copyright)
  if (description) form.append('description', description)
  if (instructorNote) form.append('instructor_note', instructorNote)
  if (active !== undefined) form.append('active', String(active))

  // Use XMLHttpRequest for upload progress reporting (essential for large TIFFs)
  return new Promise<ApiSourceImage>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${BASE}/api/source-images/upload`)

    const hdrs = authHeaders()
    for (const [k, v] of Object.entries(hdrs)) {
      xhr.setRequestHeader(k, v)
    }

    if (onProgress) {
      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) {
          onProgress(e.loaded / e.total)
        }
      })
    }

    xhr.addEventListener('load', () => {
      try {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(JSON.parse(xhr.responseText) as ApiSourceImage)
        } else {
          const parsed = parseError(xhr.responseText || xhr.statusText)
          reject(
            new ApiError(xhr.status, parsed.message, parsed.data, {
              method: 'POST',
              path: '/source-images/upload',
              requestId: xhr.getResponseHeader('X-Request-ID'),
            }),
          )
        }
      } catch (e) {
        reject(e instanceof Error ? e : new Error('Failed to parse upload response'))
      }
    })

    xhr.addEventListener('error', () => {
      reject(
        new ApiTransportError('Network error', { method: 'POST', path: '/source-images/upload' }),
      )
    })

    xhr.addEventListener('abort', () => {
      reject(new DOMException('Upload aborted', 'AbortError'))
    })

    if (signal) {
      if (signal.aborted) {
        reject(new DOMException('Upload aborted', 'AbortError'))
        return
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }

    xhr.send(form)
  })
}

export function fetchSourceImage(id: number): Promise<ApiSourceImage> {
  return request(`/source-images/${id}`)
}

/** List source images (newest first), optionally narrowed by status. */
export function listSourceImages(
  opts: { status?: string; limit?: number } = {},
): Promise<ApiSourceImage[]> {
  const params = new URLSearchParams()
  if (opts.status !== undefined) params.set('status', opts.status)
  if (opts.limit !== undefined) params.set('limit', String(opts.limit))
  const query = params.toString()
  return request(`/source-images/${query ? `?${query}` : ''}`)
}

export async function replaceImage(
  imageId: number,
  file: File,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
  metadata?: {
    name?: string
    category_id?: number | null
    copyright?: string
    description?: string
    instructor_note?: string
    active?: boolean
    metadata_extra?: Record<string, unknown>
  },
): Promise<ApiSourceImage> {
  const form = new FormData()
  form.append('file', file)
  if (metadata) {
    if (metadata.name !== undefined) form.append('name', metadata.name)
    if (metadata.category_id !== undefined)
      form.append('category_id', metadata.category_id === null ? '' : String(metadata.category_id))
    if (metadata.copyright !== undefined) form.append('copyright', metadata.copyright)
    if (metadata.description !== undefined) form.append('description', metadata.description)
    if (metadata.instructor_note !== undefined)
      form.append('instructor_note', metadata.instructor_note)
    if (metadata.active !== undefined) form.append('active', String(metadata.active))
    if (metadata.metadata_extra !== undefined)
      form.append('metadata_extra', JSON.stringify(metadata.metadata_extra))
  }

  return new Promise<ApiSourceImage>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${BASE}/api/images/${imageId}/replace`)

    const hdrs = authHeaders()
    for (const [k, v] of Object.entries(hdrs)) {
      xhr.setRequestHeader(k, v)
    }

    if (onProgress) {
      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) {
          onProgress(e.loaded / e.total)
        }
      })
    }

    xhr.addEventListener('load', () => {
      try {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(JSON.parse(xhr.responseText) as ApiSourceImage)
        } else {
          const parsed = parseError(xhr.responseText || xhr.statusText)
          reject(
            new ApiError(xhr.status, parsed.message, parsed.data, {
              method: 'POST',
              path: `/images/${imageId}/replace`,
              requestId: xhr.getResponseHeader('X-Request-ID'),
            }),
          )
        }
      } catch (e) {
        reject(e instanceof Error ? e : new Error('Failed to parse replace response'))
      }
    })

    xhr.addEventListener('error', () => {
      reject(
        new ApiTransportError('Network error', {
          method: 'POST',
          path: `/images/${imageId}/replace`,
        }),
      )
    })

    xhr.addEventListener('abort', () => {
      reject(new DOMException('Upload aborted', 'AbortError'))
    })

    if (signal) {
      if (signal.aborted) {
        reject(new DOMException('Upload aborted', 'AbortError'))
        return
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }

    xhr.send(form)
  })
}

// ── Bulk Import ────────────────────────────────────────

export interface ApiBulkImportJob {
  id: number
  status: string
  category_id: number | null
  /** Batch destination collection (epic #2091); mutually exclusive with
   *  `category_id`. Absent on payloads from an older API. */
  home_collection_id?: number | null
  total_count: number
  completed_count: number
  failed_count: number
  errors: Array<{ filename: string; error: string }> | null
  created_at: string
  updated_at: string
}

export async function bulkImportImages(
  files: File[],
  categoryId: number | null,
  copyright?: string,
  description?: string,
  instructorNote?: string,
  active?: boolean,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
  /** Collection homes (epic #2091): home every imported image in this
   *  collection. Mutually exclusive with a non-null `categoryId`. */
  homeCollectionId?: number | null,
): Promise<ApiBulkImportJob> {
  const form = new FormData()
  for (const file of files) {
    form.append('files', file)
  }
  if (categoryId != null) form.append('category_id', String(categoryId))
  if (homeCollectionId != null) form.append('home_collection_id', String(homeCollectionId))
  if (copyright) form.append('copyright', copyright)
  if (description) form.append('description', description)
  if (instructorNote) form.append('instructor_note', instructorNote)
  if (active !== undefined) form.append('active', String(active))

  return new Promise<ApiBulkImportJob>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${BASE}/api/admin/bulk-import/`)

    const hdrs = authHeaders()
    for (const [k, v] of Object.entries(hdrs)) {
      xhr.setRequestHeader(k, v)
    }

    if (onProgress) {
      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) {
          onProgress(e.loaded / e.total)
        }
      })
    }

    xhr.addEventListener('load', () => {
      try {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(JSON.parse(xhr.responseText) as ApiBulkImportJob)
        } else {
          const parsed = parseError(xhr.responseText || xhr.statusText)
          reject(
            new ApiError(xhr.status, parsed.message, parsed.data, {
              method: 'POST',
              path: '/admin/bulk-import/',
              requestId: xhr.getResponseHeader('X-Request-ID'),
            }),
          )
        }
      } catch (e) {
        reject(e instanceof Error ? e : new Error('Failed to parse bulk import response'))
      }
    })

    xhr.addEventListener('error', () => {
      reject(
        new ApiTransportError('Network error', { method: 'POST', path: '/admin/bulk-import/' }),
      )
    })

    xhr.addEventListener('abort', () => {
      reject(new DOMException('Upload aborted', 'AbortError'))
    })

    if (signal) {
      if (signal.aborted) {
        reject(new DOMException('Upload aborted', 'AbortError'))
        return
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }

    xhr.send(form)
  })
}

export function fetchBulkImportJob(jobId: number): Promise<ApiBulkImportJob> {
  return request(`/admin/bulk-import/${jobId}`)
}

// ── Issues ──────────────────────────────────────────────

export interface ReportIssueResponse {
  destination: string
  tracking_url: string | null
  issue_url: string | null
}

export interface ReportIssueBody {
  description: string
  page_url: string
  feedback_type: 'problem_or_issue' | 'comment_or_suggestion'
  frontend_version?: string
}

export function reportIssue(body: ReportIssueBody): Promise<ReportIssueResponse> {
  return request('/issues/report', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

// ── Background Admin Tasks ──────────────────────────────

export interface AdminTask {
  id: number
  task_type: string
  status: string
  progress: number
  log: string
  original_filename?: string | null
  result_filename: string | null
  error_message: string | null
  created_by: number | null
  created_at: string | null
  updated_at: string | null
}

export interface FilesImportArchive {
  archive_task_id: number
  original_filename: string | null
  size_bytes: number
  created_at: string | null
  last_status: string
}

export interface FilesImportArchiveDeleteResponse {
  archive_task_id: number
  deleted: boolean
  path: string
}

export interface BackupSnapshotSummary {
  name: string
  blob_name: string
  size: number
  created_at: string | null
}

export interface BackupSnapshotManifestEntry {
  size: number
  sha256: string
}

export interface BackupSnapshotManifest {
  snapshot_name: string
  created_at: string | null
  files: Record<string, BackupSnapshotManifestEntry>
  [key: string]: unknown
}

export function startDbExport(): Promise<AdminTask> {
  return request('/admin/tasks/db-export', { method: 'POST' })
}

export async function startDbImport(file: File): Promise<AdminTask> {
  const form = new FormData()
  form.append('file', file)
  const res = await fetch(`${BASE}/api/admin/tasks/db-import`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    const parsed = parseError(text)
    throw new ApiError(res.status, parsed.message, parsed.data, {
      method: 'POST',
      path: '/admin/tasks/db-import',
      requestId: res.headers.get('X-Request-ID'),
    })
  }
  return res.json() as Promise<AdminTask>
}

export function startFilesExport(): Promise<AdminTask> {
  return request('/admin/tasks/files-export', { method: 'POST' })
}

export function fetchFilesImportArchives(): Promise<FilesImportArchive[]> {
  return request('/admin/tasks/files-import/archives')
}

/** Active retention policy for retained import archives (0 = disabled). */
export interface FilesImportArchiveRetentionPolicy {
  retention_count: number
  retention_days: number
}

export function fetchFilesImportArchiveRetention(): Promise<FilesImportArchiveRetentionPolicy> {
  return request('/admin/tasks/files-import/archive-retention')
}

export interface RebuildTilesRequest {
  scope: 'missing' | 'stale' | 'missing_stale' | 'all'
  image_ids?: number[] | null
}

export function startRebuildTiles(
  body: RebuildTilesRequest = { scope: 'missing_stale' },
): Promise<AdminTask> {
  return request('/admin/tasks/rebuild-tiles', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function rerunFilesImportArchive(archiveTaskId: number): Promise<AdminTask> {
  return request('/admin/tasks/files-import/rerun', {
    method: 'POST',
    body: JSON.stringify({ archive_task_id: archiveTaskId }),
  })
}

export function deleteFilesImportArchive(
  archiveTaskId: number,
): Promise<FilesImportArchiveDeleteResponse> {
  return request(`/admin/tasks/files-import/archives/${archiveTaskId}`, {
    method: 'DELETE',
  })
}

export interface ExportArchive {
  task_id: number
  task_type: string
  artifact_role: 'result'
  filename: string
  size_bytes: number
  status: string
  created_at: string | null
  updated_at: string | null
  purgeable: boolean
}

export interface ExportArchivesResponse {
  archives: ExportArchive[]
  total_size_bytes: number
}

export function listExportArchives(): Promise<ExportArchivesResponse> {
  return request('/admin/tasks/backup-archives')
}

export function purgeExportArchive(
  taskId: number,
  artifactRole: 'result',
): Promise<{ deleted: boolean; task_id: number; artifact_role: string; size_bytes: number }> {
  return request(`/admin/tasks/backup-archives/${taskId}/${artifactRole}`, { method: 'DELETE' })
}

export function listBackupSnapshots(): Promise<BackupSnapshotSummary[]> {
  return request('/admin/backups/snapshots')
}

export function fetchBackupSnapshotManifest(snapshotName: string): Promise<BackupSnapshotManifest> {
  return request(`/admin/backups/snapshots/${encodeURIComponent(snapshotName)}/manifest`)
}

export function startFileRestore(body: {
  snapshot_name: string
  member_path: string
}): Promise<AdminTask> {
  return request('/admin/tasks/file-restore', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/**
 * Create a filesystem-import task in ``uploading`` status.
 *
 * This is step 1 of a two-step flow: init → upload.  The returned task
 * should be added to the active-task list and polled immediately so the
 * user sees the "Uploading" state.  Step 2 is {@link uploadTaskFile}.
 */
export function initFilesImport(filename: string): Promise<AdminTask> {
  return request(`/admin/tasks/files-import?filename=${encodeURIComponent(filename)}`, {
    method: 'POST',
  })
}

const UPLOAD_CHUNK_SIZE = 10 * 1024 * 1024 // 10 MiB
const UPLOAD_MAX_RETRIES = 3
const UPLOAD_MAX_RESYNCS = 5
const UPLOAD_RETRY_BASE_MS = 1000

function isRetryableUploadStatus(status: number): boolean {
  return (status >= 500 && status !== 507) || status === 408 || status === 429
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function uploadChunk(
  taskId: number,
  file: File,
  offset: number,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<{ bytes_received: number; status: string }> {
  return new Promise<{ bytes_received: number; status: string }>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload aborted', 'AbortError'))
      return
    }

    const end = Math.min(offset + UPLOAD_CHUNK_SIZE, file.size)
    const chunk = file.slice(offset, end, 'application/octet-stream')
    const xhr = new XMLHttpRequest()
    xhr.open('PATCH', `${BASE}/api/admin/tasks/${taskId}/upload`)
    xhr.setRequestHeader('Upload-Offset', String(offset))
    xhr.setRequestHeader('Upload-Length', String(file.size))
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    const hdrs = authHeaders()
    for (const [k, v] of Object.entries(hdrs)) {
      xhr.setRequestHeader(k, v)
    }

    if (onProgress) {
      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) {
          onProgress((offset + e.loaded) / file.size)
        }
      })
    }

    const onAbort = () => xhr.abort()
    if (signal) {
      if (signal.aborted) {
        reject(new DOMException('Upload aborted', 'AbortError'))
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }

    xhr.addEventListener('load', () => {
      signal?.removeEventListener('abort', onAbort)
      if (xhr.status === 409) {
        try {
          const body = JSON.parse(xhr.responseText) as Record<string, unknown>
          const resp = (body?.detail ?? body) as {
            bytes_received: number
            status: string
          }
          reject(
            new ApiError(409, 'Upload offset conflict', resp, {
              method: 'PATCH',
              path: `/admin/tasks/${taskId}/upload`,
              requestId: xhr.getResponseHeader('X-Request-ID'),
            }),
          )
        } catch {
          reject(
            new ApiError(409, 'Upload offset conflict', undefined, {
              method: 'PATCH',
              path: `/admin/tasks/${taskId}/upload`,
              requestId: xhr.getResponseHeader('X-Request-ID'),
            }),
          )
        }
        return
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as { bytes_received: number; status: string })
        } catch (e) {
          reject(e instanceof Error ? e : new Error('Failed to parse upload chunk response'))
        }
      } else {
        const parsed = parseError(xhr.responseText || xhr.statusText)
        reject(
          new ApiError(xhr.status, parsed.message, parsed.data, {
            method: 'PATCH',
            path: `/admin/tasks/${taskId}/upload`,
            requestId: xhr.getResponseHeader('X-Request-ID'),
          }),
        )
      }
    })

    xhr.addEventListener('error', () => {
      signal?.removeEventListener('abort', onAbort)
      reject(
        new ApiTransportError('Network error', {
          method: 'PATCH',
          path: `/admin/tasks/${taskId}/upload`,
        }),
      )
    })

    xhr.addEventListener('abort', () => {
      signal?.removeEventListener('abort', onAbort)
      reject(new DOMException('Upload aborted', 'AbortError'))
    })

    xhr.send(chunk)
  })
}

/**
 * Return the current upload offset for resuming a chunked upload.
 *
 * Useful when a browser tab is reloaded or a network error occurred
 * mid-transfer: the client can ask the server how much of the file it
 * already has before sending the next chunk.
 */
export function getUploadStatus(
  taskId: number,
  signal?: AbortSignal,
): Promise<{ bytes_received: number; status: string }> {
  return request(`/admin/tasks/${taskId}/upload`, { signal })
}

/**
 * Finalize a chunked filesystem-import upload once the client believes all
 * bytes have been received.
 */
export function finalizeUpload(
  taskId: number,
  totalBytes: number,
  signal?: AbortSignal,
): Promise<AdminTask> {
  return request(`/admin/tasks/${taskId}/upload/finalize`, {
    method: 'POST',
    body: JSON.stringify({ total_bytes: totalBytes }),
    signal,
  })
}

/**
 * Small-file fast path: upload the archive in a single raw PUT.
 *
 * Archives that fit in one chunk (<= `UPLOAD_CHUNK_SIZE`) are sent in one
 * request to avoid the extra round-trips of the chunked/resumable path. The
 * backend streams raw bytes directly to the data volume without any multipart
 * /tmp spooling.
 */
function uploadTaskFileRaw(
  taskId: number,
  file: File,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<AdminTask> {
  return new Promise<AdminTask>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', `${BASE}/api/admin/tasks/${taskId}/upload`)

    const hdrs = authHeaders()
    for (const [k, v] of Object.entries(hdrs)) {
      xhr.setRequestHeader(k, v)
    }
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')

    if (onProgress) {
      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) {
          onProgress(e.loaded / e.total)
        }
      })
    }

    xhr.addEventListener('load', () => {
      try {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(JSON.parse(xhr.responseText) as AdminTask)
        } else {
          const parsed = parseError(xhr.responseText || xhr.statusText)
          reject(
            new ApiError(xhr.status, parsed.message, parsed.data, {
              method: 'PUT',
              path: `/admin/tasks/${taskId}/upload`,
              requestId: xhr.getResponseHeader('X-Request-ID'),
            }),
          )
        }
      } catch (e) {
        reject(e instanceof Error ? e : new Error('Failed to parse upload response'))
      }
    })

    xhr.addEventListener('error', () => {
      reject(
        new ApiTransportError('Network error', {
          method: 'PUT',
          path: `/admin/tasks/${taskId}/upload`,
        }),
      )
    })

    xhr.addEventListener('abort', () => {
      reject(new DOMException('Upload aborted', 'AbortError'))
    })

    if (signal) {
      if (signal.aborted) {
        reject(new DOMException('Upload aborted', 'AbortError'))
        return
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }

    xhr.send(file)
  })
}

/**
 * Upload the archive for an ``uploading``-status task using resumable chunks.
 *
 * Archives larger than `UPLOAD_CHUNK_SIZE` are sliced into 10 MiB pieces and
 * sent via `PATCH` requests with `Upload-Offset` and `Upload-Length` headers.
 * Network failures and 5xx responses are retried with a short exponential
 * backoff; 409 offset-conflict responses trigger a resync from the server.
 * Once the reported `bytes_received` equals `file.size`, the client calls
 * `POST .../finalize`.
 *
 * On success the backend transitions the task to ``pending`` and enqueues it.
 *
 * @param onProgress  Called with a fraction (0–1) as each chunk streams.
 */
export function uploadTaskFile(
  taskId: number,
  file: File,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<AdminTask> {
  if (file.size <= UPLOAD_CHUNK_SIZE) {
    return uploadTaskFileRaw(taskId, file, onProgress, signal)
  }

  return new Promise<AdminTask>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload aborted', 'AbortError'))
      return
    }

    let currentOffset = 0
    let consecutiveRetries = 0
    let nonProgressResyncs = 0

    async function resync(): Promise<void> {
      const status = await getUploadStatus(taskId, signal)
      if (status.status !== 'uploading') {
        throw new ApiError(409, `Task is in '${status.status}' state, expected 'uploading'`)
      }
      currentOffset = status.bytes_received
      consecutiveRetries = 0
    }

    function checkStuck(offsetBefore: number, offsetAfter: number): void {
      if (offsetAfter <= offsetBefore) {
        nonProgressResyncs++
      } else {
        nonProgressResyncs = 0
      }
      if (nonProgressResyncs > UPLOAD_MAX_RESYNCS) {
        throw new Error('Upload is stuck: offset is not advancing after multiple resyncs')
      }
    }

    async function uploadChunks(): Promise<void> {
      while (currentOffset < file.size) {
        if (signal?.aborted) {
          throw new DOMException('Upload aborted', 'AbortError')
        }
        try {
          const resp = await uploadChunk(taskId, file, currentOffset, onProgress, signal)
          if (resp.status !== 'uploading') {
            // The backend moved the task out of uploading state unexpectedly.
            throw new ApiError(409, `Task is in '${resp.status}' state, expected 'uploading'`)
          }
          if (resp.bytes_received <= currentOffset) {
            // Server did not accept the chunk (offset conflict). Resync
            // to avoid an infinite loop.
            const previousOffset = currentOffset
            await resync()
            checkStuck(previousOffset, currentOffset)
            continue
          }
          currentOffset = resp.bytes_received
          nonProgressResyncs = 0
          consecutiveRetries = 0
        } catch (err: unknown) {
          if (err instanceof ApiError && err.status === 409) {
            const data =
              isRecord(err.data) && typeof err.data.bytes_received === 'number'
                ? (err.data as { bytes_received: number; status: string })
                : null
            if (data && data.status !== 'uploading') {
              throw new ApiError(409, `Task is in '${data.status}' state, expected 'uploading'`)
            }
            const previousOffset = currentOffset
            currentOffset =
              data?.bytes_received ?? (await getUploadStatus(taskId, signal)).bytes_received
            checkStuck(previousOffset, currentOffset)
            consecutiveRetries = 0
            continue
          }
          if (
            err instanceof TypeError ||
            (err instanceof ApiError && isRetryableUploadStatus(err.status))
          ) {
            consecutiveRetries++
            if (consecutiveRetries > UPLOAD_MAX_RETRIES) throw err
            await sleep(UPLOAD_RETRY_BASE_MS * consecutiveRetries)
            continue
          }
          throw err
        }
      }
    }

    async function run() {
      try {
        await resync()
        await uploadChunks()
      } catch (err: unknown) {
        reject(err)
        return
      }

      try {
        const task = await finalizeUpload(taskId, file.size, signal)
        resolve(task)
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 409) {
          // Finalize reported a size mismatch; resync and try again once.
          try {
            await resync()
            await uploadChunks()
            const task = await finalizeUpload(taskId, file.size, signal)
            resolve(task)
          } catch (finalizeErr: unknown) {
            reject(finalizeErr)
          }
        } else {
          reject(err)
        }
      }
    }

    run()
  })
}

/**
 * Convenience wrapper that runs both init + upload in sequence.
 *
 * @param onInitiated  Called once the task record exists (before the
 *                     upload starts) so the caller can begin polling.
 * @param onUploadProgress  Fraction 0–1 during the upload phase.
 */
export async function startFilesImport(
  file: File,
  onInitiated?: (task: AdminTask) => void,
  onUploadProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<AdminTask> {
  const task = await initFilesImport(file.name)
  if (onInitiated) onInitiated(task)
  return uploadTaskFile(task.id, file, onUploadProgress, signal)
}

export function fetchAdminTasks(): Promise<AdminTask[]> {
  return request('/admin/tasks')
}

export function fetchAdminTask(taskId: number): Promise<AdminTask> {
  return request(`/admin/tasks/${taskId}`)
}

export function cancelAdminTask(taskId: number): Promise<AdminTask> {
  return request(`/admin/tasks/${taskId}/cancel`, { method: 'POST' })
}

// ── Durable jobs (parallel tile rebuilds) ────────────────

export type ApiJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'completed_with_errors'
  | 'failed'
  | 'cancelling'
  | 'cancelled'

export type ApiJobItemStatus =
  'queued' | 'running' | 'completed' | 'skipped' | 'failed' | 'cancelled'

export interface ApiJob {
  id: number
  job_type: string
  status: ApiJobStatus
  progress: number
  total_count: number
  completed_count: number
  failed_count: number
  skipped_count: number
  cancelled_count: number
  queued_count: number
  running_count: number
  error_message: string | null
  metadata_extra?: Record<string, unknown> | null
  requested_by: number | null
  started_at: string | null
  completed_at: string | null
  created_at: string
  updated_at: string
}

export interface ApiJobItem {
  id: number
  job_id: number
  resource_type: string
  resource_id: string | null
  status: ApiJobItemStatus
  attempts: number
  progress: number
  error_message: string | null
  heartbeat_at: string | null
  lease_expires_at: string | null
  retry_not_before: string | null
  arq_job_id: string | null
  metadata_extra?: Record<string, unknown> | null
  started_at: string | null
  completed_at: string | null
  created_at: string
  updated_at: string
}

export interface JobItemsPage {
  items: ApiJobItem[]
  next_after_id: number | null
}

export interface JobRetryResult {
  requeued_count: number
  job: ApiJob
}

/** Whether this deployment accepts parallel tile-rebuild creation. */
export interface RebuildTilesCapability {
  enabled: boolean
  parallelism: number
}

export function listJobs(): Promise<ApiJob[]> {
  return request('/jobs/')
}

export function fetchRebuildTilesCapability(): Promise<RebuildTilesCapability> {
  return request('/jobs/rebuild-tiles')
}

/** Create a durable parallel tile-rebuild job (admin; 409 when disabled/active). */
export function startParallelRebuildTiles(
  body: RebuildTilesRequest = { scope: 'missing_stale' },
): Promise<ApiJob> {
  return request('/jobs/rebuild-tiles', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function fetchJobItems(
  jobId: number,
  opts: { status?: ApiJobItemStatus; afterId?: number; limit?: number } = {},
): Promise<JobItemsPage> {
  const params = new URLSearchParams()
  if (opts.status) params.set('status', opts.status)
  if (opts.afterId !== undefined) params.set('after_id', String(opts.afterId))
  if (opts.limit !== undefined) params.set('limit', String(opts.limit))
  const qs = params.toString()
  return request(`/jobs/${jobId}/items${qs ? `?${qs}` : ''}`)
}

export function cancelJob(jobId: number): Promise<ApiJob> {
  return request(`/jobs/${jobId}/cancel`, { method: 'POST' })
}

export function retryJobItem(jobId: number, itemId: number): Promise<JobRetryResult> {
  return request(`/jobs/${jobId}/items/${itemId}/retry`, { method: 'POST' })
}

export function retryFailedJobItems(jobId: number): Promise<JobRetryResult> {
  return request(`/jobs/${jobId}/retry-failed`, { method: 'POST' })
}

export interface VersionsResponse {
  backend: string
  backup: string
}

/** ``GET /api/features`` — deployment feature flags (docs/collections.md). */
export interface ApiFeatures {
  markers?: boolean
  collections_student_access?: boolean
  collection_domains?: boolean
  collections: boolean
  collections_home_shelf: boolean
  /** Epic #1975 — unified access levels; gates the access *changes* (#1981). */
  access_levels?: boolean
  /** Epic #2091 — collections hold their own images; gates homed-image
   *  destinations in the shared destination picker (#2098). */
  collection_homes?: boolean
  /** Epic #1832 — announcements stream, page and bell for all roles. */
}

export function fetchFeatures(): Promise<ApiFeatures> {
  return request('/features')
}

export interface BoardFilters {
  q?: string
  visibility?: BoardVisibility[]
  /** Standalone Hidden facet (#1982): true keeps only hidden Boards, false
   *  keeps only shown ones, absent is no constraint. */
  hidden?: boolean
  /** Admin opt-in to others' Private items (#1985) — same contract as
   *  `CollectionFilters.admin_access`. `MarkerFilters` inherits it. */
  admin_access?: boolean
  sort?:
    | 'id'
    | 'name'
    | 'description'
    | 'visibility'
    | 'owner'
    | 'marker_count'
    | 'sort_order'
    | 'created_at'
    | 'updated_at'
  order?: 'asc' | 'desc'
  limit?: number
  page?: number
  page_size?: number
}
export interface MarkerFilters extends Omit<BoardFilters, 'visibility' | 'sort' | 'hidden'> {
  board_id?: number
  image_id?: number
  favourite?: boolean
  scope?: MarkerSource
  sort?:
    | 'id'
    | 'title'
    | 'description'
    | 'image_id'
    | 'favourite'
    | 'sort_order'
    | 'created_at'
    | 'updated_at'
}
export interface BoardCreate {
  name: string
  description?: string | null
  visibility?: BoardVisibility
  /** Curatorial hide (#1982) — the backend 403s on the key for callers
   *  without hide authority, so omit it for them (even a no-op false). */
  hidden?: boolean
  program_ids?: number[]
  group_ids?: number[]
}
export interface MarkerCreate extends MarkerView {
  image_id: number
  title: string
  description?: string | null
  favourite?: boolean
  board_assignments: BoardAssignment[]
}
type Versioned = { version: number }
/** `?admin_access=true` / `&admin_access=true` — the #1984 opt-in rides the
 *  query string on every endpoint that honours it (GET, PATCH, PUT, DELETE
 *  alike), so write calls append it rather than touching the body. */
function adminAccessQuery(adminAccess?: boolean, hasQuery = false): string {
  return adminAccess ? `${hasQuery ? '&' : '?'}admin_access=true` : ''
}
function markerQuery(filters: BoardFilters | MarkerFilters): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined) continue
    for (const entry of Array.isArray(value) ? value : [value]) query.append(key, String(entry))
  }
  return query.size ? '?' + query.toString() : ''
}
export function fetchBoards(
  filters: BoardFilters = {},
  init?: RequestInit,
): Promise<ApiBoardSummary[]> {
  return request('/boards' + markerQuery(filters), init)
}
export function fetchBoard(
  id: number,
  init?: RequestInit,
  adminAccess?: boolean,
): Promise<ApiBoard> {
  return request(`/boards/${id}${adminAccessQuery(adminAccess)}`, init)
}
export function fetchMarker(
  id: number,
  init?: RequestInit,
  adminAccess?: boolean,
): Promise<ApiMarker> {
  return request(`/markers/${id}${adminAccessQuery(adminAccess)}`, init)
}
export function createBoard(body: BoardCreate): Promise<ApiBoard> {
  return request('/boards', { method: 'POST', body: JSON.stringify(body) })
}
export interface BoardUpdate extends Partial<BoardCreate> {
  /** Pinned cover member; `null` clears the pin (first-member fallback). */
  cover_marker_id?: number | null
  /** Explicit "no cover" pick — the tile renders the placeholder icon. */
  cover_blank?: boolean
  version?: number
}
export function updateBoard(
  id: number,
  body: BoardUpdate & Versioned,
  adminAccess?: boolean,
): Promise<ApiBoard> {
  return request(`/boards/${id}${adminAccessQuery(adminAccess)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}
export function deleteBoard(id: number, version: number, adminAccess?: boolean): Promise<void> {
  return request(`/boards/${id}${adminAccessQuery(adminAccess)}`, {
    method: 'DELETE',
    headers: { 'If-Match': `"${version}"` },
  })
}
export function reorderBoards(
  items: { board_id: number; version: number }[],
  adminAccess?: boolean,
): Promise<ApiBoard[]> {
  return request(`/boards/order${adminAccessQuery(adminAccess)}`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  })
}
export function replaceBoardOwners(
  id: number,
  body: { user_ids: number[] } & Versioned,
  adminAccess?: boolean,
): Promise<ApiBoard> {
  return request(`/boards/${id}/owners${adminAccessQuery(adminAccess)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}
export function transferBoard(
  id: number,
  body: { program_id: number | null } & Versioned,
  adminAccess?: boolean,
): Promise<ApiBoard> {
  return request(`/boards/${id}/transfer${adminAccessQuery(adminAccess)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}
export function reorderBoardMarkers(
  id: number,
  body: { items: { marker_id: number }[] } & Versioned,
  adminAccess?: boolean,
): Promise<ApiBoard> {
  return request(`/boards/${id}/markers/order${adminAccessQuery(adminAccess)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}
export function removeBoardMarker(
  id: number,
  markerId: number,
  version: number,
  adminAccess?: boolean,
): Promise<ApiBoard> {
  return request(`/boards/${id}/markers/${markerId}${adminAccessQuery(adminAccess)}`, {
    method: 'DELETE',
    headers: { 'If-Match': `"${version}"` },
  })
}
/** Links a Marker to a Board (#2066). `version` is the Board's OCC version.
 *  For a Marker the caller can't edit this writes a saved-Board pointer,
 *  which the server accepts only for Board owners on a favourited Marker. */
export function addBoardMarker(
  boardId: number,
  markerId: number,
  version: number,
  adminAccess?: boolean,
): Promise<ApiBoard> {
  return request(`/boards/${boardId}/markers${adminAccessQuery(adminAccess)}`, {
    method: 'POST',
    body: JSON.stringify({ marker_id: markerId, version }),
  })
}
export function fetchMarkers(
  filters: MarkerFilters = {},
  init?: RequestInit,
): Promise<ApiMarker[]> {
  return request('/markers' + markerQuery(filters), init)
}
export function fetchImageMarkers(imageId: number, init?: RequestInit): Promise<ApiMarker[]> {
  return request(`/images/${imageId}/markers`, init)
}
export function createMarker(body: MarkerCreate, adminAccess?: boolean): Promise<ApiMarker> {
  return request(`/markers${adminAccessQuery(adminAccess)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}
export function favouriteMarker(id: number, adminAccess?: boolean): Promise<ApiMarker> {
  return request(`/markers/${id}/favourite${adminAccessQuery(adminAccess)}`, { method: 'PUT' })
}
export function unfavouriteMarker(id: number, adminAccess?: boolean): Promise<ApiMarker> {
  return request(`/markers/${id}/favourite${adminAccessQuery(adminAccess)}`, {
    method: 'DELETE',
  })
}
/** Per-user star toggle (#2066): unlike the PATCH `favourite` field this is
 *  open to every caller who can view the Marker and carries no OCC. */
export function setMarkerFavourite(
  item: Pick<ApiMarker, 'id'>,
  value: boolean,
  adminAccess?: boolean,
): Promise<ApiMarker> {
  return value ? favouriteMarker(item.id, adminAccess) : unfavouriteMarker(item.id, adminAccess)
}
export function updateMarker(
  id: number,
  body: Partial<Omit<MarkerCreate, 'image_id'>> & Versioned,
  adminAccess?: boolean,
): Promise<ApiMarker> {
  return request(`/markers/${id}${adminAccessQuery(adminAccess)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}
export function deleteMarker(id: number, version: number, adminAccess?: boolean): Promise<void> {
  return request(`/markers/${id}${adminAccessQuery(adminAccess)}`, {
    method: 'DELETE',
    headers: { 'If-Match': `"${version}"` },
  })
}
export function reorderMarkers(
  items: { marker_id: number; version: number }[],
  adminAccess?: boolean,
): Promise<ApiMarker[]> {
  return request(`/markers/order${adminAccessQuery(adminAccess)}`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  })
}
/** Per-image drawer order (#2040): persists `image_sort_order` for the
 *  listed Markers of `imageId` — every item must belong to that image. */
export function reorderImageMarkers(
  imageId: number,
  items: { marker_id: number; version: number }[],
  adminAccess?: boolean,
): Promise<ApiMarker[]> {
  return request(`/images/${imageId}/markers/order${adminAccessQuery(adminAccess)}`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  })
}
export function replaceMarkerOwners(
  id: number,
  body: { user_ids: number[] } & Versioned,
  adminAccess?: boolean,
): Promise<ApiMarker> {
  return request(`/markers/${id}/owners${adminAccessQuery(adminAccess)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}
export type MarkerConflict = Pick<
  ApiMarker,
  | 'id'
  | 'version'
  | 'title'
  | 'description'
  | 'favourite'
  | 'board_ids'
  | 'pointer_board_ids'
  | 'permissions'
>
function isMarkerConflict(value: unknown): value is MarkerConflict {
  return (
    isRecord(value) &&
    typeof value.id === 'number' &&
    typeof value.version === 'number' &&
    typeof value.title === 'string' &&
    (value.description === null || typeof value.description === 'string') &&
    typeof value.favourite === 'boolean' &&
    Array.isArray(value.board_ids) &&
    value.board_ids.every((id: unknown) => typeof id === 'number') &&
    (value.pointer_board_ids === undefined ||
      (Array.isArray(value.pointer_board_ids) &&
        value.pointer_board_ids.every((id: unknown) => typeof id === 'number'))) &&
    isRecord(value.permissions) &&
    typeof value.permissions.can_edit === 'boolean' &&
    typeof value.permissions.can_delete === 'boolean'
  )
}
export function markerConflictCurrent(err: unknown): MarkerConflict | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null
  return isMarkerConflict(err.data) ? err.data : null
}

export function fetchVersions(): Promise<VersionsResponse> {
  return request('/admin/version')
}

// Frontend version is served by the frontend's own nginx at ``/version``
// (outside the ``/api`` proxy prefix), rendered from the ``APP_VERSION``
// env var via ``envsubst`` on the ConfigMap-mounted nginx template at
// container start. See ``charts/frontend/files/default.conf.template``.
//
// We intentionally bypass ``request`` (which prepends ``/api`` and
// attaches auth headers) because this endpoint lives outside the
// backend-proxied path and carries no auth requirement. In dev mode
// (``npm run dev``), Vite's proxy does not forward ``/version`` so the
// fetch will fall through to the dev server's 404 response; callers
// treat the rejection as "frontend: dev" to keep local development
// non-fatal.
export interface FrontendVersionResponse {
  frontend: string
}

export async function fetchFrontendVersion(): Promise<FrontendVersionResponse> {
  if (import.meta.env.MODE === 'development') {
    return { frontend: 'dev' }
  }

  // NB: absolute path, not ``${BASE}/version``. ``BASE`` is
  // ``VITE_API_URL`` (the *backend* base), so if it's ever set to a
  // cross-origin URL (e.g. ``https://api.example.com``) the fetch would
  // hit the backend's origin — which does not serve ``/version`` — and
  // silently fall back to ``"dev"`` even in a managed deploy. This
  // endpoint is served by the frontend's own nginx on the same origin
  // as the SPA regardless of ``VITE_API_URL``.
  const res = await fetch('/version', {
    headers: { Accept: 'application/json' },
  })
  if (!res.ok) {
    throw new Error(`Frontend /version ${res.status}`)
  }
  return res.json() as Promise<FrontendVersionResponse>
}

export async function downloadAdminTaskResult(taskId: number): Promise<void> {
  // The POST mints the short-lived download credential as an HttpOnly
  // cookie scoped to the download path — the token never enters a URL, so
  // it stays out of access logs, trace spans, and browser history. The
  // navigation then performs a native download (no JS buffering).
  await request(`/admin/tasks/${taskId}/download-token`, {
    method: 'POST',
    // Lets the minted cookie be stored when the POST is cross-origin in
    // dev (VITE_API_URL). Note downloads still require a same-site SPA/API
    // pair: the cookie is SameSite=Strict, and browsers will not store a
    // cookie minted in a third-party response at all.
    credentials: 'include',
  })
  window.location.href = `${BASE}/api/admin/tasks/${taskId}/download`
}

// ── Object counting (epic #1661, docs/object-counting.md) ────────────────

export type CountMode = 'cells' | 'nuclei'

export interface ApiCountSelection {
  x: number
  y: number
  width: number
  height: number
}

export interface ApiCountGroup {
  group: number
  count: number
}

export interface ApiCountObject {
  group: number
  centroid: [number, number]
  polygon: [number, number][]
}

export type CountStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'expired'

/** POST ``/api/images/{id}/counts`` -> 202. */
export interface ApiCountJobCreated {
  job_id: string
  status: 'queued'
  queue_position: number | null
}

/** GET ``/api/counts/{id}`` — result contract; result fields only when done. */
export interface ApiCountJob {
  job_id: string
  status: CountStatus
  queue_position: number | null
  mode: CountMode
  selection: ApiCountSelection
  total: number | null
  groups: ApiCountGroup[]
  objects: ApiCountObject[]
  error: string | null
  preview: string | null
}

export function startCount(
  imageId: number,
  mode: CountMode,
  selection: ApiCountSelection,
): Promise<ApiCountJobCreated> {
  return request(`/images/${imageId}/counts`, {
    method: 'POST',
    body: JSON.stringify({ mode, selection }),
  })
}

export function getCount(jobId: string): Promise<ApiCountJob> {
  return request(`/counts/${jobId}`)
}

/**
 * DELETE ``/api/counts/{id}`` -> 204 (idempotent). With ``keepalive: true``
 * this bypasses ``request()`` and fires a raw keepalive ``fetch`` so the
 * cancel still leaves the browser during page unload — ``sendBeacon``
 * cannot carry the Authorization header.
 */
export async function cancelCount(jobId: string, opts?: { keepalive?: boolean }): Promise<void> {
  if (opts?.keepalive) {
    try {
      await fetch(`${BASE}/api/counts/${jobId}`, {
        method: 'DELETE',
        keepalive: true,
        headers: authHeaders(),
      })
    } catch {
      // Best-effort by design: unload must not surface a failure.
    }
    return
  }
  await request(`/counts/${jobId}`, { method: 'DELETE' })
}

// ── Measurement review (Manage → Measurement review) ──────

export type MeasurementFindingStatus = 'pending' | 'approved' | 'rejected' | 'superseded'
export type MeasurementUnit = 'um' | 'nm' | 'mm' | 'cm'
export type MeasurementFindingSortKey =
  'name' | 'category' | 'objective' | 'proposed' | 'confidence'
export type MeasurementFindingSort =
  `${MeasurementFindingSortKey}_${'asc' | 'desc'}` | 'created_desc'

/** Instructor-facing detection tuning (epic #1865); mirrors DetectionTuning. */
export interface DetectionTuning {
  /** 0 → strict (only obvious cells), 1 → permissive (fainter cells). */
  sensitivity: number
  /** Smallest component radius (work-image px) that counts as a cell. */
  min_cell_size: number
  /** Exclude dark purple-stained objects (leukocyte nuclei). */
  exclude_nuclei: boolean
  /** Optional raw detector field overrides, not surfaced in the UI. */
  advanced: Record<string, number> | null
}

export interface MeasurementFindingCategory {
  id: number
  /** Full path from the root, e.g. "Hematology › Blood films". */
  path: string
  count: number
}

export interface ApiMeasurementFinding {
  id: number
  image_id: number
  image_name: string
  image_thumb: string
  category_id: number | null
  /** Full category path, e.g. "Hematology › Blood films"; null when uncategorized. */
  category_path: string | null
  image_width: number | null
  image_height: number | null
  status: MeasurementFindingStatus
  source: string
  /** Pixels per µm in source pixels; `null` when nothing could be measured. */
  proposed_scale: number | null
  proposed_unit: string
  objective: string | null
  confidence: number
  evidence: Record<string, unknown> | null
  detector_version: string
  approved_scale: number | null
  approved_unit: string | null
  /** Objective the approval wrote to `objective_power`; null when it wrote none. */
  approved_objective: string | null
  /** Calibrated px/µm per objective for this camera; null for unknown cameras. */
  objective_scales: Record<string, number> | null
  /** Instructor-tuned detection values saved on the finding; null = defaults. */
  params: DetectionTuning | null
  reviewed_by: number | null
  reviewed_at: string | null
  created_at: string
}

export interface MeasurementFindingsPage {
  items: ApiMeasurementFinding[]
  total: number
}

export interface MeasurementFindingsQuery {
  status?: MeasurementFindingStatus
  categoryId?: number
  minConfidence?: number
  sort?: MeasurementFindingSort
  limit?: number
  offset?: number
}

export function fetchMeasurementFindings(
  query: MeasurementFindingsQuery = {},
): Promise<MeasurementFindingsPage> {
  const qs = new URLSearchParams()
  if (query.status) qs.set('status', query.status)
  if (query.categoryId != null) qs.set('category_id', String(query.categoryId))
  if (query.minConfidence != null) qs.set('min_confidence', String(query.minConfidence))
  if (query.sort) qs.set('sort', query.sort)
  if (query.limit != null) qs.set('limit', String(query.limit))
  if (query.offset != null) qs.set('offset', String(query.offset))
  const suffix = qs.toString()
  return request(`/measurement-findings${suffix ? `?${suffix}` : ''}`)
}

/** Categories holding findings in `status`, with their full paths, for the review filter. */
export function fetchMeasurementFindingCategories(
  status: MeasurementFindingStatus = 'pending',
): Promise<MeasurementFindingCategory[]> {
  return request(`/measurement-findings/categories?status=${status}`)
}

export function scanMeasurements(body: {
  limit?: number
  category_id?: number | null
  /** Re-detect images whose findings predate the current detector. */
  rescan?: boolean
  /** Queue every candidate, ignoring `limit`. */
  all?: boolean
}): Promise<{ image_ids: number[]; mode: 'queued' | 'fallback' }> {
  return request('/measurement-findings/scan', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** How many of a scan's images have a finding yet (deleted images count as done). */
export function fetchMeasurementScanProgress(
  imageIds: number[],
  minFindingId?: number,
): Promise<{ total: number; done: number }> {
  const qs = new URLSearchParams()
  for (const id of imageIds) qs.append('image_ids', String(id))
  if (minFindingId != null) qs.set('min_finding_id', String(minFindingId))
  return request(`/measurement-findings/scan-progress?${qs.toString()}`)
}

/** How many scan candidates remain unprocessed (whole-library scan progress). */
export function fetchMeasurementScanRemaining(query: {
  rescan?: boolean
  categoryId?: number
  /** Only count candidates up to this image id (the set a scan covered). */
  maxImageId?: number
}): Promise<{ remaining: number }> {
  const qs = new URLSearchParams()
  if (query.rescan) qs.set('rescan', 'true')
  if (query.categoryId != null) qs.set('category_id', String(query.categoryId))
  if (query.maxImageId != null) qs.set('max_image_id', String(query.maxImageId))
  const suffix = qs.toString()
  return request(`/measurement-findings/scan-remaining${suffix ? `?${suffix}` : ''}`)
}

/** Omitted fields keep the proposal; `objective: null` approves without an objective. */
export interface MeasurementCorrection {
  scale?: number
  unit?: MeasurementUnit
  objective?: string | null
}

export function approveMeasurementFinding(
  id: number,
  correction: MeasurementCorrection = {},
): Promise<ApiMeasurementFinding> {
  return request(`/measurement-findings/${id}/approve`, {
    method: 'POST',
    body: JSON.stringify(correction),
  })
}

export function rejectMeasurementFinding(id: number): Promise<ApiMeasurementFinding> {
  return request(`/measurement-findings/${id}/reject`, { method: 'POST' })
}

/** Return an approved or rejected finding to pending (undoes an approval's scale). */
export function resetMeasurementFinding(id: number): Promise<ApiMeasurementFinding> {
  return request(`/measurement-findings/${id}/reset`, { method: 'POST' })
}

export function bulkApproveMeasurementFindings(
  ids: number[],
): Promise<{ approved: number[]; skipped: number[] }> {
  return request('/measurement-findings/approve', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  })
}

/** Read-only detection + calibration preview under candidate tuning (#1867). */
export interface DetectionPreviewOut {
  diameter_px: number | null
  component_count: number | null
  selected_count: number | null
  peak_fraction: number | null
  proposed_scale: number | null
  proposed_unit: string
  objective: string | null
  confidence: number
  /** source_missing | slide_too_large_for_rbc | detect_failed | no_rbc_population; null on success. */
  reason: string | null
  /** work-image px per source px — divide mask coords by it for level-0. */
  work_scale: number | null
  /** Base64 PNG (include=outline only): 0 none, 1 rejected fill, 2 selected fill. */
  outline: string | null
}

export function previewMeasurementFinding(
  id: number,
  tuning: DetectionTuning,
  include?: 'outline'[],
): Promise<DetectionPreviewOut> {
  return request(`/measurement-findings/${id}/preview`, {
    method: 'POST',
    body: JSON.stringify({ tuning, include: include ?? null }),
  })
}

/** Persist tuned params on a pending finding; `null` clears. */
export function updateMeasurementFindingParams(
  id: number,
  params: DetectionTuning | null,
): Promise<ApiMeasurementFinding> {
  return request(`/measurement-findings/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ params }),
  })
}
