-- HRIV Image Library – seed data (dev/demo only)
--
-- Schema is managed by Alembic (see ``backend/app/migrations/``); this
-- file seeds demo data on top of the Alembic schema for local docker-compose
-- development.  It is executed by the ``seed`` compose service after the
-- ``migrate`` service (``alembic upgrade head``) completes.
--
-- Re-runs skip existing collections except for the two untouched legacy
-- demo fixtures identified below. Never run this seed on a deployed DB.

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
-- Course resources belong in Browse. Architecture admits Digital Design
-- and Photography; the review's own restriction still excludes Photography
-- alone. The student's Private collection stays Personal.
WITH fixtures(id, name, description, visibility, hidden, owner_email, category_id) AS (
  VALUES
    (1, 'Italian Cathedrals', 'Seeded sequence tour', 'public', false, 'instructor@example.ca', 3),
    (2, 'Student Private Set', 'Mira''s private working set', 'private', false, 'student@example.ca', NULL),
    (3, 'Faculty Working Set', 'Hidden from students while under review', 'public', true, 'instructor@example.ca', 1),
    (4, 'Digital Design Review', 'Shared with the Digital Design program', 'restricted', false, 'instructor@example.ca', 1)
), demo AS (
  SELECT f.*, u.id AS owner_id, p.id AS program_id
  FROM fixtures f
  JOIN users u ON u.email = f.owner_email AND u.active
    AND u.role = CASE WHEN f.id = 2 THEN 'student' ELSE 'instructor' END
  JOIN programs p ON p.name = 'Digital Design'
  WHERE f.category_id IS NULL OR EXISTS (
    SELECT FROM categories root
    WHERE root.id = 1 AND root.label = 'Architecture' AND root.parent_id IS NULL
      AND (f.category_id = root.id OR EXISTS (
        SELECT FROM categories child WHERE child.id = f.category_id
          AND child.parent_id = root.id AND child.label = 'Italian'
      ))
  )
), added AS (
  INSERT INTO collections (id, name, description, type, visibility, hidden, user_id, category_id)
  SELECT id, name, description, 'sequence', visibility, hidden, owner_id, category_id
  FROM demo
  ON CONFLICT (id) DO NOTHING
  RETURNING id, user_id, category_id
), new_owners AS (
  -- Never restore a removed owner from the creator audit column on re-seed.
  INSERT INTO collection_owners (collection_id, user_id)
  SELECT id, user_id FROM added
), new_scope AS (
  INSERT INTO collection_programs (collection_id, program_id)
  SELECT a.id, d.program_id FROM added a JOIN demo d USING (id) WHERE a.id = 4
), new_links AS (
  INSERT INTO collection_images (collection_id, image_id, sort_order)
  SELECT a.id, v.image_id, v.sort_order
  FROM added a CROSS JOIN (VALUES (1, 0), (2, 1)) AS v(image_id, sort_order)
  WHERE a.id = 1
), upgraded AS (
  -- Existing demo volumes: only the original, unedited instructor fixtures.
  -- Never infer ownership from a name/ID, or rewrite an edited audience.
  UPDATE collections c
  SET category_id = d.category_id, version = c.version + 1, updated_at = now()
  FROM demo d
  WHERE c.id = d.id AND d.id IN (3, 4) AND c.version = 1 AND c.category_id IS NULL
    AND c.name = d.name AND c.description = d.description AND c.type = 'sequence'
    AND c.visibility = d.visibility AND c.hidden = d.hidden
    AND c.user_id = d.owner_id AND c.owner_program_id IS NULL
    AND ARRAY(SELECT user_id FROM collection_owners WHERE collection_id = c.id) = ARRAY[d.owner_id]
    AND ARRAY(SELECT program_id FROM collection_programs WHERE collection_id = c.id)
        = CASE WHEN d.id = 4 THEN ARRAY[d.program_id] ELSE ARRAY[]::integer[] END
    AND NOT EXISTS (SELECT FROM collection_groups WHERE collection_id = c.id)
    AND NOT EXISTS (SELECT FROM images WHERE home_collection_id = c.id)
    AND NOT EXISTS (SELECT FROM source_images WHERE home_collection_id = c.id
                    AND status IN ('pending', 'processing'))
    AND NOT EXISTS (SELECT FROM bulk_import_jobs WHERE home_collection_id = c.id
                    AND status IN ('pending', 'processing'))
  RETURNING c.category_id
), changed_scopes AS (
  -- Unfiled collections had no tile scope. Invalidate the new scopes once.
  INSERT INTO tile_order_revisions (scope_key, revision)
  SELECT category_id, 2 FROM (
    SELECT category_id FROM added WHERE category_id IS NOT NULL
    UNION SELECT category_id FROM upgraded
  ) AS changed
  ON CONFLICT (scope_key) DO UPDATE
    SET revision = tile_order_revisions.revision + 1, updated_at = now()
  RETURNING scope_key
)
INSERT INTO browse_state (id, revision)
SELECT 1, 1 WHERE EXISTS (SELECT FROM changed_scopes)
ON CONFLICT (id) DO UPDATE SET revision = browse_state.revision + 1, updated_at = now();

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
