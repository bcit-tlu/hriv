# Announcements

One stream for class notices and release notes (epic #1832). Authors post from
one composer, every role reads from one Inbox behind the AppBar bell, and
release notes are just announcements with `kind='release'`. This page covers
the data model and the `/api/announcements` API (#1833, #1834); the frontend
surfaces land with #1837/#1838 and are documented here as they ship.

## Rollout

The stream shipped trunk-based behind `ANNOUNCEMENTS_ENABLED` (chart value
`announcements.enabled`, `GET /api/features` → `announcements`); the gate was
removed once production had it on, so the surface is always available and the
overlay value is a no-op. The
pre-#1832 `/api/announcement/` and `/api/changelog/` endpoints were removed by
#1838; `GET /api/announcements/broadcast` is the only unauthenticated route.

## Model

See [domain-model.md](domain-model.md#announcement) for columns. In short:

| Field                       | Meaning                                                                                                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`, `message`          | Card title and Markdown body (≤ 10 000 chars; images/videos via `/api/media/{id}`, #1835)                                                          |
| `kind`                      | Controlled icon set — the icon _is_ the kind and fixes the severity (table below)                                                                  |
| `audience`                  | `everyone` · `staff` (admin + instructor + staff roles) · `admins` · `instructors` · `staff_only` (one role each) · `targeted` (programs ∪ groups) |
| `publish_at` / `expires_at` | Live window; `publish_at IS NULL` is a draft, a future `publish_at` is scheduled                                                                   |
| `notified_at`               | Version marker: readers are "unseen" until their marker matches it; **Notify again** bumps it                                                      |
| `pinned`                    | Sorts first in the Inbox and feeds the Home notices shelf (#1838)                                                                                  |
| `banner`                    | Also shown as the AppBar / login banner while live (#1838)                                                                                         |
| `author_id`                 | `NULL` renders as author "Site" (migrated release notes)                                                                                           |

### Kinds

| `kind`        | Icon                  | Severity  | Who may post      |
| ------------- | --------------------- | --------- | ----------------- |
| `notice`      | `Campaign`            | `info`    | admin, instructor |
| `event`       | `Event`               | `info`    | admin, instructor |
| `reminder`    | `NotificationsActive` | `info`    | admin, instructor |
| `celebration` | `Celebration`         | `success` | admin, instructor |
| `release`     | `RocketLaunch`        | `info`    | admin only        |
| `warning`     | `WarningAmber`        | `warning` | admin only        |

Emoji are **reactions only** (`+1`, `heart`, `laugh`, `confused`, `hooray`,
`rocket`, `eyes`, `clap`), never a kind.

## Who sees what (audience rule)

A reader sees an announcement when **any** of these holds
(`app/announcements.py::can_view`):

- `audience='everyone'`;
- `audience='staff'` and the reader's role is `admin`, `instructor` or `staff`;
- `audience` is `admins`, `instructors` or `staff_only` and the reader has that one role;
- the reader is the author;
- `audience='targeted'` and the reader is a member of **any** attached program,
  a member of **any** attached group, or an instructor who co-manages **any**
  attached group.

This is deliberately a **union** — unlike category visibility, which is the
dual gate (programs **AND** groups, evaluated up the ancestor chain). A targeted
announcement is a message to a set of people, not a permission boundary, so
matching one program or one group is enough. Admins get no implicit reach into
targeted posts they did not author (their author scope shows everything).

The `inbox` scope additionally applies the live window
(`publish_at <= now < expires_at`). `PUT …/seen` and the reaction routes use
the same `can_view` predicate so the three paths cannot drift; readers outside
the audience get **404**, not 403.

## API

Minimum roles:

| Method   | Path                                        | Role               | Notes                                                                                            |
| -------- | ------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------ |
| `GET`    | `/api/announcements/broadcast`              | — (public)         | Live `everyone` ∧ `banner` posts, minimal shape + `media_tokens` for the login screen            |
| `GET`    | `/api/announcements/?scope=inbox`           | any authenticated  | Live posts visible to the caller, `pinned DESC, notified_at DESC`                                |
| `GET`    | `/api/announcements/?scope=mine`            | admin, instructor  | Instructor: own posts (all states) + posts targeted at co-managed groups (read-only); admin: all |
| `POST`   | `/api/announcements/`                       | admin, instructor  | 201; see authority rules                                                                         |
| `PATCH`  | `/api/announcements/{id}`                   | author or admin    | `notify_again=true` bumps `notified_at`; other edits never resurface a post                      |
| `DELETE` | `/api/announcements/{id}`                   | author or admin    | 204                                                                                              |
| `PUT`    | `/api/announcements/{id}/seen`              | any visible reader | Idempotent; 204                                                                                  |
| `PUT`    | `/api/announcements/{id}/reactions/{emoji}` | any visible reader | Live posts only; sets the caller's **single** reaction (replaces a previous emoji); idempotent   |
| `DELETE` | `/api/announcements/{id}/reactions/{emoji}` | any visible reader | Live posts only; idempotent remove; returns counts                                               |

### Authority rules (`POST` / `PATCH`)

- Instructors may only use `audience='targeted'`, and only with programs they
  belong to (`can_attach_program_to_category`) and groups they manage
  (`can_manage_group`) → **403** otherwise. `everyone`, `staff`, `release` and
  `warning` are admin-only (**403**).
- `targeted` with no program/group ids → **422**; unknown ids → **422**;
  `expires_at <= publish_at` → **422**.
- A published (live or scheduled) `pinned` post with no `expires_at` → **422**
  (#1953), checked on the resulting state for `POST` and `PATCH`; drafts are
  exempt. Pinned posts that predate the rule keep working until next edited.
- `PATCH` re-validates audience/kind/target authority **only** when those
  fields are in the body, so an author who has since lost a group can still fix
  a typo (message-only edit) but cannot re-target.
- `POST` publishes immediately unless `draft=true` or an explicit `publish_at`
  is given; publishing sets `notified_at = publish_at`. `PATCH draft=true`
  unpublishes (clears both); `draft=false` on a draft publishes now.

### Seen-state

Per user, in `users.metadata["announcement_seen"]` as
`{"<announcement id>": "<notified_at ISO>"}` — always merged, never
overwritten (`app/announcements.py::mark_seen`). A card is `seen` when the
stored marker is ≥ the post's current `notified_at`; **Notify again** therefore
flips every reader back to unseen, while ordinary edits do not. Seen cards stay
in the Inbox (quieter styling); nothing is ever dismissed/deleted for a reader.

### Seen counts (staff only)

Admin, instructor and staff callers receive `seen_count` (active readers in the
post's current audience whose marker matches the current version, so readers
left over from before a retarget without **Notify readers again** drop out) and `audience_size` (distinct users the post can
reach: active head-count of every role for `everyone` (#1935; signed-in users
only, so anonymous views of the login banner are not counted), active
head-count of the matching role(s) for `staff` / `admins` / `instructors` / `staff_only`
(plus the author when their role is not one of them, since authors always see
their own post), the
distinct union of active program members, group members, group instructors and
the author for `targeted`). Both counts skip deactivated accounts, so a reader
who is later deactivated drops out of each and `seen_count` never exceeds
`audience_size`. Students receive these fields as `null`, never populated
counts, and no payload ever lists
_who_ has seen or reacted — only counts and the caller's own reactions.

### Response shape (`AnnouncementOut`)

`id, title, message, kind, icon, severity, audience, author_id, author_name,
program_ids/names, group_ids/names, publish_at, expires_at, notified_at,
pinned, banner, status (draft|scheduled|live|expired), seen, reactions
{emoji: count}, my_reactions [emoji], media_tokens {media_id: token} (tokens
minted by #1835), can_edit, seen_count?, audience_size?, created_at,
updated_at`.

## Media (images and video)

Authors upload through `POST /api/media/` (admin, instructor; multipart `file`).
Accepted: images `image/jpeg|png|webp|gif` ≤ 10 MB (magic bytes must match the
declared type), video `video/mp4|webm` ≤ 50 MB (declared type + extension).
Files are streamed to `<data_dir>/media/<uuid><ext>` via a staging name and a
`content_media` row keeps `original_name`, `content_type`, `size_bytes` and
`uploader_id`. The response's `tokenized_url` is ready to paste into Markdown:

```markdown
![caption](/api/media/12) ← image
/api/media/13 ← standalone line = video
```

`GET /api/media/{id}?token=…` serves the file with its stored content type,
`Content-Disposition: inline`, `Cache-Control: private, max-age=3600` and the
same realpath containment guard as tiles (404 on any rejection). The token is a
signed, 60-minute, media-id-bound HMAC (`app/media_tokens.py`, mirrors
`tile_tokens.py`); announcement responses mint fresh tokens for every
`/api/media/{id}` reference in `message` (`media_tokens: {id: token}`), so
`<img>`/`<video>` tags never carry a bearer JWT. The nginx front door whitelists
`/api/media` in its unlimited-body upload location. No listing or delete in v1;
orphaned files are tolerated.

## Frontend

The announcement UI is always on (the `features.announcements` gate was
removed after the production rollout). #1838 removed the legacy singleton banner, the What's New
menu and the Admin **Changelog** tab, so the Admin page opens on **Backups**.

### Ambient surfaces (#1838)

- **Banner** (`AnnouncementBanner.tsx`, `selectBannerAnnouncements`): only live,
  unseen Inbox posts flagged `banner` qualify; warnings first, then pinned, then
  newest `notified_at`. One shows at a time; closing marks it seen; `+N more`
  opens the Announcements page. Two-line clamp with More/Less, measured as height rather than lines (#1953): while clamped, the preview stops at the first image, video or code block (nothing after it is shown), headings render at body size and block gaps close, so the banner is never taller than two lines of text; the kind icon
  matches the card. The body renders the same `MarkdownContent` as the card
  (links, lists, images/video via `media_tokens`). No reactions here or in the
  bell — only on the page. The banner stays off pages that already show the post
  (#1953): the Announcements page shows no banner, and Home skips posts that are on
  the Notices shelf, so a pinned banner post appears on Home only as its shelf card.
- **Home Notices shelf** (`NoticesShelf.tsx`, `selectNotices`): up to three
  pinned live posts as compact cards (icon, title, full Markdown body — never
  truncated (#1953); no audience chips or reactions). Unseen posts show in
  full; seen ones collapse to their title row. A **Close** / **Expand**
  button at the card's top right (after the pin) toggles it; closing an
  unseen post marks it seen; a re-notify expands it again
  at the Browse root; renders nothing when nothing is pinned. The seeded
  pinned `everyone` welcome post is the #1655 welcome message.
- **Login broadcast** (`fetchAnnouncementBroadcast`): the newest live
  `everyone` + `banner` post renders above the login form, read-only — the
  response mints `media_tokens` too (stateless HMAC, no session needed) so
  embedded media resolves pre-auth. Broadcast tokens cover _embed-position_
  refs only — `![..](..)` images and bare-line video — so a plain-text or
  code mention in a public post can't mint a usable token.
- **Bell peek** lists titles only; reactions live on the Announcements page.

| Surface            | File                       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bell (every role)  | `AnnouncementsBell.tsx`    | Small dot badge (no number) while unseen live Inbox posts exist. Popover peeks the newest ≤5 unseen titles (kind icon + relative time); clicking one marks it seen (`onMarkSeen`, so it leaves the peek) and opens the page focused on it; **See all** → `?page=announcements`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Page               | `AnnouncementsPage.tsx`    | One stream for every role: the Inbox merged with the viewer's author scope (`?scope=mine`) for admins and instructors (`canEditContent`; staff read only), sorted pinned-first then newest. Admins/instructors get **New announcement** and filter chips All · My announcements (authored by me) · Draft · Scheduled · Live · Expired; students see the stream only. Live posts are marked seen once on screen, once per `(id, notified_at)` — except the viewer's own posts, which stay unseen until they close the banner or open them from the bell, so authors see exactly what readers see — and stay listed (outlined once seen). Edit / Duplicate / Delete appear on any card with `can_edit` (admins: every post; instructors: their own) — the backend enforces the same rule on PATCH/DELETE.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Card               | `AnnouncementCard.tsx`     | Same visual language as the banner: an outlined MUI `Alert` on the paper background, border and icon in the kind's accent colour (`kindAlertSx`), a **New** chip while unseen; kind icon, title, pin marker, non-live status chip (authors), author ("Site" fallback), audience chips, relative time with absolute tooltip, Markdown body with `media_tokens`, "Seen by N of M" on the left (staff viewers, counts from the API only) and the shared `AnnouncementReactions` on the right: one reaction per reader — the picker shows until they choose, their own pill is outlined in the brand colour and pressing it withdraws the reaction, other readers' pills are counts only (no filled backgrounds). Drafts sit on a grey wash with a filled warning **Draft** chip.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Composer           | `AnnouncementComposer.tsx` | Dialog. One grouped `To:` multi-select (Audience → Everyone / Admins, Instructors, and Staff / Admins / Instructors / Staff for admins only; reserved programs (Admin / Admins / Administration, Synthetic Monitoring) are not listed; Programs; Groups) with sentinel/target exclusivity; instructors need ≥1 target. Kind picker hides admin-only kinds from instructors. Markdown textarea, media upload toolbar (`![name](/api/media/{id})` for images, bare `/api/media/{id}` for video, each on its own paragraph), Preview via `MarkdownContent`. An always-visible "Publishing options" section (#1953): range chips (Today · This week · Next week · Next 2 weeks · End of month · Next month, `rangeShortcuts`) set publish + expiry together, then MUI X date-time pickers with their own shortcuts (↔ ISO UTC); pin, banner (admin) and **Notify readers again** (edit) share one checkbox-with-hint layout. Ticking **Pin to top** focuses "Expires at", which is marked required (red until set) and disables Post/Schedule; Save draft still works. Markdown links accept absolute `http(s)` URLs (new tab) and in-app `/path`, `?page=…`, `#anchor` links (same tab); `//host` and other schemes stay plain text. Draft = `draft: true`. Duplicate clears the schedule. |
| Contextual compose | `GroupManagementModal.tsx` | Row menu **Post to group** opens the page with the composer pre-targeted at that group.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Shared feed        | `useAnnouncements.ts`      | One fetch for bell + page (`scope=inbox`), background refresh at the standard cadence (`reuseUnchanged` keeps the previous row — and its media tokens — when a poll changes nothing, so cards and `<img src>` do not re-render every cycle), optimistic seen/reactions with rollback.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Kinds              | `announcementKinds.ts`     | `ANNOUNCEMENT_KINDS` (icon, label, severity, per-kind `accent` colour, `adminOnly`), `kindAlertSx`, `ANNOUNCEMENT_REACTIONS`, status labels, audience chips, sort (pinned first, newest notified).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

Navigation changes behind the flag: Documentation and About move from the
bell menu to the profile popover (`AboutMenuItems.tsx`); the legacy
Manage → Announcement and profile → View Announcement links are hidden. The
singleton banner and What's New dialog are untouched until #1838.

## Testing

Frontend: `tests/announcementKinds.test.ts`, `tests/announcementsApi.test.ts`,
`tests/useAnnouncements.test.tsx`, `tests/components/Announcement{Card,Composer,sBell,sPage}.test.tsx`
(`npx vitest run --config vite.config.ts tests/components/Announcement*`).

Backend: `backend/tests/test_router_announcements.py` (visibility matrix, authority,
seen-state, seen counts, reactions, route ordering, flag gate),
`test_announcements_helpers.py`. Frontend: `tests/announcementUtils.test.ts`,
`tests/components/{AnnouncementBanner,NoticesShelf,LoginScreen,AdminPage}.test.tsx`.
