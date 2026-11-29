-- HRIV Image Library – seed data (dev/demo only)
--
-- Schema is managed by Alembic (see ``backend/app/migrations/``); this
-- file seeds demo data on top of the Alembic schema for local docker-compose
-- development.  It is executed by the ``seed`` compose service after the
-- ``migrate`` service (``alembic upgrade head``) completes.
--
-- All INSERTs use ``ON CONFLICT ... DO NOTHING`` so the script is
-- idempotent — re-running it against a DB that already has seed data is
-- a no-op rather than a PK-conflict failure.

-- ── Programs ──────────────────────────────────────────────
-- Insert by ID first (preserves seed IDs on fresh databases), then
-- insert by name as a fallback so that on an existing database where
-- IDs 1–3 belong to other programs, the seed programs are still
-- created with auto-assigned IDs and the name-based JOINs below
-- can resolve them.
--
-- The first INSERT uses ON CONFLICT DO NOTHING without a conflict
-- target so that BOTH id and name unique-constraint violations are
-- tolerated (e.g. when 'Digital Design' already exists under a
-- different ID).  The second INSERT catches the remaining case where
-- the seed ID was occupied by another program and the seed name did
-- not yet exist.

INSERT INTO programs (id, name)
VALUES
  (1, 'Administration'),
  (2, 'Digital Design'),
  (3, 'Photography')
ON CONFLICT DO NOTHING;

INSERT INTO programs (name)
VALUES
  ('Administration'),
  ('Digital Design'),
  ('Photography')
ON CONFLICT (name) DO NOTHING;

SELECT setval('programs_id_seq', GREATEST((SELECT MAX(id) FROM programs), 1));

-- ── Categories ────────────────────────────────────────────

INSERT INTO categories (id, label, parent_id, status, metadata)
VALUES
  (1, 'Architecture',           NULL, 'active', '{}'),
  (2, 'Panoramas',              NULL, 'active', '{}'),
  (3, 'Italian',                1,    'active', '{}'),
  (4, 'American',               1,    'active', '{}'),
  (5, 'Gothic',                 3,    'active', '{}'),
  (6, 'Synthetic Monitoring',   NULL, 'active', '{}')
ON CONFLICT (id) DO NOTHING;

SELECT setval('categories_id_seq', GREATEST((SELECT MAX(id) FROM categories), 1));

-- ── Category–Program associations ───────────────────────
-- Seed data exercises the inheritance hierarchy introduced by the
-- restricted-category-indicators feature (issue #382):
--
--   Architecture  -> Digital Design + Photography  (multi-program parent)
--     Italian     -> (none — inherits DD + Photo from Architecture)
--       Gothic    -> (none — inherits via Italian -> Architecture)
--     American    -> Digital Design               (narrows parent's set)
--   Panoramas    -> Photography                   (independent parent)
--   Synthetic Monitoring -> Administration        (monitor account access)
--
-- Clear seed-managed rows first so re-runs don't leave stale associations
-- from previous seed versions (e.g. children that no longer have direct
-- restrictions).  Categories 1–5 always use their seed IDs; the Synthetic
-- Monitoring category is resolved by label so that a user-created category
-- occupying ID 6 is never accidentally rewritten.
DELETE FROM category_programs WHERE category_id IN (1, 2, 3, 4, 5);
DELETE FROM category_programs
WHERE category_id = (
  SELECT id FROM categories
  WHERE label = 'Synthetic Monitoring' AND parent_id IS NULL
);

INSERT INTO category_programs (category_id, program_id)
SELECT c.category_id, p.id
FROM (VALUES
  (1, 'Digital Design'),   -- Architecture -> Digital Design  (parent restriction)
  (1, 'Photography'),      -- Architecture -> Photography     (parent restriction)
  (2, 'Photography'),      -- Panoramas    -> Photography     (independent parent)
  (4, 'Digital Design')    -- American     -> Digital Design  (narrows parent's {DD, Photo})
) AS c(category_id, program_name)
JOIN programs p ON p.name = c.program_name
ON CONFLICT (category_id, program_id) DO NOTHING;

-- Synthetic Monitoring -> Administration (monitor account access).
-- Resolved by label so the association targets the correct category and
-- program even when seed_media.py created the category under a different
-- ID (e.g. ID 6 was taken) or Administration has a different program ID.
INSERT INTO category_programs (category_id, program_id)
SELECT c.id, p.id
FROM categories c
CROSS JOIN programs p
WHERE c.label = 'Synthetic Monitoring' AND c.parent_id IS NULL
  AND p.name = 'Administration'
ON CONFLICT (category_id, program_id) DO NOTHING;

-- ── Images ────────────────────────────────────────────────

INSERT INTO images (id, name, thumb, tile_sources, category_id, copyright, description, active, metadata)
VALUES
  (1,
   'Duomo di Milano',
   'https://openseadragon.github.io/example-images/duomo/duomo_files/11/0_0.jpg',
   'https://openseadragon.github.io/example-images/duomo/duomo.dzi',
   3, 'Public Domain', 'OpenSeaDragon Examples', true, '{}'),
  (2,
   'Duomo di Milano (Gothic Detail)',
   'https://openseadragon.github.io/example-images/duomo/duomo_files/11/0_0.jpg',
   'https://openseadragon.github.io/example-images/duomo/duomo.dzi',
   5, 'Public Domain', 'OpenSeaDragon Examples', true, '{}'),
  (3,
   'Highsmith Panorama',
   'https://openseadragon.github.io/example-images/highsmith/highsmith_files/11/0_0.jpg',
   'https://openseadragon.github.io/example-images/highsmith/highsmith.dzi',
   4, 'Public Domain', 'Library of Congress', true, '{}'),
  (4,
   'Library of Congress',
   'https://openseadragon.github.io/example-images/highsmith/highsmith_files/11/0_0.jpg',
   'https://openseadragon.github.io/example-images/highsmith/highsmith.dzi',
   2, 'Public Domain', 'Library of Congress', true, '{}')
ON CONFLICT (id) DO NOTHING;

SELECT setval('images_id_seq', GREATEST((SELECT MAX(id) FROM images), 1));


-- ── Users ─────────────────────────────────────────────────

INSERT INTO users (id, name, email, password_hash, role, last_access, metadata)
VALUES
  (1, 'Haruki Tanaka',      'admin@example.ca',   '$2b$12$bD0vGhiySbmr6aqbp.fjeuF9VTVMaGiKOujX2aOoTIRxyjsNc4b2C', 'admin',      NULL, '{}'),
  (2, 'Carlos Henrique Souza',   'instructor@example.ca',     '$2b$12$bD0vGhiySbmr6aqbp.fjeuF9VTVMaGiKOujX2aOoTIRxyjsNc4b2C', 'instructor', NULL, '{}'),
  (3, 'Mira Patel',  'student@example.ca', '$2b$12$bD0vGhiySbmr6aqbp.fjeuF9VTVMaGiKOujX2aOoTIRxyjsNc4b2C', 'student',    NULL, '{}'),
  (4, 'Synthetic Student',  'synthetic.student@example.ca', '$2b$12$bD0vGhiySbmr6aqbp.fjeuF9VTVMaGiKOujX2aOoTIRxyjsNc4b2C', 'student',    NULL, '{"synthetic": true}')
ON CONFLICT (id) DO NOTHING;

SELECT setval('users_id_seq', GREATEST((SELECT MAX(id) FROM users), 1));

-- The staff user is inserted by email rather than a fixed id so that a
-- persistent dev database that already has an unrelated user at the next
-- id still gains the documented staff@example.ca login.

INSERT INTO users (name, email, password_hash, role, last_access, metadata)
SELECT 'Devon Staff', 'staff@example.ca',
       '$2b$12$bD0vGhiySbmr6aqbp.fjeuF9VTVMaGiKOujX2aOoTIRxyjsNc4b2C',
       'staff', NULL, '{}'
WHERE NOT EXISTS (
  SELECT 1 FROM users WHERE lower(email) = 'staff@example.ca'
);

-- ── User–Program associations ───────────────────────────
-- All program assignments are resolved by name so that an existing
-- database where seed program IDs (1–3) belong to other programs does
-- not cause users to be assigned to the wrong program.

INSERT INTO user_programs (user_id, program_id)
SELECT 1, p.id FROM programs p WHERE p.name = 'Administration'
ON CONFLICT (user_id, program_id) DO NOTHING;

INSERT INTO user_programs (user_id, program_id)
SELECT u.user_id, p.id
FROM (VALUES
  (2),  -- instructor
  (3)   -- student
) AS u(user_id)
CROSS JOIN programs p
WHERE p.name = 'Digital Design'
ON CONFLICT (user_id, program_id) DO NOTHING;

-- The synthetic student must share the monitor category's program.
DELETE FROM user_programs
WHERE user_id = (
  SELECT id FROM users
  WHERE email = 'synthetic.student@example.ca'
);

INSERT INTO user_programs (user_id, program_id)
SELECT u.id, p.id
FROM users u
CROSS JOIN programs p
WHERE u.email = 'synthetic.student@example.ca'
  AND p.name = 'Administration'
ON CONFLICT (user_id, program_id) DO NOTHING;


-- ── Collections ───────────────────────────────────────────
-- A categorized sequence collection filed under Architecture > Italian so
-- the Browse tree shows a collection tile (epic #1525). Owned by the seeded
-- instructor (users.id=2), public so all students can view it.

INSERT INTO collections (id, name, description, type, visibility, user_id, category_id, sort_order, viewport_state, version)
SELECT 1, 'Italian Cathedrals', 'Seeded sequence tour', 'sequence', 'public', 2, cat.id, 0, '{}', 1
FROM categories cat
JOIN categories parent ON parent.id = cat.parent_id
WHERE cat.label = 'Italian' AND parent.label = 'Architecture'
ON CONFLICT (id) DO NOTHING;

-- One collection per unified access level (epic #1975) for local testing:
-- the derived level is ``private`` when visibility='private', else
-- ``hidden`` when the flag is set, else the visibility value. Private is
-- never hidden and never filed (CHECK constraints).
INSERT INTO collections (id, name, description, type, visibility, hidden, user_id, category_id, sort_order, viewport_state, version)
VALUES
  -- Private: student-owned, unfiled.
  (2, 'Student Private Set', 'Mira''s private working set', 'sequence', 'private', false, 3, NULL, 0, '{}', 1),
  -- Hidden: staff-only audience (public + hidden flag), instructor-owned.
  (3, 'Faculty Working Set', 'Hidden from students while under review', 'sequence', 'public', true, 2, NULL, 0, '{}', 1),
  -- Restricted: scoped to Digital Design students.
  (4, 'Digital Design Review', 'Shared with the Digital Design program', 'sequence', 'restricted', false, 2, NULL, 0, '{}', 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO collection_programs (collection_id, program_id)
SELECT c.id, p.id FROM collections c, programs p
WHERE c.name = 'Digital Design Review' AND p.name = 'Digital Design'
ON CONFLICT (collection_id, program_id) DO NOTHING;

-- Owner rows: the owning user lives in collection_owners; collections.user_id
-- is creator-only audit (#1531).
INSERT INTO collection_owners (collection_id, user_id)
SELECT id, user_id FROM collections WHERE user_id IS NOT NULL
ON CONFLICT (collection_id, user_id) DO NOTHING;

INSERT INTO collection_images (collection_id, image_id, sort_order)
SELECT c.id, v.image_id, v.sort_order
FROM collections c
CROSS JOIN (VALUES (1, 0), (2, 1)) AS v(image_id, sort_order)
WHERE c.name = 'Italian Cathedrals' AND c.user_id = 2
AND NOT EXISTS (
  SELECT 1 FROM collection_images ci
  WHERE ci.collection_id = c.id AND ci.image_id = v.image_id
);

SELECT setval('collections_id_seq', GREATEST((SELECT MAX(id) FROM collections), 1));

-- ── Announcements ───────────────────────────────────────────

-- A pinned, live broadcast notice (audience='everyone', banner=false; pinned
-- posts need an expiry) and a draft release note (publish_at IS NULL) so every
-- surface has sample data.
INSERT INTO announcements
    (id, title, message, kind, author_id, audience, publish_at, expires_at, notified_at, pinned, banner)
VALUES
    (1, 'Welcome to HRIV', 'Browse the image library from **Home**, or use the search bar to jump straight to a slide.',
     'notice', 1, 'everyone', now(), now() + interval '1 year', now(), true, false),
    (2, 'Announcements have arrived', 'Release notes now live in the Announcements inbox alongside notices and events.',
     'release', 1, 'staff', NULL, NULL, NULL, false, false)
ON CONFLICT (id) DO NOTHING;

SELECT setval('announcements_id_seq', GREATEST((SELECT MAX(id) FROM announcements), 1));
