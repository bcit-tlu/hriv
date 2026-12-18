# HRIV Test Plan

## Component build identity (#2035)

With versioned frontend/synthetic images, check frontend `/version` returns
`X-HRIV-Commit-SHA` matching its full lowercase 40-character image build SHA.
With backend `FRONTEND_VERSION_URL` configured, scrape the backend's
`/api/metrics` directly (backend service or port-forward; the frontend host
returns 404 for that path) and check the frontend `hriv_build_info` version and seven-character commit. Test an
unreachable URL and confirm fallback identities still render. After an accepted
synthetic run, check its commit label against the runner image's SHA, not the
frontend SHA. Headerless legacy results remain accepted; an invalid supplied
synthetic commit header returns 422. Do not infer these headers from a local
`dev` version alone: image build metadata must actually be configured.

## Markers and Boards dark launch

On **Boards & Markers** (#2039, #2043), verify the accent-blue **New Board** button
and compact horizontal Board tiles in the My Boards row (flush-left square
covers, 2px Marker-accent borders, Marker counts and access cues; the open
Board's tile border turns red). For All Boards discovery (#1997, #2039, #2043), open
**All Boards** as a signed-in user, verify the same compact horizontal Board
tiles in Cards, then use
**Cards view** / **Table view** in **All Boards view**. Toggle the Scope,
Favourite and Show facets as well as the Title, Hidden and Owner popovers. Confirm these
filters do not inherit the overview filters. The seed data has no Boards, so
first create enough that two Table pages still match after filtering. In Table,
sort Scope, page forward, then change a filter that keeps two pages of matches
and verify page one (not a clamp to the last page). Hide Name through **Choose
columns**. Close/reopen with a filter active: filters clear and Cards returns;
columns and page size retain user preferences. Distinguish loading, a
read-error alert, **No Boards available.** and filtered **No matching Boards.**
rather than accepting any blank dialog as success. Last, switch back to
**Table view** (reopening restored Cards, which has no rows) and open a focused
row with Enter/Space; this opens the Board and closes All Boards.

For the viewer (#2072), open the Markers drawer and the embedded Markers tab.
Check blue/amber/slate provenance on canvas pins and
matching provenance icons by the Board headings. Star one of two visible
Markers: check its row badge, turn on the **Favourites** filter, and confirm the
unstarred row and pin are filtered out. Verify the filter resets on reload,
on unstar of the last favourite, and when a `?marker=` link focuses an unstarred
Marker without remounting the viewer.

Place one Marker on two visible Boards. Open its tethered callout, then turn
labels off on only one Board: the pin remains but the callout closes. Check
that clicking, focusing or hovering over the pin does not reveal its card.
Turn labels back on, open the card with a pin click, and use the pencil on an
editable Marker to verify the docked editor. Reload to verify the Board
preference persists; neither the row menu nor the callout offers a label toggle.

For #2079, switch the embedded panel among Markers, Links and Image details
in light and dark modes. Check that the selected tab joins the first heading
band (including the **Favourites** row when present). Board-name buttons are
brand red; non-link headings are neutral. Check that **Public & Shared**
expands and collapses with its chevron pointing down and right respectively.
In the viewer, on Boards & Markers, and from inside a Board dialog, change
a Marker's title without saving, then open an already-saved **Saved to**
Board. Close just that dialog and confirm the edited title is still there.
New, unsaved picks and the hosting Board in the Board dialog editor should
be plain text.

For #2073, star a visible read-only Marker from its callout card and confirm
the same personal star appears in Boards & Markers without a success
snackbar. Open **Favourites** beside **New Board**, choose **Add to Board…**,
and confirm the picker has no Move switch and excludes program-only Boards
as destinations for the pointer. Drag the starred card onto a directly owned
Board from the overview and use Undo; the star stays on. Unstar a Marker you
don't own from Boards & Markers in normal access mode and use **Undo** in
the **Favourite removed** notice to restore the star and saved links.
Unstar the final Marker and confirm both the Favourites dialog and its tile disappear.

`MARKERS_ENABLED` defaults to false (Helm `markers.enabled`); local
Compose defaults it to true. `GET /api/features` must report `markers`
accordingly. With the flag off, all methods on `/api/boards` and
`/api/markers` (including descendants and malformed writes) return 404;
maintenance takes precedence with 503. With it on, requests pass to routing
(no CRUD endpoints exist in the schema-only release). See
[Markers and Boards](markers-and-boards.md) for automated checks.

This document describes the manual test cases used to verify the HRIV application. All tests assume the app is running via `docker compose up --build` with a freshly seeded database (`docker compose down -v` first if needed).

## Prerequisites

- Docker Compose environment running: `docker compose up --build`
- Frontend available at http://localhost:5173
- Backend API available at http://localhost:8000
- Database seeded with default users (see [Test Credentials](#test-credentials))
- `db/seed-assets/synthetic-monitoring-image.jpeg` present so the `seed-media` compose service can generate the local synthetic monitoring tile set

## Test Credentials

All seed users share the password `password`.

| User                  | Email                        | Password | Role       |
| --------------------- | ---------------------------- | -------- | ---------- |
| Haruki Tanaka         | admin@example.ca             | password | admin      |
| Carlos Henrique Souza | instructor@example.ca        | password | instructor |
| Devon Staff           | staff@example.ca             | password | staff      |
| Mira Patel            | student@example.ca           | password | student    |
| Synthetic Student     | synthetic.student@example.ca | password | student    |

---

## Test Case 1: Login Flow — Valid and Invalid Credentials (UI)

**Purpose:** Verify the login form accepts valid credentials and rejects invalid ones.

1. Open http://localhost:5173 in a browser.
2. **Assert:** Login form shows with Email field, Password field, and "Sign in" button.
3. **Assert:** "Sign in" button is disabled when both fields are empty.
4. Enter email: `admin@example.ca`, password: `wrongpassword`, click Sign in.
5. **Assert:** Error alert appears containing "Incorrect email or password".
6. Clear password, enter correct password: `password`, click Sign in.
7. **Assert:** Login succeeds — AppBar appears with avatar, tabs are visible.
8. **Assert:** Category tiles load (at least "Architecture" and "Panoramas" visible).
9. Click Logout. Enter email with mixed case: `Admin@Example.CA`, password: `password`, click Sign in.
10. **Assert:** Login succeeds — email matching is case-insensitive.
11. As an admin, deactivate a test account via People → Edit → status toggle, then log out.
12. Attempt login with the deactivated account's credentials.
13. **Assert:** Error alert appears containing "Account has been disabled. Please contact the TLU Learning Tech Lab via Teams to activate your account." (not "Incorrect email or password").
14. Reactivate the account to restore seed state.

### 1a: Login rate limiting is keyed on the trusted client IP

**Purpose:** Verify a spoofed `X-Forwarded-For` cannot mint fresh login
rate-limit buckets and that the account-scoped bucket bounds guessing
regardless of source address (see `docs/deployment-proxy-chain.md`).

1. Through the dev proxy (`http://localhost:5173`; the Vite proxy appends
   `X-Forwarded-For` with `xfwd: true`, mirroring the production frontend
   nginx), POST 6 bad passwords for `student@example.ca`, each with a
   different `X-Forwarded-For: 203.0.113.<n>` header.
2. **Assert:** the 6th response is `429` with `Retry-After` — the spoofed
   leftmost entry is ignored, so all attempts share one `(ip, email)` bucket.
3. **Assert:** the audit log line for each attempt shows `client_ip` as the
   real connecting address, not `203.0.113.<n>`.
4. Flush Redis (`docker compose exec redis redis-cli FLUSHDB`), then send 4
   bad passwords followed by the correct password.
5. **Assert:** the login succeeds and clears both buckets — 4 further bad
   passwords are `401`, and only the 5th is `429`.
6. To exercise the account-scoped bucket in isolation, restart the backend
   with `RATE_LIMIT_LOGIN_MAX=100` (so the per-IP bucket never trips), flush
   Redis, and send 21 bad passwords from one client.
7. **Assert:** the 21st is `429` from `rate:login:email:{email}` (default
   `RATE_LIMIT_LOGIN_EMAIL_MAX=20` / 900 s) and the correct password is also
   `429` until the window expires or Redis is flushed — the account budget is
   independent of source address. Restore the default afterwards.

---

## Test Case 2: RBAC Tab Visibility Per Role (UI)

**Purpose:** Verify each role sees only the tabs and controls they are authorized for.

1. Login as `admin@example.ca` / `password` (admin).
2. **Assert:** 4 tabs visible: Home, Images, People, Admin.
3. Click Logout.
4. Login as `student@example.ca` / `password` (student).
5. **Assert:** Only 1 tab visible: Home. No Manage tab, no Admin tab, no People tab.
6. **Assert:** Category tiles still load (students can browse).
7. Click Logout.
8. Login as `instructor@example.ca` / `password` (instructor).
9. **Assert:** 2 tabs visible: Home and Images. No Admin tab, no People tab.
10. Click Logout.
11. Login as `staff@example.ca` / `password` (staff).
12. **Assert:** 2 tabs visible: Home and People. No Images/Manage tab, no Admin tab.
13. Open the `People` tab.
14. **Assert:** The user table lists all accounts, but there is no `Add Person`
    button, no row `Delete` buttons, no selection checkboxes, and no bulk
    action bar — the table is read-only. Clicking a row does not open an
    edit dialog. The staff account's own row still shows the "You" chip.
15. **Assert:** Hidden categories and inactive images are visible to staff
    while browsing (staff are not subject to the student visibility filter).
16. Click Logout.

---

## Test Case 3: Token Persistence Across Refresh

**Purpose:** Verify that a logged-in session survives a hard browser refresh.

1. While logged in as Carlos Henrique (instructor), hard-refresh the browser (F5 or Ctrl+R).
2. **Assert:** Still logged in as Carlos Henrique — AppBar shows Avatar component, no login screen shown.
3. **Assert:** Categories load successfully after refresh.

---

## Test Case 3b: Announcements (all roles)

**Purpose:** Verify the unified announcements stream — bell for every role, single-stream page with filters, composer rules, reactions and seen-state (epic #1832; see `docs/announcements.md`).

1. Start the stack and login as `instructor@example.ca` / `password`.
2. Open the bell → **See all**. **Assert:** `?page=announcements` shows one list with filter chips (All · My announcements · Draft · Scheduled · Live · Expired) and a `New announcement` button.
3. Click `New announcement`. **Assert:** `To:` lists only the instructor's programs and managed groups (no Audience group); the kind picker (first field) has no `Release` / `Important`; `Post` is disabled until a target is picked.
4. Pick a group, choose `Reminder`, enter a title and a Markdown body, upload a PNG from the toolbar. **Assert:** `![name](/api/media/{id})` is inserted; `Preview` renders the image.
5. Click `Post`. **Assert:** The post appears in the stream with the Actions menu (no status chip — only drafts/scheduled/expired get one); `My announcements` narrows the list to it.
6. Open `Manage → Groups`, use a group's row menu → `Post to group`. **Assert:** The composer opens with that group pre-selected.
7. Logout, login as a student in that group. **Assert:** The bell shows a badge; the peek lists the post; clicking it opens the page focused on the card; the badge clears but the card stays listed (quieter). Add a 👍 reaction. **Assert:** the pill count increments.
8. Login as `admin@example.ca`. **Assert:** The composer offers `Everyone` / `Admins, Instructors, and Staff` / `Admins` / `Instructors` / `Staff` (picking one clears targets), hides the reserved `Administration` / `Synthetic Monitoring` programs, offers all six kinds, and `Show as banner` / `Pin to top` carry a hint line. Edit the instructor's post straight from the stream (admins can edit any post) → `Notify readers again` → `Save`. **Assert:** The student sees it unseen again.
9. **Assert:** The post shows `Seen by N of M`; Duplicate prefills with "(copy)" and no schedule; Delete asks for confirmation. Post one to `Everyone`. **Assert:** it also shows `Seen by N of M`, with M the number of active users across all roles (#1935).
   - Have another active account read the Everyone post, then deactivate that
     reader and refresh as admin. **Assert:** both N and M drop by one.
   - Retarget a read post to exclude a former recipient without selecting
     **Notify readers again**; refresh. **Assert:** the former recipient no
     longer contributes to N. Use a post authored by an admin for the next check:
     target **Instructors**, have its admin author open it from the bell (the
     page never marks the author's own post seen), then refresh.
     **Assert:** the off-role author contributes once to both N and M; N ≤ M
     throughout these checks. Restore the test account when finished.
10. **Assert:** Documentation and About are in the profile popover; the bell menu has no `What's New`.
    - As a student, open **About**. **Assert:** **Frontend**, **Backend** and
      **Backup** each show a value: in default local Compose, Frontend shows
      `dev`, and Backend and Backup also default to `dev` when version metadata
      is not configured. In environments configured with component versions,
      assert the values match those deployed versions. Repeat as staff and as
      an instructor. **Assert:** none of these roles sees version strings in
      the footer; sign in as admin and verify the same three values appear in
      both About and the footer (including local `dev` values).

---

## Test Case 3b: Table Column Preference Persistence Per User

**Purpose:** Verify that table column visibility preferences persist across logout/login for the same user without leaking to other users.

1. Login as `admin@example.ca` / `password`.
2. Open the `Images` tab.
3. Open the column chooser and enable the `Program` column.
4. **Assert:** The Images table now shows the `Program` column, and the
   persistent `Filter by` bar now includes a `Program` filter control.
5. In the column chooser, drag the `Program` row's handle (or focus the
   handle and use Enter + arrow keys) to move `Program` before `Name`,
   then click **Done**.
6. **Assert:** The `Program` column now renders left of `Name` in the table,
   and the `Program` filter control precedes `Name` in the `Filter by` bar.
7. Click Logout.
8. Login again as `admin@example.ca` / `password`.
9. Open the `Images` tab.
10. **Assert:** The `Program` column is still visible and still ordered
    before `Name`.
11. Click Logout.
12. Login as `student@example.ca` / `password`, then logout again.
13. Login as `admin@example.ca` / `password`.
14. **Assert:** The `Program` column preference and order are still preserved
    for the admin user.
15. Open the `People` tab.
16. **Assert:** The default visible columns are `Name`, `Email`, `Role`,
    `Program`, and `Last Accessed` in that order.

---

## Test Case 4: CLI Access via curl — Authentication and RBAC Enforcement

**Purpose:** Verify API authentication and role-based access control work via command-line HTTP requests.

### 4a: Unauthenticated request is rejected

```bash
curl -s http://localhost:8000/api/categories/
```

**Assert:** Response contains `"Not authenticated"` with HTTP 401.

### 4b: Login and obtain a token

```bash
curl -s http://localhost:8000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.ca","password":"password"}'
```

**Assert:** Response contains an `access_token` field.

### 4c: Authenticated request succeeds

```bash
TOKEN="<access_token from step 4b>"
curl -s http://localhost:8000/api/categories/ -H "Authorization: Bearer $TOKEN"
```

**Assert:** Response is a JSON array of category objects.

### 4d: RBAC enforcement — student cannot access admin routes

```bash
# Get a student token
STUDENT_TOKEN=$(curl -s http://localhost:8000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"student@example.ca","password":"password"}' \
  | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")

# Try an admin-only route
curl -s http://localhost:8000/api/admin/export -H "Authorization: Bearer $STUDENT_TOKEN"
```

**Assert:** Response contains `"not permitted"` with HTTP 403.

### 4e: RBAC enforcement — staff can list users but cannot mutate them

```bash
# Get a staff token
STAFF_TOKEN=$(curl -s http://localhost:8000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"staff@example.ca","password":"password"}' \
  | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")

# Staff CAN list users (read-only People tab backend)
curl -s http://localhost:8000/api/users/ -H "Authorization: Bearer $STAFF_TOKEN"

# But CANNOT create, edit, or delete users
curl -s -X POST http://localhost:8000/api/users/ \
  -H "Authorization: Bearer $STAFF_TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"X","email":"x@example.ca","password":"pw","role":"student"}'

# And CANNOT use admin routes
curl -s http://localhost:8000/api/admin/export -H "Authorization: Bearer $STAFF_TOKEN"
```

**Assert:** The `GET` returns a JSON array of users; the `POST` returns 403
`"not permitted"`; the admin export also returns 403.

### 4f: One-liner to get a token and use it

```bash
TOKEN=$(curl -s http://localhost:8000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.ca","password":"password"}' \
  | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")

curl -s http://localhost:8000/api/categories/ -H "Authorization: Bearer $TOKEN"
```

---

## Test Case 5: Logout Clears Session

**Purpose:** Verify that logging out removes the stored token and does not auto-login on refresh.

1. In the browser, click the Logout button.
2. **Assert:** Login screen appears.
3. Hard-refresh the browser (F5 or Ctrl+R).
4. **Assert:** Login screen still shown (not auto-logged in) — token was cleared from localStorage.

---

## Test Case 6: Category Navigation and Creation

**Purpose:** Verify category browsing and creation (for authorized roles).

1. Login as `admin@example.ca` / `password` (admin).
2. **Assert:** Root categories display as tiles (Architecture, Panoramas).
3. Click on "Architecture" category tile.
4. **Assert:** Subcategories appear, breadcrumb shows "Home > Architecture".
5. Click "New Category" button, enter a name, submit.
6. **Assert:** New category tile appears in current view.
7. Hard-refresh browser.
8. **Assert:** New category persists after refresh (stored in database).

---

## Test Case 6b: Browse Image Previous / Next (#2082)

**Purpose:** Verify navigation in a category and among root uncategorized
images, including history, editing and student visibility.

1. As an admin or instructor, open a category with at least three own images,
   a subcategory containing another image, and a filed collection. Compare
   image tile order, including equal sort orders, with Previous / Next steps.
   **Assert:** Only the category's own images occur, in grid order; neither the
   child image nor the collection is included. No filmstrip appears.
2. At the first and last image, try the unavailable direction by button and
   arrow key. **Assert:** Navigation never wraps. Check a category with one
   image and a viewer whose selected image is absent from the current scope:
   neither offers edge navigation.
3. Step with both chevrons and Left / Right. **Assert:** Each step updates
   `?image=` and adds a history entry; browser Back returns through prior
   images. Focus an editable field and a roving-focus widget, then open a
   dialog, menu or listbox; **assert:** arrow keys do not step the image.
4. Enter OSD fullscreen and step in both directions. **Assert:** Fullscreen
   remains active; edge controls fade when idle and reappear on activity or
   keyboard focus. Exit fullscreen normally.
5. Make an unsaved canvas edit and request a step. **Assert:** The existing
   unsaved-changes guard appears; cancel keeps the current image, and an
   accepted navigation follows the existing guard behavior.
6. Repeat at Browse root with at least two uncategorized images. **Assert:**
   Only root uncategorized images appear in grid order. Repeat as a student
   with restricted/hidden content in the fixture; **assert:** steps include
   only images the student can see, with no visibility bypass.

---

## Test Case 6a: Category Card Image — Student Cover Exemption (#1609)

**Purpose:** Verify the category tile cover renders for students even when the
pinned image is not otherwise visible, without granting tile access.

1. As `instructor@example.ca`, pin an active image, then deactivate it.
   Repeat with an image in a visible sub-category, hiding the sub-category
   after pinning. **Assert:** reopening the picker shows the current cover
   checked but disabled. After selecting another image, clicking the hidden
   row cannot reselect it. Cancel to keep the previous cover.
   Finally, pin an active image in a **program-restricted** sub-category
   the student is not in. The lock tooltip identifies the program or group
   restriction and explains that category viewers see the cover without
   gaining access to the original image.
2. As `student@example.ca`, reload Browse. **Assert:** the category tile shows
   the pinned cover thumbnail in all three cases.
3. **Assert (API):** the student tree node carries `card_image_id` and a
   tokenized `card_thumb`, while `metadata_extra` no longer contains
   `card_image_id` (admins/instructors still see the raw pin there).
4. **Assert (token scope):** the `card_thumb` token (`purpose="thumb"`) loads
   `…/thumbnail.jpeg` but returns **403** on `…/image.dzi`,
   `…/image_files/<level>/<col>_<row>.jpeg`, and a **nested**
   `…/image_files/0/thumbnail.jpeg` (exact-match rule) for the same image —
   via both `/api/tiles/{id}/{path}` and `/api/tiles-auth`.
5. **Assert (verdict-cache separation, Kubernetes only):** on a sidecar
   deployment, request `…/thumbnail.jpeg` with a `thumb` token (204), then
   `…/image.dzi` with the same token — it must still hit the validator and
   return **403**, not be replayed from the cached thumbnail verdict. The
   auth cache key includes a `thumb`/`tiles` path class
   (`proxy_cache_key "$tile_auth_token:$tile_image_id:$tile_path_class"`),
   while ordinary tile paths still share one cached verdict.
6. **Assert (list + mutation responses):** `GET /api/categories/` carries
   `card_image_id`/tokenized `card_thumb` for students with `card_image_id`
   scrubbed from `metadata_extra` (admins keep the raw pin); a valid
   `PATCH` response carries the resolved fields rather than nulls.
7. **Assert (fallback):** unpin the image (Clear in the picker) or delete the
   pinned image — the tile renders the folder icon (`card_image_id` and
   `card_thumb` both `null`).
8. **Assert (validation):** `PATCH /api/categories/{id}` with a
   `card_image_id` that is not an int, does not exist, or references an image
   outside the category's subtree returns **422**; `null` is accepted.
   `POST /api/categories/` rejects (422) any non-null pin — a new category
   has no subtree images.
9. **Assert (renewal):** an expired `card_thumb` token recovers through
   `GET /api/categories/{id}` — never `GET /api/images/{id}` (which 404s for
   students on hidden images).

---

## Test Case 6b: Standalone Browse covers

1. As an instructor, open **Set card image** on an empty category and
   **Set cover image** on an editable empty collection. Upload a PNG and
   **Save**. Reload as a viewer: both covers render, counts stay zero and
   the file does not appear in Manage Images.
2. Choose **Replace cover** with another image. Cancel first, then repeat
   and save. Only the saved change should persist. The previous signed URL
   no longer fetches the JPEG. An invalid file must not replace the cover.
3. Save **Clear** on the category, **None** or **Automatic** on the
   collection. Check the normal placeholders or fallback. Staff and student
   owners retain regular member choices but cannot upload.
4. Check a tile and its picker preview in the Network panel. The cover GET
   has no query string. The client sends the cover credential in the
   Authorization header and renders the response as a blob URL.
5. Check an active original in a hidden, unfiled collection, including
   when linked from a different collection. Its radio and row must be
   disabled. An otherwise visible unfiled home does not disable the row.

## Test Case 7: User Management (Admin Only)

**Purpose:** Verify admin can add, deactivate/reactivate, and delete users.

1. Login as `admin@example.ca` / `password` (admin).
2. Click the People tab in the AppBar to open user management.
   **Assert:** the admin's own row shows a "You" chip after the name, and no other row does (#1651).
3. Click "Add User" — fill in name, email, role, and password.
4. **Assert:** New user appears in the user list.
5. Hard-refresh browser, reopen user management.
6. **Assert:** New user persists after refresh.
7. Edit the user and set them to inactive.
8. **Assert:** User status is shown as inactive in the People table.
9. Attempt to log in as the inactive user.
10. **Assert:** Login is rejected.
11. Edit the user again and set them back to active.
12. **Assert:** User can log in again.
13. Delete the newly created user.
14. **Assert:** User is removed from the list.

### User auth-state API contract

Use an admin bearer token for user mutations; UI invite/password workflows are
separate from this backend schema foundation.

- `POST /api/users/` accepts omitted or null `password` for a passwordless
  account; supplied strings on create and patch must be at least eight
  characters (short or empty strings return 422).
- `PATCH /api/users/{id}` with omitted `password` leaves credentials unchanged;
  `{"password": null}` clears the password hash, any pending invite nonce, and
  `must_change_password` automatically.
  A string sets the password for local-only users. OIDC-linked accounts reject
  non-null password updates with 422 `oidc_linked`; null clearing remains allowed.
- Create accepts `must_change_password` (default false); patch accepts true or
  false, with omission/null leaving the flag unchanged. True requires a
  password and no OIDC link in the resulting state (422 otherwise). Clearing a
  flagged account's password needs no explicit flag update; only an explicit
  `must_change_password: true` alongside `password: null` returns 422.
- Full user responses (admin/staff directory, admin mutations, `/api/auth/me`,
  and the `/api/auth/login` user payload) include `has_local_password`,
  `oidc_linked`, and `must_change_password`. Check local-only `(true, false)`,
  OIDC-only `(false, true)`, and passwordless-unlinked `(false, false)`
  derived flags. A dual `(true, true)` state can no longer be reached through
  linking, migration `0040_oidc_clear_password`, admin updates or imports; check
  it only with a legacy fixture written by direct SQL, and confirm password
  login for that fixture still returns the generic 401. Hashes, OIDC subjects and invite nonces must
  never appear. Instructor directory projections omit all three flags.
- Automated coverage: `tests/test_schemas.py`, `tests/test_router_users.py`,
  `tests/test_router_auth.py`; run `tests/test_migrations_bootstrap.py` and a
  fresh PostgreSQL `python -m app.migrations_bootstrap` for migration validation.
  Forced-change request blocking is implemented separately from these flags.

For SSO-only enforcement (#1807), link an existing account by verified email and
assert its hash, invite nonce and forced-change flag are cleared. An old setup
link must fail with 401; password login must return generic 401 even for a legacy
linked account with a hash, while still consuming the login rate limit. Import a
legacy linked-user dump and verify its hash is discarded. Run
`tests/test_router_oidc.py`, `tests/test_migration_oidc_credentials.py` and
`tests/test_admin_ops.py`; migration 0040 must leave local guests untouched.

---

## Test Case 8: Admin Database Export/Import

**Purpose:** Verify the database can be exported and reimported.

1. Login as `admin@example.ca` / `password` (admin).
2. Navigate to the Admin tab.
3. Click the `Backups` sub-tab.
4. **Assert:** The export and import cards are grouped in a single card grid above the `Recent Tasks` accordion, and the archive-history panels are at the bottom.
5. Click "Export" on the database export card to download the database as JSON.
   (The UI POSTs `/api/admin/tasks/{id}/download-token` — which mints a
   short-lived `HttpOnly` cookie — then navigates to
   `/api/admin/tasks/{id}/download`; no credential appears in the URL.)
6. **Assert:** JSON file downloads containing categories, images, and users.
7. Navigate to Browse, create a new test category (to dirty the database).
8. Go back to Admin tab, open `Backups`, click "Import" on the database import card, and select the previously exported JSON file.
9. **Assert:** Import succeeds.
10. Navigate to Browse tab.
11. **Assert:** The test category created in step 7 is gone (database restored to exported state).

---

## Test Case 9: Images Page — Image Metadata Table

**Purpose:** Verify the Images page displays image metadata correctly.

1. Login as `admin@example.ca` / `password` (admin) or `instructor@example.ca` / `password` (instructor).
2. Navigate to the Images tab.
3. **Assert:** Table displays images with columns: Title, Filename, Category, Copyright, Origin, Program, Status, Created, and an actions column with ellipsis icons.
4. **Assert:** All 4 seed images are listed.
5. Open **Choose columns** and tick **Uploaded by** (#1657), then **Done**.
   **Assert:** an **Uploaded by** column shows each image's uploader, with
   `—` for images without a recorded uploader (e.g. seed images); clicking
   the heading sorts by it. The column is off by default.
6. As `student@example.ca`, `GET /api/images/`. **Assert:** every row's
   `uploaded_by_name` is `null`.

---

## Test Case 9a: Image View — Collection Membership Row (#1586)

**Purpose:** Verify the image view lists the collections an image belongs to,
filtered to those the caller may view, and that the endpoint is gated by
`COLLECTIONS_ENABLED`. Requires `COLLECTIONS_ENABLED=true` (local-dev default).

1. As `instructor@example.ca`, create a public collection containing image 1:
   `POST /api/collections {"name": "Viewer set A", "type": "sequence", "visibility": "public", "category_id": <a category visible to students>, "image_ids": [1]}`.
2. As `admin@example.ca`: `GET /api/images/1/collections`.
   **Assert:** `200` with a `CollectionSummaryOut[]` that includes "Viewer set A".
3. **UI:** open image 1 in the viewer. **Assert:** the metadata area shows a
   **Collections:** row listing "Viewer set A". Add image 1 to three or more
   additional collections and confirm the row shows the first three names then
   "… and N more", and that the link expands the full list inline.
4. **Student visibility:** as the instructor, create a second collection on image
   1 with `visibility=private`. As `student@example.ca`: `GET /api/images/1/collections`.
   **Assert:** `200`, the private collection is **absent** (students only see
   collections they may view), and "Viewer set A" is present.
5. **Image not visible:** as the student, request a hidden/inactive image's
   collections (an inactive image id, or one under a category hidden from the
   student): `GET /api/images/{hiddenId}/collections`.
   **Assert:** `404 Not Found` — indistinguishable from `GET /api/images/{hiddenId}`.
6. **Flag off:** restart the API with `COLLECTIONS_ENABLED=false`, then
   `GET /api/images/1/collections` as any role.
   **Assert:** `404 Not Found` (same as an unknown route); the viewer shows no
   Collections row and the frontend issues no request for it.

---

## Test Case 9b: Collections Student Access Gate (#1748)

**Setup:** enable `COLLECTIONS_ENABLED=true`,
but set `COLLECTIONS_STUDENT_ACCESS=false` (Helm `collections.studentAccess:
false`), restart the API and reload the frontend. Student access defaults to
true; local compose needs no override outside this test.

1. As an instructor/admin, create a collection filed into a student-visible
   category with a visible image, and add `student@example.ca` as a co-owner
   using `PUT /api/collections/{id}/owners`. **Assert:** pre-staging an active
   student succeeds even while their access is gated.
2. As the student, call `GET /api/collections`, `GET /api/collections/{id}`,
   `POST /api/collections`, `PATCH /api/collections/{id}` and
   `DELETE /api/collections/{id}` with otherwise valid bodies.
   **Assert:** every call returns `404 {"detail": "Not Found"}`, not 403,
   including on the owned collection. Check the same 404 on
   `GET /api/images/collections-map` and `GET /api/images/{id}/collections`.
3. As the student, fetch `GET /api/categories/tree`. **Assert:** all nodes
   have empty `collections` lists while visible categories/images remain.
   In the UI, confirm no Collections tab, shelf, collection tiles or
   Add to Collection action; `?collection={id}` falls back to Browse.
4. As staff, instructor and admin, repeat collection browsing and image
   membership reads. **Assert:** existing role permissions and collection
   surfaces are unchanged; the instructor/admin can still manage the
   pre-staged collection under their normal authority.
5. Without authentication, fetch `GET /api/features`. **Assert:**
   `collections: true`, `collections_student_access: false`.
6. Set `COLLECTIONS_STUDENT_ACCESS=true`, restart and reload. **Assert:**
   the student's owned collection and navigation return, with membership and
   contents unchanged and no migration. Both flags true match existing
   behavior; setting `COLLECTIONS_ENABLED=false` still hides collections
   from every role regardless of the student-access value.

---

## Test Case 9c: Image Viewer — Full-Screen Presentation Tools (#1876)

**Purpose:** Verify the ephemeral laser pointer and ink tools arm only in
OSD full-page mode, track the image through pan/zoom, and leave nothing
behind. Any role works — presenting is a student activity too.

1. Open any image in the viewer. **Assert:** no laser/ink buttons in the
   bottom-left dock; zoom +/- and rotate buttons are present.
2. Enter full-page (diagonal-arrows button). **Assert:** the laser
   auto-arms — the native cursor hides and a green dot with a short fading
   trail follows the pointer; laser + ink buttons appear in the dock and
   zoom/rotate buttons hide.
3. Drag-pan and scroll-zoom while the laser is armed. **Assert:**
   navigation still works normally.
4. Press **I** (or the ink button) and draw a stroke across a structure.
   **Assert:** a cyan ~4.6px line follows the pen; the stroke stays glued to
   the structure while panning and zooming; it holds full opacity ~8s, then
   fades out by ~10s. Reload the page — no strokes persist.
5. Press **B** and drag a selection box; press **H**. **Assert:** the view
   returns home.
6. Exit full-page. **Assert:** the tools disarm, all ink clears, and the
   zoom/rotate buttons come back.
7. Keys mirror the toolbar: **L** laser, **I** ink, **B** selection box,
   **H** home (L/I only respond in full-page, and all keys are ignored
   while typing in a field). OSD's own bindings still work: arrows/WASD
   pan, **F** flips, **R** rotates, **0** homes.

---

## Test Case 9d: Image Description and Instructor Note Visibility (#1778)

**Purpose:** Verify the public Description shows to every role and the
staff-only Instructor note never reaches students — in the UI or the API.

1. As `instructor@example.ca`, open an image and **Edit Details**. Enter a
   Description and an Instructor note and save. **Assert:** the fields run
   Name, Description, Category, Instructor note, Copyright, and the
   Instructor note field shows a lock icon and "Visible to instructors, staff
   and admins".
2. In the viewer, **Assert:** the left-anchored info card at the viewport's
   top-left corner shows the image name and description but no instructor
   note — the viewer is shared on projectors. **Image
   details** (the info icon in the viewer side panel; the **i** button when
   Markers is off) shows the locked **Instructor note:** in its own section
   below the metadata, after a divider. Add the image to a sequence
   collection and open it — **Assert:** the left info card shows the name and
   description without the instructor note, and the panel's Image details
   tab shows the same locked note section.
3. Open **Manage**, enable the **Description** and **Instructor note**
   columns in **Choose columns**. **Assert:** both render, sort and filter.
   Open **Search**, type a word from the instructor note, and click the
   **Instructor note** chip — **Assert:** the image is the only match.
4. As `staff@example.ca`, repeat steps 2 and the Search part of 3.
   **Assert:** the Instructor note shows in Image details and Search as
   it did for the instructor, and staff have no way to edit it (no Edit Details, no Manage).
5. As `student@example.ca`, open the same image, its collection and Search.
   **Assert:** the Description shows; the Instructor note appears nowhere
   (caption, dialog, Image details, collection viewers' info card/panes), and Search shows no
   **Instructor note** chip and no match on its words.
6. As the student, request the image over the API:

   ```bash
   IMAGE_ID=123  # replace with your test image's id (from its URL)
   curl -s -H "Authorization: Bearer $STUDENT_TOKEN" \
     "http://localhost:8000/api/images/$IMAGE_ID" | python3 -m json.tool
   ```

   **Assert:** `"instructor_note": null` while `"description"` carries the
   text. The same request with the instructor's token returns the note.

7. Simulate a frontend older than 2.0.0, which still sends `note`, with the
   instructor's token:

   ```bash
   curl -s -X PATCH -H "Authorization: Bearer $INSTRUCTOR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"note": "legacy note text"}' \
     "http://localhost:8000/api/images/$IMAGE_ID" | python3 -m json.tool
   ```

   **Assert:** the response's `"description"` and `"note"` both carry the
   text. Sending `note` and `description` together returns 422.

---

## Test Case 10: Collection Orphaned by Program Deletion → Admin Reassign (API)

**Purpose:** Verify that deleting a program leaves its collections in place as
orphans (admin-only), and that an admin can reassign them with
`PUT /api/collections/{id}/owners`. See [collections.md](collections.md)
("Owner management", "Ownership & lifecycle").

Curators must include an existing `category_id` when creating a collection.

1. Obtain tokens for `admin@example.ca` and `instructor@example.ca` (Test Case 4b).
2. As admin, create a throw-away program: `POST /api/programs {"name": "Orphan Test"}` → note its `id` as `$PID`, and add the instructor to it (`PATCH /api/users/{instructor_id}` with `program_ids` including `$PID`).
3. As the instructor, create a collection: `POST /api/collections {"name": "Orphan me", "type": "sequence", "visibility": "public", "category_id": <existing category id>, "image_ids": [1]}` → note `id` as `$CID` and `version`.
4. As the instructor, move it onto the program: `POST /api/collections/$CID/transfer {"program_id": $PID, "version": <version>}`.
   **Assert:** `200`, `owners` is `[{"user_id": null, "program_id": $PID, "name": "Orphan Test"}]` (the program becomes the sole owner — user-owner rows are cleared), `version` incremented, `permissions.can_edit` is `true`.
5. As the instructor, stage a co-owner on the program-owned collection: `PUT /api/collections/$CID/owners {"user_ids": [<instructor id>], "version": <version>}`.
   **Assert:** `200` — instructors of the owning program may manage user owners; `owners` lists the instructor first (user owners sort by name) then the program entry.
6. As admin, delete the program: `DELETE /api/programs/$PID`.
   **Assert:** `204`. The staged instructor owner keeps the collection un-orphaned — `GET /api/collections/$CID` still shows the instructor in `owners` and the instructor can PATCH it (`200`).
7. As the instructor, empty the owner set on the now-user-owned collection: `PUT /api/collections/$CID/owners {"user_ids": [], "version": <version>}`.
   **Assert:** `422` — a collection with no program owner may not lose its last user owner.
8. As admin, create a second throw-away program (`POST /api/programs {"name": "Orphan Test 2"}` → `$PID2`), then a collection (`POST /api/collections {"name": "Orphaned collection", "type": "sequence", "visibility": "public", "category_id": <existing category id>, "image_ids": [1]}` → `$CID2`) and `POST /api/collections/$CID2/transfer {"program_id": $PID2, ...}` so `$PID2` is its sole owner. Delete `$PID2` without staging any user owners.
   **Assert:** `GET /api/collections?orphaned=true` lists `$CID2` with `owners: []`; `GET /api/collections/$CID2` still returns the collection and its image.
9. As the instructor, `PATCH /api/collections/$CID2 {"name": "x", "version": <version>}`, `PUT /api/collections/$CID2/owners {"user_ids": [<instructor id>], "version": <version>}`, and `POST /api/collections/$CID2/transfer {"program_id": <another program>, "version": <version>}`.
   **Assert:** all `403` — the orphan is admin-only even though the instructor created it. As a student, `GET /api/collections/$CID2` still returns `200` (public visibility survives orphaning).
10. As admin, reassign it: `PUT /api/collections/$CID2/owners {"user_ids": [<instructor id>], "version": <version>}`.
    **Assert:** `200`, `owners` is `[{"user_id": <instructor id>, "program_id": null, "name": ...}]`, `version` incremented; the instructor can PATCH it again (`200`).
11. Optional: repeat step 10 with a stale `version` → `409` whose `detail` is the current collection; with a deactivated user's id → `422`; with an unknown id → `422`. As admin, `POST /api/collections/$CID2/transfer {"program_id": $PID3}` then `{"program_id": null}` → `200` (clears the program, user owners retained); on a program-owned collection with no user owners, `{"program_id": null}` → `422`.

---

## Test Case 10b: Ownership Continuity — Holding Collections Block Deletion Until Reassigned (#2097, API + UI)

**Purpose:** Verify epic #2091 decision 21 — a collection that **holds** images
never loses its last eligible owner to a user/program lifecycle write. Requires
`COLLECTIONS_ENABLED=true`.

1. Obtain tokens for `admin@example.ca` and `instructor@example.ca` (Test Case 4b). Create a second instructor (`POST /api/users/` as admin) → note its id as `$INST2`.
2. As the instructor, create a sequence collection (`POST /api/collections {"name": "Holds images", "type": "sequence", "visibility": "public", "category_id": <existing category id>}` → `$CID`) and home an image into it — Move Image: `PATCH /api/images/{id} {"home_collection_id": $CID}`.
3. As admin, delete the instructor: `DELETE /api/users/{instructor_id}`.
   **Assert:** `409` with `detail.code = "reassign_required"` and `detail.collections` listing `$CID` (`{id, name, type}`). The instructor still exists (`GET /api/users/{instructor_id}` → `200`).
4. Retry with a transfer target: `DELETE /api/users/{instructor_id}?reassign_to_user_id=$INST2`.
   **Assert:** `204`. `GET /api/collections/$CID` now lists `$INST2` in `owners` (the departing instructor's row cascaded away), `version` advanced, and the homed image is still in place.
5. Program variant: create a throw-away program (`POST /api/programs {"name": "Hold Test"}` → `$PID`), a second sequence collection homing an image, and `POST /api/collections/{id}/transfer {"program_id": $PID, ...}` so the program is its sole owner. `DELETE /api/programs/$PID` → `409 reassign_required`; retry with `?reassign_to_user_id=$INST2` → `204` and `$INST2` co-owns the collection.
6. Negative targets (use another throw-away holding collection): `reassign_to_user_id` naming a student, a deactivated user, an unknown id, or the very user being deleted each → `422`; nothing is written.
7. Bulk variants: demote a sole-owning instructor via `PATCH /api/users/bulk/role {"user_ids": [...], "role": "student"}` or deactivate via `PATCH /api/users/bulk/active {"user_ids": [...], "active": false}` → `409`; retry with `reassign_to_user_id` in the body → `200`.
8. Ownerless summary: orphan a links-only collection (Test Case 10 step 8 — a collection that merely _links_ images never blocks deletion) and run `GET /api/collections/ownerless-summary` as admin.
   **Assert:** `200`, `total` ≥ 1 with `links_only` ≥ 1 and `holds_images` counting only ownerless rows that hold images. As a non-admin → `403`.
9. UI: on the People page, delete or demote an instructor who solely owns a holding collection — the confirm dialog reopens inline with the stranded-collection list and an ownership-transfer picker; choosing an active admin/instructor and confirming completes the write. Deleting a program whose program-owned collection holds images behaves the same in the Programs dialog. The Admin page shows the ownerless notice (with the holds-images/links-only split); its Review button toggles an inline list of the ownerless rows with per-row **Open** (opens the collection) and **Reassign…** (opens the owners dialog on that row; saving resolves the write version from a fresh detail read) actions.

---

## Test Case 10c: Collection domains (#2153, API)

Use a disposable migrated PostgreSQL database. Run `poetry run pytest`
from `backend/` with `TEST_DATABASE_URL` pointing only at that database;
archive tests replace its contents. For manual API checks enable collections
and `COLLECTION_DOMAINS_ENABLED` on the API and worker. Keep the student gate
independent. The legacy UI cases below assume domains are off.

1. Create unfiled as each role. Expect Private; share publicly without filing.
   Reject co-ownership, program ownership, Restricted, owner Hide and homing.
   As an instructor hide a Public student set; the student can rename but
   cannot release the hold. Verify linked images still obey their own homes.
2. Create filed as a curator. Expect Public + Visible. Verify an authorized
   Restricted target works, but no targets or unauthorized targets fail.
   Refile within Course. Reject either direction of cross-domain moves,
   including mixed bulk requests, with no version or filing changes.
3. Compare scoped list counts, pages, owner options and graph edges with
   and without admin opt-in. Switch domains using the previous ETag; expect
   a fresh response. Turn the switch off and verify previous behavior.

### Local collection seed

On a disposable, migrated PostgreSQL database, run `db/seed.sql` twice.
Check for three Course sets (Italian Cathedrals in Italian, Faculty Working
Set and Digital Design Review in Architecture) and one Private Personal set
(Student Private Set). Only Faculty Working Set is Hidden. Digital Design
Review still requires Digital Design membership, not just Photography.

Also try the previous seed followed by the new one. Only the two unfiled
instructor fixtures should gain filing and advance a version. A second pass
must not bump collection, Browse or tile revisions. Repeat with an edited
fixture, a co-owner or a changed audience; the edited row must be skipped.
Verify that re-seeding never restores a removed owner, link or program
restriction on an existing collection. Do not test on live data.

## Test Case 10d: Manage Collections (#2154)

1. With domains enabled, open Manage > Collections on desktop and compact
   layouts. Check staff have no other Manage actions, instructors retain
   Categories, and students have no inventory even via `?page=manage-collections`.
2. Expect Course and Table. Select rows, switch to Personal and verify
   selection, page, count and owners reset. Compare All. Filter by owner,
   switch to Graph, open a collection and close it. Verify scope and view
   remain. Check Back, Forward and a reload of the inventory link.
3. As admin, check another user's Private set is absent until Admin view
   is selected. Confirm it stays out of search, destination pickers and
   the app-bar gallery. Reopen Manage and verify elevation is off. Test
   ownerless recovery independently. Repeat the old URL with domains off.

## Test Case 10e: Personal Collections (#2155)

1. With domains enabled, open the app-bar gallery as each authorized role.
   Check search, sort, create, edit and Manage Images. No Course tab or
   inventory controls. A Public sequence has no upload action.
2. With student access on, share a Public Personal set. As a second student,
   open it from Search, Also in and a shared link; confirm no card appears
   in your own gallery. Switch it back to Private as the author. Refresh
   the discovery surfaces and check that the old link no longer works.
3. Check that a legacy filed co-ownership counts toward student limits but
   adds no card. With student access off, check navigation and direct links.
4. Exercise old `?page=collections` and `?page=my-collections` links, viewer
   positions, Back, Close and the Manage Images intent from a card.

## Test Case 10f: Contextual collection actions (#2156)

1. Enable domains. As instructor, start at Home, then in a restricted
   category. Check the required destination, preselection, Visible default,
   **Create & Show**, explicit **Create Hidden** and Restricted target validation.
   Under a hidden parent expect **Create** and no independent hold by default.
   Check as a student
   inside and outside the category audience.
   In Manage > Categories, open a collection by name: expect only its page.
   For an editable row, use the menu's Manage Images to open the dialog.
   In Manage Images, verify Linked Collections and its Linked Collection
   filter exclude the original's Location. Image details still say Also in.
2. Compare Course, Personal and All in Manage, including another owner's
   filter. From an image, Board and selected Markers, cancel then create
   both kinds. Check the saved views, order and image homes. Staff and
   students cannot choose Course. Personal sharing needs no category.
3. Edit from a direct link. Check refile-only, moderation-only and owner
   permissions separately. Neither Private nor a blank destination unfiles
   a Course collection. Try a mixed selection and a legacy Personal holder.
4. On disposable data, convert a non-root leaf with a pinned cover,
   restricted audience, Hidden status and ordered images. Expect one
   sequence in the same position under the same parent. Verify the cover,
   restrictions, Hidden state and image homes. Click the second thumbnail,
   reload and check the same member is selected. Repeat with domains off
   to compare conversion and the legacy creation path.
5. Open **Add to Collection** from an image. Verify editable Course and
   Personal destinations share a filter, Course rows show their full path,
   and only nonempty sections appear. A curator's own filed set belongs
   under Course, a Public unfiled set under Personal. Repeat as staff or
   student and check Personal comes first.
6. Show a Hidden, Public collection under a restricted category from
   detail, Manage and Edit. Verify program alternatives, group requirements
   and ancestor restrictions. Cancel without changes. On disposable data,
   combine refile and Show: check the destination audience, move while
   Hidden, and only then show. A failed move must not publish.

## Test Case 11: Collections UI — Create, View, Share, Transfer, Reassign (UI)

**Purpose:** With domains off, walk through the unified Collections page, its
three views, both viewer types, the manage table, and the
ownership-management UI (#1419, #1554, #1629). Requires `COLLECTIONS_ENABLED=true`
(default in local dev). See [collections.md](collections.md).

In this walkthrough, "all/every collection" means caller-visible rows.
Even admin/instructor/staff
must user-own a Private item to see or manage it by default; a non-owner gets
404 unless an admin explicitly requests `admin_access=true` on a supported
API surface. In the SPA, admins can use **Admin view**
in the Collections and Boards & Markers filter bars (#1985).
Check default-off, other-role absence, and an empty elevated result
without errors. Open another owner's Private item: its info banner explains
that only owners can see it, and check authorized edits while opted in.
Close the collection detail or Board dialog first to reach the filter bar,
then switch the toggle off and verify the list loses elevated rows. Enable
it again and reopen the item to recheck the banner and authorized edits.
The UI cannot toggle the filter while detail is open. The #1985 automated
targets cover requests only while **Admin view** is on, so they do not check
per-row follow-ups after toggle-off.
Verify destination pickers and image-viewer Marker surfaces remain
unelevated, and logout/account switching clears the Boards toggle. Also
exercise owner facets, graph reads, thumbnail renewal and writes on elevated
items; failures/version conflicts must retain editable drafts.
For transfers and
owner replacement, a Private item must keep a user owner: collections
reject a program transfer with 422 `private_no_owners`; empty owner replacement
without an owning program returns a plain-string 422 from the orphan guard first.
Use a non-Private level for the program-transfer steps below.

1. Login as `instructor@example.ca` and click the **Collections** tab. **Assert:** it navigates directly (no sub-menu) to `?page=collections` with the header "Collections" and all collections on the **Cards** view. (Since #2102 there is no tab — everywhere this walkthrough says "Collections tab", open the page from the **Collections** app-bar icon immediately right of **Search** instead; the written URL spells `?page=my-collections`, the initial view is the tabbed sections described in step 23 below, and the bottom **My collections** drawer never appears on any page.) Click the **Synchronized** Type chip — **Assert:** only synchronized collections render and the URL gains `?type=synchronized`; click **All** — **Assert:** the param drops. Open `?page=collections&type=sequence` directly — **Assert:** the Sequence chip is preselected. Switch the toolbar toggle to **Table** — **Assert:** a dense table with sortable headers, a cover thumbnail, the "You" chip on owned rows, and row-click opening the collection; sorting persists per column click and the rows-per-page choice survives reload. Switch to **Graph** — **Assert:** a canvas hub-and-spoke renders (hub "Collections" → collection nodes), the order overlay offers **1st · 2nd · 3rd**, **Shared only** disables at 1st order, and the stats caption counts collections/images/shared (plus categories and "without a collection" at 3rd order, where a category with images but no collection sits as an isolated node). Type in the **Search** field on each view — **Assert:** Cards and Table drop non-matching rows while the Graph keeps every node and dims the non-matches (helper text says so). Reload in Graph view — **Assert:** the view, order and Shared-only choice persist per user.
2. With the **Synchronized** Type chip selected: **New collection** → name "Skull study", type **Synchronized** (preselected by the chip), visibility **Public** → choose a category as the instructor, then **Create**. **Assert:** create is disabled until a category is selected, the filed collection opens immediately, and the card appears with the Synchronized type icon immediately left of the name (#1567) and **no** access cue in the metadata area (#1979 — public items render no chip: no cue means no restriction of its own). **Assert:** **Move** and **Set cover image** sit in a top-right cover overlay, **Edit** is a pencil right of the title, and no Delete affordance or owner text exists on the card. As a student or staff member, create without a category and verify the collection opens unfiled.
3. Open the collection; add images via an image's **Add to Collection** viewer action (or select images in **Search** → **Add to collection**). **Assert:** the synchronized viewer shows the panes and the restore/save controls beside the description (#1683), each pane has a **link** icon at its top-right corner (all start linked — pan/zoom/rotate on one mirrors to the others; click it to unlink that pane — the icon flips to link-off — and move it independently, then re-link to rejoin without snapping; #1564, #1567), **Restore default view** is disabled until **Set as default view** has been clicked (#1567) and, once enabled, re-links any unlinked pane and returns every pane to its saved position (#1684), and the header leads with a **Home** breadcrumb — no `<h1>` title; the actions sit on the same line (the collection is unfiled) instead of the old "All collections" link (#1559, #1564). With three or four images added, **Assert:** all render in a 2×2 grid (up to the four-member cap), any linked pane's pan/zoom/rotate mirrors to every other linked pane, and **Set as default view** stores the layout without resetting the current view (#1561, #1566, #1567).
4. Switch to the library and copy the address bar (`?collection={id}`); open the URL in an incognito window logged in as a student. **Assert:** the public collection opens directly on the same view.
5. Back as the instructor, file the collection into a category: click the **pencil** at the end of the header breadcrumb (#1567) and pick a category in the dialog's **Category** picker (e.g. _Hematology → Lab 3_; #1566) → **Save**. Reopen it and **Assert:** the header breadcrumb reads _Home : Hematology : Lab 3 : ‹collection name› (N images)_ — the name and muted count trail the last link, like the image view (#1564) — and each link navigates Browse to that spot (#1559). **Assert:** the action buttons sharing the breadcrumb line on the right are Graph View / Manage Images only on synchronized collections (#1630, #2051; on sequence collections **Graph View** lives in the viewer panel's **Links** tab and Hide/Show lives in the Edit dialog) — no Edit button (the breadcrumb pencil), no Move, Owners, or Delete (Owners is the transfer-horizontal icon beside the "Managed by …" line; #1559, #1566, #1567). **Assert:** the edit dialog is the wider variant with the **Category** picker under the **Type** section, the **Visible to** audience radio, and a Hide/Show button beside the title (#1982, #2028); change the description and save. **Assert:** the detail header updates; below the breadcrumb row there is no type pill (#2048 — tiles and the table still carry it), a public collection mounts no access cue (#1979), the description sits on the left beside any cue, the owner line is right-aligned on that row (with **Show/Hide thumbnails** at the far right on sequence collections), and **Manage Images** is a solid contained button (#1564, #1567, #2048).
6. Delete path: reopen the editor via the breadcrumb **pencil** → **Delete Collection** at the bottom of the dialog. **Assert:** the first click only arms ("This action cannot be undone. Click again to confirm."); cancel instead, then recreate the flow later — or confirm on a throwaway collection and **Assert:** it disappears from the list (deleting the open collection returns to the list).
7. Click the transfer-horizontal icon beside the "Managed by …" line in the detail header. **Assert:** the dialog opens on the **User** radio with the instructor's row pre-checked in the checkbox table, a **Role** filter button offering **Students / Instructors** (no **Everyone** — that's admin-only), and Search and Program filter buttons beside it. Pick a program in the **Program** filter — **Assert:** only students in that program appear; the **Instructors** role ignores the program filter (group-picker parity). Switch **Role** to **Instructors**, find a colleague and check their row, then click **Change Owner(s)**. **Assert:** the card/detail header now lists both owners, and the new co-owner can edit the collection.
8. With both user owners in place, switch the same dialog to the **Program** radio and click a program chip. **Assert:** it becomes the filled, deletable chip (the chip's ✕ reverts it to outlined) and the "clears the user owners" hint shows; save via **Change Owner**. **Assert:** the header now shows the program as sole owner.
9. As `admin@example.ca`, delete that program (People → Programs). Reopen the Collections tab with the **Synchronized** Type chip and pick **Owner → No owner (orphaned)**. **Assert:** the collection is listed (tiles show no owner text — the facet is the orphan signal) and its public visibility still lets a student open it.
10. From the orphaned card's **Owners** overlay action, check an account in the user table and save via **Change Owner(s)** — **Assert:** the card leaves the orphaned list and the new owner can edit it again.
11. As `staff@example.ca`, open the **Collections** tab and pick the **Sequence** Type chip — **Assert:** every sequence collection is listed (staff see all like instructors) and the **New collection** button is present. Create a private **Sequence** collection, add an image, rename it via the breadcrumb **pencil**, and delete it via the editor's **Delete Collection** — all succeed (staff hold the same owner rights as students). **Assert:** no **Owners** action appears on the card (staff can never manage owners).
12. Still as staff, open the **Collections** tab and switch to the **Table** view (the old **Manage → Collections** page merged into it; `?page=manage-collections` opens here too). **Assert:** the table lists every collection (both types) with sortable columns and the filter facets (Name / Type / Owner / Visibility / Scope / Category); each row shows its category as a clickable Browse breadcrumb (#1567); Programs/Groups scope chips, Scope, ID, Visibility, and Created are opt-in via **Choose columns**. Click a row — **Assert:** it opens the collection view, not the editor. Click a row's **actions** (⋮) — **Assert:** staff see **View** (and **Edit** only where the API permits), never Owners/Delete — no row carries Move; filing moved into the edit dialog's **Category** picker and the Browse card's **Move** overlay (#1566). As an instructor, toggle a row's **Visibility** switch — **Assert:** hidden rows render greyscale like inactive image rows, as do rows filed under a hidden category (their switch is locked). Use **Choose columns** to hide a column — **Assert:** the choice persists after a reload. As `admin@example.ca`, repeat — **Assert:** **Manage owners** appears in the menu where permitted; refile a collection via **Edit → Category** and confirm it in Browse (undo via the snackbar).
13. **Manage dialog (#1566, #1567):** open the sequence collection and click **Manage Images** in the header. **Assert:** a "Manage Collection Images — {name}" dialog shows every member as a filmstrip-size thumbnail with its name; thumbnails wrap onto new rows rather than scrolling horizontally. Drag a thumbnail to a new position and drop — **Assert:** the order persists after a reload. Click **Multi-select** in the dialog header — **Assert:** tiles gain stock checkboxes at the corner and dragging is suspended; tick two members and click the dialog-wide **Remove 2 Selected Images** button at the bottom — **Assert:** both leave the draft in one step (#1567). Toggle **Multi-select** off — **Assert:** drag and the corner remove control are back. Click **Choose images** — **Assert:** the search modal opens in picker mode (checkboxes already on, no Select toggle) offering only the **Categories** and **Images** chips — both pre-applied, no other type or field chips; unticking both widens to all kinds. Tick individual images and a whole category — **Assert:** the category's entire subtree (sub-categories included) stages in registration order and lands at the end of the dialog grid. In the picker, **Assert:** **Select all**/**Unselect all** at the top-left toggles every listed row and stays pinned while the results scroll, the "N images selected" count covers each category's whole subtree, and **Cancel** sits at the bottom-right beside **Add to collection** and closes the picker. **Assert:** a matching category whose subtree holds no addable images does not appear in the picker results at all (no greyed-out checkbox), while the same search outside the picker still lists it. Also verify a tile's corner remove control (tooltip **Remove image**) removes that member, that **Cancel** beside **Done** closes the dialog without saving (confirming first if edits were staged), and that a focused tile reorders with Space + arrow keys (#1567).
14. **Hide/show (#1559, #1566, #2051):** as the instructor, open a **public** collection (Private can never be hidden), open the edit dialog via the breadcrumb **pencil**, click **Hide Collection** beside the edit dialog's title, and **Save** (the detail header carries no one-click Hide/Show button; the Collections table's Visibility switch also hides/shows directly). **Assert:** the detail controls desaturate and the grey **Hidden** access cue renders in the header (#1979 — detail surfaces carry the cue), the card desaturates with an eye-off marker (tiles keep that treatment instead of a separate cue), and the row in the Collections Table view shows the same marker. In an incognito student window, the collection's URL now answers 404 and it is gone from lists and Browse — unless the student owns it (a student owner still opens it). Reopen the edit dialog, click **Show Collection**, then **Save** — cancel the audience confirmation (the draft returns to hidden and nothing writes), then click **Show Collection** → **Save** → confirm to restore (unhiding to a Private draft saves directly without confirmation, #2052). Repeat from a Restricted audience: Hidden must retain its scope picks (they stay editable — the audience is kept, not frozen, #2028), and Show must name the restored audience. **Assert:** a student owner never sees the Hide/Show button (hide is curatorial), and `PATCH /api/collections/{id}` with only `{"hidden": true, "version": n}` answers 403 for students/staff but 200 for any admin/instructor.
15. **Tablet check:** repeat steps 3–4 at a tablet viewport (~768px) for both a synchronized and a sequence collection; **Assert:** panes/thumbnails stay usable, the **Open image** action and viewer controls remain reachable, and no horizontal overflow appears.
16. **Sequence viewer nav (#1561, #1564):** open a multi-image sequence collection. **Assert:** the thumbnail filmstrip sits **above** the viewer and the viewer region already has focus — pressing → steps to the next image and ← back, without clicking first — and the arrows keep stepping even after a dialog closes or a header action moves focus elsewhere (#1567). **Assert:** no Previous/Next buttons sit in a toolbar row; moving the pointer over the viewer fades in chevron buttons on the left and right edges (dimmed at the first/last image), and they fade out again after a couple of seconds idle or when the pointer leaves — while **Previous**/**Next**, the thumbnails, and the ←/→ arrow keys all still navigate. Click the viewer's full-screen button — **Assert:** moving the pointer fades the same chevrons in on the left and right edges, clicking **Next** steps the image while staying in full screen, and with the side panel open the right chevron stays clear of it (#1841). **Assert:** the left info drawer inside the viewport holds the member name and description (its toggle sits in the viewer's top-left corner, and its open state persists across reloads), the `n of N` position sits right-aligned on the filmstrip's edge, **Open** (launch icon) and a curator **Edit image details** pencil live in the side panel's Image details heading row (#2051), a second filmstrip bands the frame's top edge-to-edge in full screen regardless of the header's text-only Show/Hide thumbnails toggle with the corner toggles, info drawer, and open side panel dropping below it (#2051), and the current thumbnail's highlight ring frames it on all four sides.
    **Additional Sequence navigation checks (#1995):** with side panels and dialogs closed, press ←/→ in full screen and verify stepping preserves full screen. At the first available member, **Previous image** is disabled and ← does nothing; at the last, **Next image** is disabled and → does nothing — no wrap. Exit full screen and use enough members for the thumbnail strip to overflow: **Scroll thumbnails left/right** buttons appear only toward off-screen thumbnails and clicking them scrolls the strip. At each strip edge the outward button disappears; when all thumbnails fit, neither button appears.
17. **Conditional GET / ETag (#1619):** `GET /api/collections` returns `ETag` (`W/"collections-{revision}-{hash}"`), `Cache-Control: private, no-cache`, and `X-Browse-Revision` headers. Re-issue the identical request with `curl -H 'If-None-Match: <etag>'` — **Assert:** `304` with the same ETag and no body. Change any list parameter (`?page=2`, `?mine=true`, a different `q`) — **Assert:** a fresh `200` with a different ETag. Create/rename/move an unfiled collection or edit a member image — **Assert:** the previously stored ETag now yields `200`, not `304`.
18. **Graph View dialog (#1630):** open a sequence collection that shares images with another collection and click **Graph View** in the viewer panel's **Links** tab (on a synchronized collection it sits in the header before **Manage Images**) — **Assert:** it appears for a student viewer (no edit rights needed) and opens a dialog titled "‹name› — graph" with a single-item breadcrumb. **Assert:** 1st order draws the collection as the central hub with member-image spokes; switch the overlay toggle to **2nd** — **Assert:** related collections join with image→collection edges and shared images render accent-filled; **3rd** adds the members' category nodes. Click a related collection node — **Assert:** the title and breadcrumb move to it (`A › B`), the URL/detail do **not** change, and an **Open collection** action appears in the title row. Click the first breadcrumb crumb — **Assert:** the perspective pops back to the original collection. Click an image node — **Assert:** the dialog closes and the image opens in the normal viewer; navigate to a related collection and click **Open collection** — **Assert:** the dialog closes and the detail view jumps to that collection. Close and reopen — **Assert:** the stack resets to the page's collection and the order toggle defaults to 1st.
19. **Student markers:** open the **Collections** tab where a student-created collection exists (e.g. one from step 11). **Assert:** its Cards tile carries the marble-disc badge at the bottom-right of the cover image, and in **Graph** view the node draws as the badge artwork — paper disc, `#5B7A8A` marbling, slate rim — with a matching "Student collection" row in the legend. Open the collection — **Assert:** the student owner's name in the "Managed by" line is prefixed by the same disc (staff owners stay bare); the Table view's **Owner** column and the Owners dialog caption/picker show the same inline prefix. Also **Assert:** the smaller tile in the **My Collections** drawer shows no badge. In the **Filter by** bar pick **Scope → Student-curated** — **Assert:** only student-owned rows remain and a `Scope: Student-curated` chip shows; switch to **Instructor/admin-curated** — **Assert:** only badge-free rows remain (both selections together match everything).
20. **Manage images Collections column:** on the **Images** tab, open **Choose columns**. No collections option appears while collections are disabled. Otherwise enable **Linked Collections** (**Collections** without homes). Memberships are individual links, or `—` when empty. Click a name: its collection page opens without editing the image or changing filters. Check opening another link in a new tab. Select a collection in the **Filter by** bar: only matching members remain and the active filter chip appears. Hide the column and verify that its filter clears.
21. **Image details in the viewers (#1862):** open a sequence collection whose members are filed in a program/group-restricted category. **Assert:** the viewer's right panel opens via the sidebar toggle in its top-right corner; its **Image details** tab shows the member's Copyright, **Program(s)**/**Group(s)** (the names the browse breadcrumb shows), dates, dimensions and source-file rows plus the **Open** action (and an **Edit image details** pencil for curators, #2051). Step to the next member — **Assert:** the panel stays open and the tab shows the new member's metadata. Open an unfiled member — **Assert:** the Program/Group rows render as '—'. Open a synchronized collection and click a pane's "i" — **Assert:** only that pane's drawer opens; open a second pane's — **Assert:** both stay open independently, each showing its own member's metadata. Reload the page with a drawer or panel left open — **Assert:** it comes back open (open state persists per user until intentionally closed).
22. **Annotation editing in the sequence viewer (#1863):** as the instructor, open a sequence collection and click the canvas-edit (annotate) action in the member's viewer. **Assert:** the annotation toolbar appears, the drawer toggles disable (the marker edit dock closes if open), and drawing/placing an annotation marks the draft dirty. Click **Save & Exit** — **Assert:** the save completes, the annotation persists after a reload, and the same image in the regular `?image={id}` view (and any other collection containing it) shows the annotation. With unsaved edits, click the next thumbnail or a chevron — **Assert:** the "Discard annotation changes?" dialog appears; **Keep Editing** stays on the member with the draft intact, and a retry → **Discard Changes** switches and drops the draft. While a save is in flight — **Assert:** member navigation instead shows the "Please wait for the annotation save to finish." snack, and reloading the tab prompts the browser's leave confirmation. Draw rectangles and use the lock/unlock/clear overlay controls — **Assert:** they persist via the same member refresh. As a student (even one who can edit the collection itself) — **Assert:** no annotate/lock controls appear anywhere in the viewer.
23. **Collections page (#2102):** as the instructor, confirm no **Collections** tab in the app bar or compact drawer and no bottom **My collections** drawer on Browse, an open collection, or the viewer. Click the **Collections** icon immediately right of **Search** — **Assert:** the header reads "Collections" and the URL spells `?page=my-collections` (open `?page=collections` directly — **Assert:** it lands on the same page and the URL canonicalizes). The sections sit under **My Collections** / **Course Collections** tabs: My Collections shows unfiled rows whose tiles have **no move action** top-right; Course Collections shows filed rows, each card captioned with its category path and keeping its move action. The **Search my collections** box narrows both tabs live, the sort picker reorders them, and no FilterBar renders. Click a card's **Manage images** overlay action — **Assert:** the collection opens with its member-manager dialog up. Switch the toggle beside the tabs to **Table**/**Graph** — **Assert:** the fleet views and their FilterBar work as in steps 1/12, the tab strip stays visible with nothing selected, and clicking a tab returns to the sections. Edit a filed course collection and pick **Private** in Visible to — **Assert:** the option is enabled with no "- only you" descriptor, captioned "Collection will move from this category to the My Collections page", and the category picker disappears; Save unfiles it (it lands on the My Collections tab), while re-widening the audience before Save restores the original category. Click the app-bar icon again while on the page — **Assert:** the open detail closes and the list resets (the old tab's re-click contract). As `student@example.ca` — **Assert:** no tabs, no view toggle, one flat grid of owned collections, and creating past the per-type cap is refused with the cap notice. As `admin@example.ca` with an orphaned collection present (step 9/10) — **Assert:** the Admin page notice's **Review** button toggles the inline ownerless list and its per-row **Reassign…** flow completes with the row leaving the list. Back as the instructor, open **New collection** and select **Public** in Visible to — **Assert:** the **Category** picker's first row reads **None (top-level) category** as a selectable option with its add-child **+** on the right (no "+ New top-level category" row), the collapsed picker names that label rather than a "Select a category" placeholder, and picking it leaves **Create** disabled until a real category is chosen. Open an empty sequence collection — **Assert:** the "This collection has no images…" notice renders no **Graph View** button (an empty collection has no graph), while the all-members-restricted notice keeps it.

---

## Test Case 12: Collections in the Browse Hierarchy — Tiles, Filing, Drag-Add (UI)

**Purpose:** Walk the Browse-side collection surface and A1 promotion model
(#1583) — filed tiles nested inside categories, unfiled collections outside
Browse, move filing, mixed-tile reorder, and the image-onto-collection add
gesture. Requires `COLLECTIONS_ENABLED=true` and the seeded
**Italian Cathedrals** sequence collection (filed under _Architecture →
Italian_, public, instructor-owned). See
[docs/drag-and-drop.md](drag-and-drop.md) and
[docs/tile-ordering.md](tile-ordering.md).

1. Login as `instructor@example.ca`, open **Browse** at the root. **Assert:**
   no unfiled collection appears as a tile; the root tile-order scope contains
   categories and images only. Repeat Browse with admin, staff, and student
   accounts to confirm unfiled collections are absent for every role.
2. In the Collections tab's **Table** view, confirm an unfiled collection remains
   manageable and is available from the existing
   `GET /api/collections?uncategorized=true` unfiled queue. Filing it into a
   root-level category such as **Featured** makes it available in that
   category's Browse scope.
3. As instructor, check `GET /api/tile-order` with no
   `parent_category_id`: **Assert:** it omits all collection refs. A root
   `PUT /api/tile-order` containing only categories and images succeeds while
   unfiled collections exist; adding an unfiled collection ref returns
   **400** with `Collections not in scope`.
4. Open **Browse** → drill into _Architecture → Italian_. **Assert:** the
   Italian Cathedrals collection tile renders beside category and image tiles
   (same size and hover parameters), shows its icon-bearing type pill and
   image count — tiles carry no owner text; a program-owned collection shows
   a program chip beneath the type pill (#1567).
5. Open the collection tile. **Assert:** the sequence viewer loads and the
   URL carries `?collection={id}`; the header breadcrumb shows the collection's
   filed location (_Home : Architecture : Italian_) — each link navigates
   Browse to that scope (#1559).
6. Back on Browse, drag the collection tile past an image tile's centre.
   **Assert:** the mixed order persists after a reload (`PUT /api/tile-order`
   with `collection`/`image` refs in the category scope).
7. Drag the collection tile onto another category tile's **Move into
   category** zone (near half). **Assert:** the collection disappears from
   the current scope and appears inside the target category; undo via the
   snackbar to restore it.
8. Drag an image tile onto the filed collection tile's near half. **Assert:**
   the **Add to collection** overlay highlights; on drop the image count
   grows and a snackbar offers **Undo**. The far half still reorders normally.
   The **Add to Collection** dialog remains available for unfiled collections.
9. Click the collection card's **Move** button (admins/instructors only).
   Choose **None. Access in Collections.** **Assert:** the tile
   disappears from Browse and
   the snackbar says **Removed “<name>” from Browse**; Undo restores its
   previous category. File it back into _Italian_ using the dialog.
10. File a private collection into a category. **Assert:** a warning appears,
    not a block, with the exact text: “This collection is private. Students
    will not be able to see the images in this collection.” Selecting **None. Access in Collections.** hides
    the warning; public collections show no warning. In Bulk Edit, confirm
    the matching selected-private-count warning appears only for a changed,
    non-null category.
11. As the instructor (or a user-owner), click the collection tile's **Edit**
    pencil (right of the title, the category-tile convention). **Assert:** the
    shared `CollectionEditDialog` opens on the full record; rename and save —
    **Assert:** the tile repaints with the new name. Click the tile's
    **Set cover image** overlay icon (top-right, same spot as the category
    tile's card-image button). **Assert:** `CollectionCoverPickerModal` radios
    over the collection's visible members; pick a different member and **Save**
    — **Assert:** the tile cover swaps to the picked image. Reopen, pick the
    leading **None** row → **Save** — **Assert:** the tile renders the blank
    type-logo placeholder like an uncovered category. Reopen, pick
    **Automatic** → **Save** — **Assert:** the cover falls back to the first
    member.
12. On the Browse toolbar, click **New collection** (between **Add Category**
    and **Add Images**). **Assert:** `CollectionEditDialog` opens in create
    mode with **Visible to** defaulting to **Private** and no category filed
    (#2047). Pick **Public** — **Assert:** the current
    category is filed in the **Category** picker; create — **Assert:** the new
    tile lands in this Browse scope.
13. Login as `student@example.ca` and browse to _Italian_. **Assert:** the
    public collection tile is visible and opens, but no **Move** affordance
    renders on it (filing is curatorial); students no longer have a root-tile
    drag-add path to their own unfiled collections.
14. With `COLLECTIONS_ENABLED=false`, restart and reload Browse. **Assert:**
    no collection tiles render anywhere, reordering works on categories and
    images alone, and `GET /api/categories/tree` nodes carry empty
    `collections` lists.

## Test Case 13: My Collections Browse Drawer (UI) — retired

Retired by collection homes (#2102; flag removed in #2104): the bottom
**My collections** drawer no longer renders anywhere — its owned feed
became the unpaged My Collections page content (Test Case 12's step 23
covers the replacement page).

---

User-authenticated endpoints require a valid JWT bearer token in the
`Authorization` header. `POST /api/auth/login` and `POST /api/auth/password-setup`
do not require a bearer token; password setup instead requires a purpose-scoped
setup token in the request body. Other public/credential-scoped exceptions are
listed in the table below and in [unauthenticated routes](unauthenticated-routes.md).

Collections gate: all `/api/collections*` routes and the two image collection
reads below return 404 when `COLLECTIONS_ENABLED=false`, or for students when
`COLLECTIONS_STUDENT_ACCESS=false`, including owners. Non-student permissions
are unchanged by the student gate. See Test Case 9b.

Password setup regression coverage lives in `backend/tests/test_password_setup.py`:
admin-only minting, nonce rotation, configured expiry, inactive/OIDC/passworded
guards, public redemption, replay rejection, malformed/expired/wrong-purpose
tokens, bearer rejection, password validation, structured events, and separate
per-IP/per-subject throttling. Run `cd backend && poetry run pytest` for the full
coverage gate. See [password setup](password-setup.md) for the API/error contract.

The consolidated [password-management runbook](password-management.md) covers
credential state, administrator recovery and stable rollout. The existing
endpoint-role table below already includes admin mint, public app-credential
redemption and authenticated self-change; keep those entries rather than adding
duplicate routes.

`backend/tests/test_change_password.py` verifies forced-change blocking (including
role dependency inheritance), `/auth/me` recovery, successful password changes
and 422 `password_unchanged` rejection after current-password verification
(without clearing the forced-change flag),
and reopening protected endpoints, current/new-password validation, throttling
before password verification, and structured success/failure events. Download
cookie and synthetic bearer enforcement are covered in `test_router_admin.py`
and `test_telemetry.py`. Existing tile tokens retain the bounded expiry window
documented in [user deactivation](user-deactivation.md).

Frontend password flows are covered in `passwordSession.test.tsx`,
`passwordErrors.test.ts`, `components/PasswordSetupScreen.test.tsx`,
`components/ChangePasswordDialog.test.tsx`, `components/ForcedPasswordChangeScreen.test.tsx`, and
`components/AppShell.test.tsx`. Manually verify:

- Paste a setup link into an already-open signed-in tab: capture and strip the
  token, preserve unrelated parameters, and discard the old session even if its
  `/auth/me` validation is still in flight.
- Open a fresh `/#password_setup=<token>` link: the fragment is removed, matching
  passwords redeem once, and the returned session opens the app without another
  login. Reloading the cleaned page requires reopening the original link.
- Try expired/replaced, disabled, already-passworded, and throttled links:
  actionable inline messages appear, with **Sign in instead** available.
- Only local, unlinked accounts see **Change password** in the profile menu;
  the admin **Update** item remains unchanged. Wrong-current, unchanged-password,
  minimum-length, UTF-8 byte-limit, mismatch, and rate-limit failures stay inline.
- Flag an account: login and reload render the forced-change screen without
  navigation. Flag a signed-in account and trigger a protected request: the
  same gate appears on 403 `password_change_required`, but not an unrelated 403.
- Complete the change: `/auth/me` is refreshed, navigation reopens, and a success
  snackbar appears. A failed refresh can be retried without changing again.
  Sign out from the forced screen clears the session.

Storybook includes fresh, submitting, and error setup states, the change dialog,
confirmation mismatch, and the forced screen; check desktop/mobile and both
themes. See [password management](password-setup.md#frontend-password-management).

**Access levels (epic #1975 §5/§7) change several rows below uniformly:**
a `visibility='private'` collection or Board is
visible only to its user owners for _every_ role — admins get **404** like
any non-owner on reads and writes alike (program ownership never grants
Private access), and a
Marker reachable only through another owner's private Board is likewise
404 for every non-owner role. `board_ids` on Marker payloads list
caller-visible Boards only, and a student's image drawer omits
`public`-source rows. **Admin opt-in (#1984):** every collection, Board
and Marker read/write endpoint accepts `?admin_access=true` — it admits
an admin to Private items they do not own and lets the
usual admin write authority apply (403 for non-admins).

| Method | Endpoint                                                                                                  | Auth Required | Minimum Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------ | --------------------------------------------------------------------------------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | /api/auth/login                                                                                           | No            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| POST   | /api/auth/password-setup                                                                                  | No            | — (purpose-scoped setup token required; app-credential)                                                                                                                                                                                                                                                                                                                                                                                                                                |
| GET    | /api/auth/me                                                                                              | Yes           | any authenticated role; allowed while password change is required                                                                                                                                                                                                                                                                                                                                                                                                                      |
| POST   | /api/auth/change-password                                                                                 | Yes           | any authenticated local role; allowed while password change is required                                                                                                                                                                                                                                                                                                                                                                                                                |
| GET    | /api/health                                                                                               | No            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| GET    | /api/features                                                                                             | No            | — (deployment feature flags, e.g. `collections`)                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| GET    | /api/health/ready                                                                                         | No            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| GET    | /api/health/storage                                                                                       | No            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| GET    | /api/health/queue                                                                                         | No            | — ‡                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| GET    | /api/_probe                                                                                               | No            | — (internal readiness canary via included router; nginx-blocked on the public ingress)                                                                                                                                                                                                                                                                                                                                                                                                 |
| GET    | /api/categories/                                                                                          | Yes           | student                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| POST   | /api/categories/                                                                                          | Yes           | instructor                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| GET    | /api/categories/tree                                                                                      | Yes           | student                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| GET    | /api/categories/{id}                                                                                      | Yes           | student                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| PATCH  | /api/categories/{id}                                                                                      | Yes           | instructor (including `custom_cover`)                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/covers/{kind}/{id}/{key}                                                                             | Cover bearer  | Short-lived cover token issued for the visible category or collection and exact upload version; header only                                                                                                                                                                                                                                                                                                                                                                            |
| DELETE | /api/categories/{id}                                                                                      | Yes           | instructor (live subtree images are soft-deleted to the bin in the same transaction; 409 `category_has_collections` while the subtree still contains a collection — convert or remove it first, #2096)                                                                                                                                                                                                                                                                                 |
| GET    | /api/categories/{id}/delete-impact                                                                        | Yes           | instructor (preflight for the delete confirmation: sub-category/image counts, the collections blocking the delete (409), and the linked-elsewhere warning lookup for the images that would bin, #2096)                                                                                                                                                                                                                                                                                 |
| POST   | /api/categories/{id}/convert-to-collection                                                                | Yes           | instructor (leaf categories only — 422 `category_not_convertible` for root-level categories, sub-categories, collections filed in it, or in-flight uploads/imports targeting it; the images become homed members of the new sequence collection, #2096)                                                                                                                                                                                                                                |
| GET    | /api/images/                                                                                              | Yes           | student (uploaded_by_name is admin/instructor-only; `home_collection_id` filters to images homed in that collection — "in collection X", visibility-clause-gated; rows carry `location`)                                                                                                                                                                                                                                                                                               |
| POST   | /api/images/                                                                                              | Yes           | instructor                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| GET    | /api/images/{id}                                                                                          | Yes           | student                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| GET    | /api/images/{id}/source-info                                                                              | Yes           | student (uploaded_by_name/uploaded_by_role are admin/instructor-only)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/images/{id}/markers                                                                                  | Yes           | student (image visibility plus source-tagged Markers; 404 when image invisible or `MARKERS_ENABLED=false`)                                                                                                                                                                                                                                                                                                                                                                             |
| GET    | /api/boards                                                                                               | Yes           | student (visible Boards only; q/visibility/hidden/owner_user_id/owner_program_id/orphaned/sort/order/paging — `sort=visibility` orders Private, Hidden, Restricted, Public; `orphaned=true` is admin-only → 403; all Board/Marker reads require `MARKERS_ENABLED=true`)                                                                                                                                                                                                                |
| GET    | /api/boards/{id}                                                                                          | Yes           | student (404 when invisible; only visible Markers in Board order)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| GET    | /api/markers                                                                                              | Yes           | student (image + ownership/Board visibility; board/image/favourite/scope filters)                                                                                                                                                                                                                                                                                                                                                                                                      |
| GET    | /api/markers/{id}                                                                                         | Yes           | student (404 when missing, image invisible, or neither owned nor on a visible Board; renewing thumbnail and conditional ETag)                                                                                                                                                                                                                                                                                                                                                          |
| POST   | /api/boards                                                                                               | Yes           | student (own cap 10; private/public all roles; `hidden` and `restricted` admin/instructor only — restricted needs ≥1 program/group target, else 422)                                                                                                                                                                                                                                                                                                                                   |
| PATCH  | /api/boards/{id}                                                                                          | Yes           | Board editor; scope changes require scope authority + restricted needs a target; `hidden`-only body needs `can_hide_board` (any admin/instructor); scope fields locked while hidden for callers without hide authority; version or If-Match required                                                                                                                                                                                                                                   |
| DELETE | /api/boards/{id}                                                                                          | Yes           | Board delete authority; If-Match; orphan Markers/files cleaned after commit                                                                                                                                                                                                                                                                                                                                                                                                            |
| PUT    | /api/boards/order                                                                                         | Yes           | editor of every listed Board; per-item versions                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| PUT    | /api/boards/{id}/owners                                                                                   | Yes           | Board transfer authority (admin or owning/program instructor)                                                                                                                                                                                                                                                                                                                                                                                                                          |
| POST   | /api/boards/{id}/transfer                                                                                 | Yes           | Board transfer authority; instructors may target own programs                                                                                                                                                                                                                                                                                                                                                                                                                          |
| POST   | /api/markers                                                                                              | Yes           | student (own cap 200; image visible and every assignment Board editable)                                                                                                                                                                                                                                                                                                                                                                                                               |
| PATCH  | /api/markers/{id}                                                                                         | Yes           | Marker owner/admin; assignments preserve non-editable-Board links; version or If-Match                                                                                                                                                                                                                                                                                                                                                                                                 |
| DELETE | /api/markers/{id}                                                                                         | Yes           | Marker owner/admin; If-Match                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| PUT    | /api/markers/order                                                                                        | Yes           | Marker owner/admin for every listed item; per-item versions                                                                                                                                                                                                                                                                                                                                                                                                                            |
| PUT    | /api/images/{id}/markers/order                                                                            | Yes           | Marker owner/admin for every listed item (all must belong to the image); per-item versions; 404 on invisible image                                                                                                                                                                                                                                                                                                                                                                     |
| PUT    | /api/markers/{id}/favourite                                                                               | Yes           | student (any caller passing `can_view_marker`; idempotent per-user star; no `Marker.version` bump; 404 when invisible/missing)                                                                                                                                                                                                                                                                                                                                                         |
| DELETE | /api/markers/{id}/favourite                                                                               | Yes           | student (any caller passing `can_view_marker`; idempotent unstar; prunes unbacked `is_pointer` Board links; 404 when invisible/missing)                                                                                                                                                                                                                                                                                                                                                |
| PUT    | /api/markers/{id}/owners                                                                                  | Yes           | Marker owner/admin; nonempty active-user owners                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| POST   | /api/boards/{id}/markers                                                                                  | Yes           | Board editor + `can_view_marker` (non-editors of the Marker must also user-own the Board and have favourited the Marker → `is_pointer=true`, else 422; duplicate 422; parent Board version or If-Match)                                                                                                                                                                                                                                                                                |
| PUT    | /api/boards/{id}/markers/order                                                                            | Yes           | Board editor (need not own Markers); parent Board version                                                                                                                                                                                                                                                                                                                                                                                                                              |
| DELETE | /api/boards/{id}/markers/{marker_id}                                                                      | Yes           | Board editor; parent If-Match; last authoritative Board removal 422 (pointer removal leaves favourite intact)                                                                                                                                                                                                                                                                                                                                                                          |
| GET    | /api/images/{id}/collections                                                                              | Yes           | student (visibility-filtered; 404 if image invisible, `COLLECTIONS_ENABLED=false`, or student with `COLLECTIONS_STUDENT_ACCESS=false`; `admin_access=true` admits others' Private memberships for admins)                                                                                                                                                                                                                                                                              |
| GET    | /api/images/collections-map                                                                               | Yes           | student (bulk membership; collection and image visibility-filtered; 404 when `COLLECTIONS_ENABLED=false`, or student with `COLLECTIONS_STUDENT_ACCESS=false`; `admin_access=true` admits others' Private memberships for admins)                                                                                                                                                                                                                                                       |
| PATCH  | /api/images/{id}                                                                                          | Yes           | instructor (Move Image: destination `category_id` or `home_collection_id`, never both; explicit null home → Browse root; `keep_link` retains membership on move-out; 422 `invalid_home_collection`/`move_required` — epic #2091)                                                                                                                                                                                                                                                       |
| DELETE | /api/images/{id}                                                                                          | Yes           | instructor (soft delete to the recycle bin; permanent removal only via bin purge)                                                                                                                                                                                                                                                                                                                                                                                                      |
| PATCH  | /api/images/bulk                                                                                          | Yes           | instructor (Bulk Edit; same collection-home destination semantics as PATCH /api/images/{id}, applied per image in the batch)                                                                                                                                                                                                                                                                                                                                                           |
| DELETE | /api/images/bulk                                                                                          | Yes           | instructor (soft delete to the recycle bin; permanent removal only via bin purge)                                                                                                                                                                                                                                                                                                                                                                                                      |
| POST   | /api/images/{id}/replace                                                                                  | Yes           | instructor (metadata `category_id` on a homed image → 422 `move_required` — homed images re-file only via Move Image)                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/source-images/upload                                                                                 | Yes           | instructor (destination `category_id` or `home_collection_id`, never both → 400; home validated before bytes land — 422 `invalid_home_collection`, 403 without edit authority)                                                                                                                                                                                                                                                                                                         |
| POST   | /api/admin/bulk-import/                                                                                   | Yes           | instructor (batch destination `category_id` or `home_collection_id`, never both → 400; same home validation as upload; 409 while another import is active)                                                                                                                                                                                                                                                                                                                             |
| POST   | /api/images/{id}/counts                                                                                   | Yes           | student (all roles; same image visibility gate as `GET /api/images/{id}`; 409 `tiles_not_ready`, 422 `invalid_selection`/`selection_too_large`, 429 cap, 503 no live counting worker)                                                                                                                                                                                                                                                                                                  |
| GET    | /api/counts/{job_id}                                                                                      | Yes           | student (all roles; job owner only — 404 for other users and after Redis TTL expiry)                                                                                                                                                                                                                                                                                                                                                                                                   |
| DELETE | /api/counts/{job_id}                                                                                      | Yes           | student (all roles; job owner only — 404 for other users; idempotent 204)                                                                                                                                                                                                                                                                                                                                                                                                              |
| GET    | /api/tile-order                                                                                           | Yes           | instructor                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| PUT    | /api/tile-order                                                                                           | Yes           | instructor                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| GET    | /api/tiles/{source_image_id}/{path}                                                                       | Yes           | valid tile token (image-scoped `purpose="tile"`, or `purpose="thumb"` for `thumbnail.jpeg` only — from `card_thumb` URLs, #1609)                                                                                                                                                                                                                                                                                                                                                       |
| GET    | /api/tiles-auth (nginx `auth_request` validator; 204/401/403)                                             | Yes           | valid tile token (`thumb` purpose additionally path-restricted)                                                                                                                                                                                                                                                                                                                                                                                                                        |
| GET    | /api/users/                                                                                               | Yes           | staff ¶                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| POST   | /api/users/                                                                                               | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/users/{id}/password-setup-link                                                                       | Yes           | admin (app-authz)                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| GET    | /api/users/{id}                                                                                           | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| PATCH  | /api/users/{id}                                                                                           | Yes           | admin (demoting/deactivating the last eligible owner of a collection that holds images → 409 `reassign_required` with the stranded collections; retry with body `reassign_to_user_id` to transfer ownership in the same write — #2097)                                                                                                                                                                                                                                                 |
| DELETE | /api/users/{id}                                                                                           | Yes           | admin (same ownership guard → 409 `reassign_required`; retry with `?reassign_to_user_id=` query param — #2097)                                                                                                                                                                                                                                                                                                                                                                         |
| PATCH  | /api/users/bulk/program                                                                                   | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| PATCH  | /api/users/bulk/role                                                                                      | Yes           | admin (demotions run the #2097 ownership guard → 409 `reassign_required`; retry with body `reassign_to_user_id`)                                                                                                                                                                                                                                                                                                                                                                       |
| PATCH  | /api/users/bulk/active                                                                                    | Yes           | admin (deactivations run the #2097 ownership guard → 409 `reassign_required`; retry with body `reassign_to_user_id`)                                                                                                                                                                                                                                                                                                                                                                   |
| DELETE | /api/users/bulk                                                                                           | Yes           | admin (#2097 ownership guard → 409 `reassign_required`; retry with body `reassign_to_user_id`)                                                                                                                                                                                                                                                                                                                                                                                         |
| GET    | /api/programs/                                                                                            | Yes           | student                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| GET    | /api/programs/{id}                                                                                        | Yes           | student                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| POST   | /api/programs/                                                                                            | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| PATCH  | /api/programs/{id}                                                                                        | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| DELETE | /api/programs/{id}                                                                                        | Yes           | admin (#2097 ownership guard for program-owned collections that hold images → 409 `reassign_required`; retry with `?reassign_to_user_id=` query param)                                                                                                                                                                                                                                                                                                                                 |
| GET    | /api/groups/                                                                                              | Yes           | instructor                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| POST   | /api/groups/                                                                                              | Yes           | instructor                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| GET    | /api/groups/{id}                                                                                          | Yes           | instructor                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| PATCH  | /api/groups/{id}                                                                                          | Yes           | instructor †                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| DELETE | /api/groups/{id}                                                                                          | Yes           | instructor †                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| GET    | /api/groups/{id}/members                                                                                  | Yes           | instructor                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| POST   | /api/groups/{id}/members/bulk                                                                             | Yes           | instructor †                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| DELETE | /api/groups/{id}/members/bulk                                                                             | Yes           | instructor †                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| POST   | /api/groups/{id}/members/{user_id}                                                                        | Yes           | instructor †                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| DELETE | /api/groups/{id}/members/{user_id}                                                                        | Yes           | instructor †                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| GET    | /api/groups/{id}/instructors                                                                              | Yes           | instructor                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| POST   | /api/groups/{id}/instructors/bulk                                                                         | Yes           | instructor †                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| DELETE | /api/groups/{id}/instructors/bulk                                                                         | Yes           | instructor †                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| POST   | /api/groups/{id}/instructors/{user_id}                                                                    | Yes           | instructor †                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| DELETE | /api/groups/{id}/instructors/{user_id}                                                                    | Yes           | instructor †                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| GET    | /api/collections                                                                                          | Yes           | student (`orphaned=true`: admin); params `q`, `visibility`, `hidden`, `category_id`, `student_curated`, `sort` (`visibility` orders Private, Hidden, Restricted, Public), `direction`, `page`/`page_size` (#1631, `X-Total-Count` header); all `/api/collections*` routes use the deployment/student gate above                                                                                                                                                                        |
| GET    | /api/collections/owners                                                                                   | Yes           | student (distinct visible owners; `type`, plus `domain` on list, owners and inventory graph when enabled)                                                                                                                                                                                                                                                                                                                                                                              |
| GET    | /api/collections/ownerless-summary                                                                        | Yes           | admin (`{total, holds_images, links_only}` counts of ownerless collections; unflagged — #2097)                                                                                                                                                                                                                                                                                                                                                                                         |
| GET    | /api/collections/{id}                                                                                     | Yes           | student (404 if not visible)                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| GET    | /api/collections/graph                                                                                    | Yes           | student (server-side visibility-filtered; `order=1`, `2` or `3`, other values 422)                                                                                                                                                                                                                                                                                                                                                                                                     |
| GET    | /api/collections/{id}/graph                                                                               | Yes           | student (404 if not visible; `order=1`, `2` or `3`, other values 422)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/collections/{id}/linked-elsewhere                                                                    | Yes           | student (404 if not visible; linking collections the caller may view are named, the rest counted in `hidden_count` — epic #2091)                                                                                                                                                                                                                                                                                                                                                       |
| POST   | /api/collections                                                                                          | Yes           | student (all roles unfiled; instructor for filed or Restricted with authorized targets; `private`+`category_id`/`hidden` → 422); domains on: Personal defaults Private, Course Public + Visible; slot/seeding fields require `MARKERS_ENABLED` and visible sources                                                                                                                                                                                                                     |
| PATCH  | /api/collections/{id}                                                                                     | Yes           | student (co-owner for content fields — staff included; uploading `custom_cover` requires instructor/admin and edit rights; scope fields need admin / instructor / sole student-or-staff owner, curator-level rules as POST, and are locked to non-hide-authority callers while `hidden`; `private` on a filed collection → 422 `private_collection_filed`)                                                                                                                             |
| DELETE | /api/collections/{id}                                                                                     | Yes           | student (sole user-owner, no program owner — staff follow the same rule / instructor of owning program / admin; 404 if not visible; images the collection holds move to the recycle bin in the same transaction — only in-flight uploads/imports block, 422 `collection_holds_images`, #2096)                                                                                                                                                                                          |
| GET    | /api/collections/{id}/delete-impact                                                                       | Yes           | student (same delete authority as DELETE; 404 if not visible; homed/linked member counts plus the linked-elsewhere warning for the delete confirmation, #2096)                                                                                                                                                                                                                                                                                                                         |
| GET    | /api/collections/{id}/convert-to-category-impact                                                          | Yes           | instructor (edit authority; preflight for the conversion confirmation — linked members that would drop, saved views/labels discarded, linked-elsewhere warning, #2096)                                                                                                                                                                                                                                                                                                                 |
| POST   | /api/collections/{id}/convert-to-category                                                                 | Yes           | instructor (edit authority; sequence collections only — 422 `collection_not_convertible`, also for sibling-label collisions or a student co-owner on a Hidden/Restricted collection; in-flight writes block with 422 `collection_holds_images`; linked members drop with the collection and are reported, #2096)                                                                                                                                                                       |
| POST   | /api/collections/move-linked-originals                                                                    | Yes           | instructor (edit authority on each eligible destination; existing links only; stale plan rejects the entire batch with 409)                                                                                                                                                                                                                                                                                                                                                            |
| GET    | /api/collections/duplicates-report                                                                        | Yes           | instructor (role-scoped, not ownership-scoped; filed sequence collections whose live members all share one home category, each classified exact-copy / difference counts; #2103)                                                                                                                                                                                                                                                                                                       |
| POST   | /api/collections/{id}/absorb-category                                                                     | Yes           | instructor (role-scoped; one transaction — images re-home keeping order/saved views/labels, restrictions + Hidden carry without widening, collection refiles to the category's parent at its tile position, emptied category deleted, access unchanged; 422 `collection_not_exact_copy` unless exact copy — also when filed outside the category's parent, student/staff owners present, or the own audience differs (non-widening guards); 409 on mid-validation member drift, #2103) |
| PATCH  | /api/collections/bulk                                                                                     | Yes           | admin / instructor (curatorial fields only: `hidden`, `category_id` refile; 422 `private_collection_filed`/`private_hidden` over Private rows)                                                                                                                                                                                                                                                                                                                                         |
| DELETE | /api/collections/bulk                                                                                     | Yes           | student (`can_delete_collection` on every id — sole user-owner / instructor of owning program / admin; 404 if not visible)                                                                                                                                                                                                                                                                                                                                                             |
| PUT    | /api/collections/{id}/images                                                                              | Yes           | student (owner/co-owner, owning-program instructor, admin); slot/seeding payloads additionally require MARKERS_ENABLED; source Board/Marker visibility is rechecked                                                                                                                                                                                                                                                                                                                    |
| PUT    | /api/collections/{id}/viewport                                                                            | Yes           | student (owner/co-owner, owning-program instructor, admin); OCC version required; slot_viewports additionally require MARKERS_ENABLED and visible member slots                                                                                                                                                                                                                                                                                                                         |
| POST   | /api/collections/{id}/move                                                                                | Yes           | admin / instructor (any — filing is curatorial, not ownership-bound; 422 `private_collection_filed` filing a Private collection; unfiling a collection that holds images lands it Hidden — course → personal conversion, #2096)                                                                                                                                                                                                                                                        |
| PUT    | /api/collections/{id}/owners                                                                              | Yes           | admin / instructor (co-owner or in owning program) — replaces the user-owner set ¤                                                                                                                                                                                                                                                                                                                                                                                                     |
| POST   | /api/collections/{id}/transfer                                                                            | Yes           | admin / instructor (co-owner or in owning program, to own program) — program owner only ¤                                                                                                                                                                                                                                                                                                                                                                                              |
| GET    | /api/announcements/broadcast                                                                              | No            | — (live `everyone` banner posts)                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| GET    | /api/announcements/?scope=inbox                                                                           | Yes           | student (audience-filtered)                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| GET    | /api/announcements/?scope=mine                                                                            | Yes           | instructor (own + co-managed-group posts; admin sees all)                                                                                                                                                                                                                                                                                                                                                                                                                              |
| POST   | /api/announcements/                                                                                       | Yes           | instructor (targeted to own programs/managed groups; `everyone`/`staff`/`release`/`warning` admin only)                                                                                                                                                                                                                                                                                                                                                                                |
| PATCH  | /api/announcements/{id}                                                                                   | Yes           | instructor (author or admin)                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| DELETE | /api/announcements/{id}                                                                                   | Yes           | instructor (author or admin)                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| PUT    | /api/announcements/{id}/seen                                                                              | Yes           | student (404 if not visible)                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| PUT    | /api/announcements/{id}/reactions/{emoji}                                                                 | Yes           | student (live + visible posts; allowlisted emoji else 422)                                                                                                                                                                                                                                                                                                                                                                                                                             |
| DELETE | /api/announcements/{id}/reactions/{emoji}                                                                 | Yes           | student (live + visible posts)                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| POST   | /api/media/                                                                                               | Yes           | instructor (images ≤10 MB jpeg/png/webp/gif, video ≤50 MB mp4/webm; 415/413 otherwise)                                                                                                                                                                                                                                                                                                                                                                                                 |
| GET    | /api/media/{id}                                                                                           | Token         | — (signed media token in `?token=`; 401 missing/invalid, 403 wrong id, 404 unknown/traversal)                                                                                                                                                                                                                                                                                                                                                                                          |
| GET    | /api/admin/version                                                                                        | Yes           | student (all roles; versions shown in the About dialog, #1963)                                                                                                                                                                                                                                                                                                                                                                                                                         |
| GET    | /api/admin/export                                                                                         | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/admin/import                                                                                         | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/admin/tasks/rebuild-tiles                                                                            | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/admin/tasks/{task_id}/download-token (mints path-scoped `HttpOnly` download cookie; 204)             | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/admin/tasks/{task_id}/download (streams result file)                                                 | Yes           | valid admin download cookie (task-bound, 60 s TTL, cleared on success)                                                                                                                                                                                                                                                                                                                                                                                                                 |
| GET    | /api/admin/backups/snapshots                                                                              | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/admin/backups/snapshots/{name}/manifest                                                              | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/admin/tasks/file-restore                                                                             | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/admin/tasks/{task_id}/upload (status for resumable upload)                                           | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| PUT    | /api/admin/tasks/{task_id}/upload (raw `application/octet-stream`; multipart/form-data rejected with 415) | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| PATCH  | /api/admin/tasks/{task_id}/upload (raw chunk; `Upload-Offset` + `Upload-Length` headers)                  | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/admin/tasks/{task_id}/upload/finalize (finalize chunked upload)                                      | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/admin/tasks/files-import/archives                                                                    | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/admin/tasks/files-import/archive-retention                                                           | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/admin/tasks/files-import/rerun                                                                       | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| DELETE | /api/admin/tasks/files-import/archives/{archive_task_id}                                                  | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/admin/tasks/backup-archives                                                                          | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| DELETE | /api/admin/tasks/backup-archives/{task_id}/{artifact_role}                                                | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/admin/recycle-bin/images                                                                             | Yes           | admin (paged, newest first; `thumb` carries a thumbnail-only token)                                                                                                                                                                                                                                                                                                                                                                                                                    |
| POST   | /api/admin/recycle-bin/images/restore                                                                     | Yes           | admin (404 if an id is not binned; 422 `original_category_missing` when no destination is given and the original home is gone or ineligible; `collection_id` homes every image in that collection; `fallback_category_id` refiles only orphaned images; overflowing synchronized memberships dropped + reported)                                                                                                                                                                       |
| DELETE | /api/admin/recycle-bin/images                                                                             | Yes           | admin (`image_ids` or `all=true` required; permanent — removes rows and files)                                                                                                                                                                                                                                                                                                                                                                                                         |
| POST   | /api/measurement-findings/scan                                                                            | Yes           | instructor (admin/instructor; queue next 1–50 unscanned images, or `all`/`rescan` for whole-library and stale-detector passes; stored scales recorded as authoritative)                                                                                                                                                                                                                                                                                                                |
| GET    | /api/measurement-findings                                                                                 | Yes           | instructor (admin/instructor; list findings by status and category; sortable by image, category path, objective, proposed scale or confidence)                                                                                                                                                                                                                                                                                                                                         |
| GET    | /api/measurement-findings/scan-progress                                                                   | Yes           | instructor (admin/instructor; scan progress for queued image IDs; `min_finding_id` tracks rescans)                                                                                                                                                                                                                                                                                                                                                                                     |
| GET    | /api/measurement-findings/categories                                                                      | Yes           | instructor (admin/instructor; categories holding findings in a status, with full paths and counts)                                                                                                                                                                                                                                                                                                                                                                                     |
| POST   | /api/measurement-findings/{id}/approve                                                                    | Yes           | instructor (admin/instructor; optional corrected scale, unit or objective; merges into image metadata)                                                                                                                                                                                                                                                                                                                                                                                 |
| POST   | /api/measurement-findings/{id}/reject                                                                     | Yes           | instructor (admin/instructor)                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| GET    | /api/measurement-findings/scan-remaining                                                                  | Yes           | instructor (admin/instructor; unprocessed scan-candidate count for whole-library scans)                                                                                                                                                                                                                                                                                                                                                                                                |
| POST   | /api/measurement-findings/{id}/reset                                                                      | Yes           | instructor (admin/instructor; returns approved/rejected to pending; reverts the approval's scale)                                                                                                                                                                                                                                                                                                                                                                                      |
| POST   | /api/measurement-findings/{id}/preview                                                                    | Yes           | instructor (admin/instructor; read-only detection preview under candidate tuning; `include=outline` also returns the component-mask PNG)                                                                                                                                                                                                                                                                                                                                               |
| PATCH  | /api/measurement-findings/{id}                                                                            | Yes           | instructor (admin/instructor; persist tuned detection params on a pending finding and re-propose under them)                                                                                                                                                                                                                                                                                                                                                                           |
| POST   | /api/measurement-findings/{id}/rescan                                                                     | Yes           | instructor (admin/instructor; re-runs detection, superseding the image's live findings)                                                                                                                                                                                                                                                                                                                                                                                                |
| POST   | /api/measurement-findings/approve                                                                         | Yes           | instructor (admin/instructor; bulk approve at proposed scale)                                                                                                                                                                                                                                                                                                                                                                                                                          |
| GET    | /api/jobs/ (list, read-only)                                                                              | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/jobs/{job_id} (single job supervisor state, read-only; no items)                                     | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/jobs/{job_id}/items (bounded keyset-paginated item inspection)                                       | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET    | /api/jobs/rebuild-tiles (parallel-rebuild capability probe)                                               | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/jobs/rebuild-tiles (create durable rebuild job; 409 when disabled/active)                            | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/jobs/{job_id}/cancel (idempotent rebuild cancellation)                                               | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/jobs/{job_id}/items/{item_id}/retry (requeue one failed rebuild item)                                | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/jobs/{job_id}/retry-failed (requeue all failed rebuild items)                                        | Yes           | admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST   | /api/telemetry/events (frontend observability event ingestion)                                            | Yes           | any authenticated user                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| POST   | /api/telemetry/synthetic-result **§** (synthetic monitor journey result)                                  | Yes           | synthetic account **or** `X-Synthetic-Ingest-Token` shared secret                                                                                                                                                                                                                                                                                                                                                                                                                      |

The row marked **§** accepts either the synthetic monitor account's Bearer JWT
(account must carry `metadata_.synthetic = true`) or the operator-provisioned
`X-Synthetic-Ingest-Token` shared secret, checked first and validated without a
database connection so result submission survives auth/DB outages (#1495).
Unauthenticated requests and requests presenting both an invalid token and an
invalid JWT return 401; a valid JWT from a non-synthetic account returns 403.
The path also gained a dedicated sliding-window rate limit with this change
(`rate:synthetic-ingest`, 30 requests per 60 s, fail-open when Redis is down),
bounding abuse of a leaked token — an excess returns 429. See
[synthetic-monitoring.md](synthetic-monitoring.md).

All `/api/groups/` endpoints require the `admin` or `instructor` role (read
endpoints are open to any instructor). Rows marked **†** are mutations that
additionally require **manage authority** on that specific group: admins manage
any group; instructors manage only groups they co-own (403 otherwise). Group
members must be students and instructors must be instructors (**422** on role
mismatch); creating a duplicate group name, deleting a group still attached to a
category, or removing a group's last instructor all return **409**. See
[groups.md](groups.md) for the full model, authorization, and API details, and
[category-visibility-and-programs.md](category-visibility-and-programs.md) for
the dual-gate visibility evaluation.

Rows marked **‡** return minimal health status; they return **503** when the
queue is degraded in required task-execution mode. Detailed queue state is
available from `/api/metrics`.

The rows marked **¤** (`PUT /api/collections/{id}/owners` and
`POST /api/collections/{id}/transfer`) are visibility-first: a caller who
cannot view the collection gets **404**, one who can view it but fails
`can_transfer_collection` gets **403**. `PUT /owners` replaces the
**user-owner set** — admins and instructors (co-owners, or members of the
owning program) may set it to any list of active users (unknown or
deactivated ids → **422**); emptying it while no program owns the collection
→ **422** (orphan guard). `POST /transfer` reassigns the **program** owner:
instructors may pick only a program they belong to, admins any program;
assigning a program deletes the user-owner rows (the program becomes the
sole owner), and `program_id: null` clears it — but only when at least one
user-owner row remains (**422** otherwise). Collections **orphaned** by a
program deletion (no user owners and no program owner) can only be managed,
edited or deleted by admins. See [collections.md](collections.md) and Test
Case 10.

Filesystem-import uploads use raw request bodies only. `PUT /api/admin/tasks/{task_id}/upload` streams an `application/octet-stream` body directly to disk, rejects multipart form uploads with 415, and preflights declared `Content-Length` against the admin-tasks volume so a full archive can fail fast with 507 before streaming begins.

Files larger than the 10 MiB chunk size use the resumable chunked flow: `GET /api/admin/tasks/{task_id}/upload` returns `bytes_received` for the client to resume; `PATCH /api/admin/tasks/{task_id}/upload` appends a raw chunk with `Upload-Offset` and `Upload-Length` headers; and `POST /api/admin/tasks/{task_id}/upload/finalize` transitions the task to `pending` once the total size matches. The same fail-fast 507 preflight and guarded `uploading → pending` update apply to each chunk.

Programs are a flat, admin/OIDC-managed entity: only admins may create, rename, or delete a program (optionally setting an `oidc_group`); all roles may read them. `GET /api/users/` returns all users to admins and staff, but instructors see only students and other instructors — and never users associated with the special `Admin` program. Programs are not hierarchical.

Rows marked **¶**: `GET /api/users/` is open to `admin`, `instructor`, and
`staff`. Admins and staff receive the full `UserOut` projection; instructors
receive a minimal projection (no `metadata_extra`/`last_access`) and cannot
list admins or staff. All mutation endpoints under `/api/users/` remain
admin-only — staff use the listing strictly read-only.

`GET /api/users/` accepts optional filter/search/pagination query params (applied for every role):

| Param        | Type                         | Effect                                                                                                                                                                                                                 |
| ------------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `role`       | `admin\|instructor\|student` | Filter by role. Instructors are constrained to `student`/`instructor` (403 on `admin`, 422 on unknown). Users in the special `Admin` program are excluded from non-admin results.                                      |
| `program_id` | int (repeatable)             | Restrict to users belonging to **any** of the given programs (`?program_id=1&program_id=2` → OR), backing the multi-select program filter chips.                                                                       |
| `q`          | string                       | Case-insensitive substring match on name or email.                                                                                                                                                                     |
| `page`       | int (≥1)                     | Page number (used with `page_size`).                                                                                                                                                                                   |
| `page_size`  | int (1–200)                  | Page size. When `page`/`page_size` are supplied, the pre-pagination total is returned in the **`X-Total-Count`** response header so the client can render page controls. Omitting them returns the full filtered list. |

The response shape stays role-dependent: admins receive full `UserOut`; instructors receive a minimal projection (`id, name, email, role` plus `program_ids`/`program_names` so the membership picker can filter by program and render chips — `metadata_extra`/`last_access` stay hidden). Admin-program members are excluded from non-admin results. These params back the redesigned Manage Groups detail panel (server-side program filtering, name/email search, and pagination over hundreds of students).

`GET /api/auth/me` (and the `POST /api/auth/login` response) now also include the caller's group memberships as `group_ids`/`group_names`, alongside `program_ids`/`program_names`, so the profile menu can show students which groups they belong to.

When testing `POST /api/categories/` as an instructor, a child created beneath
a restricted ancestor may include the ancestor's narrowed program and group
IDs even when the instructor does not belong to those programs or manage those
groups. Those inherited IDs are treated as pre-existing restrictions. The
request must still return **403** for any additional program or group ID that
is not inherited and is outside the instructor's attach authority.

## Test Case 13: Student Collection and Sequence Caps

**Purpose:** Verify the student-only per-type collection count and sequence
image limits (#1583). Use a fresh student account with visible images, plus an
instructor account for the uncapped-role checks.

1. As the student, create 10 sequence collections. On the Collections page
   with the **Sequence** Type chip selected,
   while there are no synchronized collections, **Assert:**
   **New collection** remains enabled. Open it and **Assert:** Sequence is
   disabled and Synchronized is selected. Close the dialog, then create 10
   synchronized collections. **Assert:** all 20 creates succeed. At both
   limits, **Assert:** **New collection** is disabled with the tooltip
   `You've reached the limit of 10 collections of each type.` Attempt an 11th
   create of each type through the API. **Assert:** both return **422** with
   `Students may own at most 10 {type} collections`.
2. As the student, create a sequence with 21 visible image IDs.
   **Assert:** the create returns **422** with
   `Students may add at most 20 images to a sequence collection`. Repeat with
   20 IDs and **Assert:** it succeeds. Synchronized collections still reject
   a fifth image for every role.
3. As a student owner of a 20-image sequence, use **Manage Images** to add a
   21st image. **Assert:** the write is rejected with the same sequence
   cap detail. Reorder the existing images or remove one and **Assert:** those
   edits succeed. On an instructor-seeded 22-image sequence co-owned by the
   student, remove or reorder without adding and **Assert:** it remains
   editable; try adding a new image while still over 20 and **Assert:** it is
   rejected.
4. As the instructor, create and update a sequence with more than 20 images.
   **Assert:** both operations succeed. Verify student limits do not apply
   when a non-student edits a student-owned collection.

## Test Case 14: Collections Graph Endpoints (API)

**Purpose:** Verify the structural graph reads behind the Collections page
and collection-page dialog (#1628). Requires `COLLECTIONS_ENABLED=true`.

1. As `instructor@example.ca`, `GET /api/collections/graph` — **Assert:** 200
   (not 422 — the literal `graph` segment must route before `/{id}`), `order`
   is 1, `collections` lists every collection with `id`, `name`, `type`,
   `image_count`, `hidden`, `category_id`, and `images` is empty. Repeat with
   `?order=2` — **Assert:** `images` lists each member image once, with every
   containing collection in `collection_ids` (edges are implied, there is no
   edge list). `?order=0` and `?order=4` — **Assert:** 422.
2. As a student, `GET /api/collections/graph?order=2` — **Assert:** the
   `collections` set equals what `GET /api/collections` returns for the same
   account; a private collection owned by someone else appears neither in
   `collections` nor in any image's `collection_ids`, and an image in a
   hidden/restricted category is absent from `images` and from
   `image_count`. Repeat as the instructor and **Assert:** the image and the
   count reappear.
3. `GET /api/collections/{id}/graph?order=1` — **Assert:** `images` are the
   collection's visible members in member order, each `collection_ids` is
   `[id]`, and `related_collections` is empty. With `?order=2` on a
   collection sharing an image with another visible collection — **Assert:**
   the shared image's `collection_ids` lists both and the other collection
   appears in `related_collections` (the hub itself never does). As a
   student against a collection they cannot view — **Assert:** 404 (never
   403).
4. `GET /api/collections/graph?order=3` — **Assert:** `images` entries each
   carry `category_id`, and `categories` lists every visible category with
   ≥1 visible image (`id`, `label`, `path`, `image_count`) — including a
   category with no collection (an isolated node — the cue to create one),
   while a category with no visible images is absent. As a student —
   **Assert:** a restricted/hidden category is missing from `categories`
   though the instructor sees it, and `image_count` counts visible images
   only. `GET /api/collections/{id}/graph?order=3` — **Assert:**
   `categories` covers only the hub members' categories.

## Test Case 15: Object Counting — Results and Selection Lifecycle (UI)

**Purpose:** Verify Cells/Nuclei results and independent ephemeral selections.
Start with `docker compose --profile counting up -d --build`;
wait for `seed-media` to finish and the counting-worker heartbeat to appear.
Use **Synthetic Monitoring Image** (ID 5 on a fresh seed) for workflow checks,
then real smear/tissue images with local tiles for visual accuracy checks.
The synthetic fixture is not expected to produce the epic's ~72 / 4 / 1 counts.

1. Log in as `admin@example.ca`, open the local-tiled image, choose the
   **selection** toolbar tool and draw a small rectangle. Choose
   **Count objects → Cells**. **Assert:** progress/queue feedback appears,
   then the report opens with a preview, clipped coloured outlines, unnamed
   **Group n** legend and total. Total equals the sum of group counts;
   zero detections are a valid empty result, not a failed job.
2. In adjust mode remove an outline and redraw on its old spot
   (#1996). **Assert:** removal hides it immediately and the redraw is a new
   outline, not an undo. **Reset** restores the original result and drops additions.
   With multiple groups, choose a chip under **Show and add to**, add an outline
   and verify its group count increases; other groups dim and block interaction.
   Remove that group's last outline and verify its chip stays at zero. Choose
   **All groups** to restore nearest-size assignment. Choose a group chip again,
   then close and reopen the report with that chip still selected: **All groups**
   is selected again while adjustments remain. A single-group result omits
   these chips. Close the report. **Assert:** viewer outlines remain clipped to
   the box;
   **View results (N)** reopens that selection's report. Draw another box
   and choose **Nuclei**. **Assert:** the same lifecycle works; groups are
   appearance clusters, not named cell classifications. On real lab images,
   visually inspect the centroid edge rule and colour legibility and record
   accuracy/latency feedback rather than assuming a ground-truth count.
3. Draw two partially overlapping selections and count each. **Assert:**
   each has its own job ID, outlines and report; cancelling or re-counting
   one does not remove or merge the other's result.
4. Start another count and choose **Cancel count** from that selection's
   count menu while it is queued/running. **Assert:** its DELETE request
   returns 204; progress and any outlines/results for that job disappear
   (the rectangle itself stays), and no late result resurrects it. Poll
   that job ID with the owner's token — **Assert:** 404. Then use the
   toolbar's **Clear all selection rectangles** button. **Assert:** all
   rectangles and their jobs/results disappear. The viewer has no
   per-rectangle remove control.

## Test Case 16: Object Counting — Visibility and Limits (UI/API)

**Purpose:** Verify backend enforcement independently of the viewer affordance.
Use the enabled stack from Test Case 15 and authenticated API tokens for the
named users. Restore all temporary configuration changes after testing.

1. As `synthetic.student@example.ca` (Administration program), open
   **Synthetic Monitoring Image** and count a small selection. **Assert:**
   POST `/api/images/5/counts` returns 202, owner polling succeeds and the
   result UI works. As `student@example.ca`, who does not have access to
   this restricted category, POST the same request directly — **Assert:**
   404, not 403; a hidden UI alone is not proof of access control. Use the
   actual image ID if testing an existing database.
2. On a sufficiently large local-tiled image, select a box that exceeds the
   configured outliner budget at every permitted downsample. **Assert:**
   POST returns 422 `selection_too_large`, the UI offers a smaller-selection
   error, and no job is enqueued. For a reproducible local boundary test,
   temporarily set API `COUNTING_MAX_DOWNSAMPLE=1` and both pixel budgets
   (`COUNTING_MAX_PIXELS`, `COUNTING_CLASSICAL_MAX_PIXELS`) to 65536; choose
   a box whose stitched pixels including margin exceed that cap. Restore
   API/worker settings together afterward. A later worker `too_large`
   failure is a distinct size-driven planning case, not this pre-flight check.
3. Keep `COUNTING_MAX_ACTIVE_PER_USER` jobs queued/running for one user
   (default 3), then submit another small valid selection as that user.
   **Assert:** 429 `too_many_active_counts` with `Retry-After: 10`; an
   independent user's request is not blocked by this user's cap. If jobs
   finish too quickly, briefly pause the compose counting worker immediately
   after a heartbeat, submit within the heartbeat TTL, then unpause it;
   a 503 means the heartbeat expired and does not exercise the cap.
4. Cancel one active job or wait for completion, then retry. **Assert:**
   the user's slot is released and POST returns 202. Clean up remaining
   jobs, unpause the worker and restore defaults even if a check fails.

These cases are a validation checklist, not a claim that local E2E or the
instructor feel-test on `latest` has passed. See
[object counting](object-counting.md) for troubleshooting and rollout gates.

### Recently deleted and delete confirmations (#2109)

- Verify **Admin → Recently deleted** is admin-only and Manage, Edit image
  and Bulk edit say deleted images can be restored by an admin. For
  mixed-version compatibility, mock an older backend's
  `recycle_bin: false` response: the tab is absent and the SPA does not
  promise recovery.
- Delete a category and check the live subtree image
  count in the confirmation. If impact fails to load, the dialog still
  allows an attempt without an image count. Verify the API refuses
  deletion if the category subtree still contains a collection.
- Restore a mixed selection containing images with and without an
  eligible original home. Choose a fallback and verify only the images
  without an eligible original go there. Confirm a full synchronized collection
  produces a dropped-membership notice.
- Check row and bulk permanent deletion and **Empty** on disposable test
  images. An image binned after the Empty confirmation opens must not
  be included in that purge.

### People password-management UI (#1761)

Automated coverage: `components/AddEditPersonModal.test.tsx`,
`components/PeoplePage.test.tsx`, `components/PasswordSetupLinkDialog.test.tsx`,
and the User API cases in `api.test.ts`.

- Add a person in set-password mode: password is required and validated. Switch
  to Invite by link: no password input or request field; success opens minting.
- Fail minting after creation: the account still exists. Close and retry from
  Edit Person without creating again. Exercise mint 403, 422 and transport errors.
- Check SSO/Local/Invite pending badges and the Must change password chip.
  These live in the default-visible, hideable Sign-in column, not Name. There is
  no row mint action. OIDC, inactive and passworded Edit Person link buttons are
  disabled with explanatory tooltips; only saved active passwordless local
  accounts can mint. Staff and self-profile editors have no credential actions.
- Verify setup URL composition, local-time expiry, clipboard success/fallback
  and manual-copy error feedback. Close during mint and reopen: no old token is
  retained. No setup credential is written to storage or application logs.
- Edit a local-password account and toggle forced change. Passwordless and SSO
  accounts have disabled switches with suitable explanations.
- Check there is no Clear password action or confirm dialog.
  Enter a new Password and Save: the value is sent; blank omits it and keeps
  the current password. Save errors retain typed values. Helper text explains
  both options. Unsaved activation cannot enable minting for an inactive user.
  Passworded users show “This account already has a password” on the disabled link.
- Re-invite: only an admin editing another active local-password user sees the
  Regenerate password link switch. Enabling it disables Password and forced
  change; Save sends `password:null` without a forced-change flag and immediately
  opens minting. Cancel does not clear or mint; save errors retain the selection.
  Unsaved deactivation hides the switch and resets it. It is absent for OIDC, inactive,
  passwordless and self-profile users. The direct Password edit path still works.
  Turn Active off and on again after enabling regeneration: it must remain off,
  Password and forced change re-enable, and Save must not submit a null password.
- Fail that mint: the returned flags show Invite pending without forced change.
  Close and reopen Edit Person; the enabled link button retries without another
  clear/update. Direct API clearing via `password:null` remains supported too.
- Preview Storybook AddEditPersonModal, PeoplePage and PasswordSetupLinkDialog
  states in light/dark themes; inspect row badges, invite mode, credential dialog
  and local-password/passwordless Edit Person states before merging.

People review regressions also cover mint serialization across close/reopen,
release after mint errors, independent people, and skipping closed waiters.
Self-profile and own-row editing hide force-change/setup-link controls and
omit the forced-change flag on save. `useUserProfile.test.ts` checks credential
flags in the profile’s `ApiUser` projection.

## Password-management local validation (#1763)

When `latest` cannot be reached, use the testing-hriv skill’s
[local password-management reference](../.agents/skills/testing-hriv/references/password-management.md).
Run the real backend against an isolated migrated/seeded Postgres and Redis,
then use curl, not mocked API handlers, for these acceptance cases:

| Scenario                            | Required evidence                                                                                                                                              |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Passwordless create → mint → redeem | 201 user with false credential flags; mint returns `setup_token`/`expires_at`; redeem returns 200 `LoginResponse`.                                             |
| Single use and replacement          | Reuse after success is 409 `password_already_set`; after clearing, mint B then C and redeem B → 401 before redeeming C → 200.                                  |
| Clear/re-invite                     | Admin explicit `password:null` removes local/forced flags; a new setup succeeds.                                                                               |
| Forced rotation                     | PATCH flag true; `/auth/me` → 200 with true; `/api/categories/` → 403 `password_change_required`; change → 204; `/auth/me` reports false and categories → 200. |
| Rejected rotation                   | Wrong current → 401; unchanged verified password → 422 `password_unchanged`; neither clears the flag.                                                          |
| OIDC fixture                        | Local DB-only dummy `oidc_subject`; `/auth/me` reports linked, mint → 422 `oidc_linked`, change-password → 403 `oidc_linked`.                                  |

Keep HTTP statuses and JSON in an external transcript (for this issue,
`/home/ubuntu/1763-validation.md`). Redact credentials before writing output,
including both token response fields and all password input fields. Record the
source revision, startup command, migration/seed completion, and whether the run
was local or deployed. Do not commit the transcript or change documented seeds.

Separately verify the browser acceptance cases above: copy link into a fresh
session and land signed in, force-screen navigation/reload and central 403
handling, OIDC menu/action exclusions, and a real SSO login. Curl proves API
session issuance and guards, not those visual or external-provider outcomes.

### Collection slot backend regressions (#1770)

`tests/test_collection_slots.py` covers duplicate-image saved views, independent
viewport writes/OCC, student filtering, Board ordering, legacy matching and
flag-off payload/response compatibility, copied/regenerated snapshots, cleanup,
backup round-trips, strict viewport validation and exact-path token isolation.
Its PostgreSQL cases require `TEST_DATABASE_URL` at revision 0047 or later.
The migration regression upgrades/downgrades an isolated temporary schema,
checking member and legacy viewport preservation and deterministic deduplication.
Run the full backend `poetry run pytest` and
`bash scripts/test-helm-chart-regressions.sh` after token/cache-class changes.

### Markers close-out search and recovery (#1775)

Enable `MARKERS_ENABLED=true` on the API and reload the SPA's `/api/features`.
Helm keeps `markers.enabled: false`; local compose already defaults the variable
to true. Neither default is changed by this close-out.

`GET /api/boards?q=term` and `GET /api/markers?q=term` require authentication
and the feature flag. They search title/name and description only after backend
Board/Marker visibility checks. Search does not grant source-image access.
Verify as a student that private or restricted results never appear; open a visible
Marker and check position, zoom and rotation, then check Board deep-link/back behavior.
From Manage Collection's picker, choose each saved-view result kind and verify that
only the draft changes until Save. Include multiple slots on one image and an empty Board.

Focused regressions: `frontend/tests/components/SearchModalSavedViews.test.tsx`,
existing SearchModal and CollectionManageDialog tests; backend
`tests/test_collection_slots.py`, `tests/test_admin_ops.py`,
`tests/test_snapshot_files.py` and `tests/test_processing.py`.
Round-trip all eight saved-view tables with the flag both on and off; legacy dumps
without them remain accepted. Filesystem exports include saved-view JPEGs but no DZI
pyramid. Rebuilding tiles after restore must keep both snapshot namespaces.

### Hidden Boards (#1980)

Boards carry the same `hidden` flag collections got in #1559. A hidden Board
drops out of a student's view everywhere — board list, detail, marker drawer,
`board_ids` — exactly like a hidden collection, **except that an owner keeps
access**: a student who owns (or co-owns) the Board still sees it.

Manual check: seed or create a **public** (or restricted) Board owned by a
student — a Private Board cannot be hidden (`ck_boards_private_not_hidden`) —
then, as an admin/instructor, send `PATCH /api/boards/{id}` with
`{"hidden": true, "version": <current version>}`. The hidden-only carve-out
needs hide authority, not edit ownership; students cannot supply `hidden`
even as a no-op. As the student, open
the Board URL — it loads (owner exception) and still appears in the student's
Boards list. As a second student who does not own it, the URL answers
`404 Not Found` and the Board is absent from their lists. Automated coverage:
the role × ownership matrix in `tests/test_board_authz.py` and the hidden reads
in `tests/test_board_reads.py`.

### Per-image Marker order and Board dialog reorder (#2040)

The Markers drawer orders rows by a new per-image `image_sort_order` —
independent of both the "My Markers" `sort_order` and per-Board member order;
migration `0053` backfills a dense per-image rank in (`sort_order`, `id`)
order so nothing visibly changes on deploy. Editable drawer rows show a left grip; dragging commits
`PUT /api/images/{id}/markers/order` (the caller's editable Markers once each,
per-item versions) and shows the shared "Order saved" snackbar with Undo.
The server re-sorts by source precedence first, so own rows permute only
within `mine` — verify dragging yours below an instructor row leaves it last
of yours. A Marker on another image is 422, a non-editable row 403, an
invisible image 404. The write permutes positions inside the caller's
editable footprint — submitted rows take the sorted set of their own stored
positions (unique per image by construction: dense backfill, the row's `id`
on create, dense on archive import) — so Markers the caller cannot edit or
see (e.g. on another owner's private Board) are never written, keep
`updated_at`, and an Undo replay restores exact positions, not just
relative ones. A residual tie (e.g. a pre-0053 replica's insert during a
rolling upgrade) triggers a slot rebuild minted around each tied
cluster — still only submitted rows are written, and omitted rows keep
their display slots — instead of a silent no-op.

The standalone Board dialog (opened from a drawer Board heading or the AppBar
Boards popover) gains the Boards page's member reorder: whole-card drag writes
`PUT /api/boards/{id}/markers/order` with the same snackbar/Undo. There are no
Save-to-Board drop areas in the dialog. Automated coverage:
`tests/test_board_writes.py` (`test_image_marker_order*`, disabled-flag row),
`tests/components/BoardDialog.test.tsx`,
`tests/components/ImageMarkersDrawer.test.tsx`, `tests/markerApi.test.ts`.

### Marker Playback (#2069)

Full-page walkthrough of an image's visible markers, closing epic #2064.
Manual check (`MARKERS_ENABLED` on): enter the image viewer's full-page
mode — the marker toolbar button swaps to **Marker Playback** and opens a
translucent bar over the bottom-left canvas. The bar opens unstarted
(`— / N`, no navigation); **Next**, **Skip to first** or **Play** moves to
stop 0, selecting the pin, navigating to its saved view and opening its
callout card (labels-off pins keep their stop but show no card). While
playing, a 3px spark-line over a 1px dark underlay sweeps along the top once
the viewport animation settles and
the next stop lands ~5.5s later; settling on the last stop pauses with no
trailing countdown, and **Play** there restarts. **Space** toggles
Play/Pause and **[** / **]** step — only in full-page with the bar open.
A pan/zoom gesture or arming Ink pauses while keeping the bar; Laser does
not. The queue follows the drawer order (own Boards, instructor Boards,
shared Boards, then Other); the same Marker under two Boards is two stops,
hidden pins are skipped, and the Favourites filter narrows it. With zero
playable stops and the bar closed, the button stays dimmed with an
explanatory tooltip. If the queue empties while the bar is open, the button
can still close it. Exiting full page closes the bar. Automated coverage:
`tests/markerDrawerGroups.test.ts`,
`tests/components/MarkerPlaybackBar.test.tsx`, and the
`Marker Playback` describe in `tests/components/ImageViewer.test.tsx`.
