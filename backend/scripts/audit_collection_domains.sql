-- #2152: run with a read-only connection. One snapshot, aggregate output only.
-- Counts overlap. review_total counts each collection at most once.
WITH owners AS (
    SELECT o.collection_id, count(*) AS people,
           bool_or(u.role = 'student') AS student,
           bool_or(u.role = 'staff') AS staff,
           bool_or(u.role IN ('admin', 'instructor')) AS curator,
           bool_or(u.active) AS active
    FROM collection_owners o JOIN users u ON u.id = o.user_id
    GROUP BY o.collection_id
), facts AS (
    SELECT c.category_id IS NOT NULL AS filed, c.visibility, c.hidden, c.type,
           c.owner_program_id IS NOT NULL AS program,
           coalesce(o.people, 0) AS people,
           coalesce(o.student, false) AS student,
           coalesce(o.staff, false) AS staff,
           coalesce(o.curator, false) AS curator,
           coalesce(o.active, false) AS active,
           (EXISTS (SELECT FROM collection_programs WHERE collection_id = c.id)
            OR EXISTS (SELECT FROM collection_groups WHERE collection_id = c.id)) AS targeted,
           -- Match collection_holds_images: links and completed jobs are not homes.
           EXISTS (SELECT FROM images WHERE home_collection_id = c.id) AS holds,
           (EXISTS (SELECT FROM source_images WHERE home_collection_id = c.id
                    AND status IN ('pending', 'processing'))
            OR EXISTS (SELECT FROM bulk_import_jobs WHERE home_collection_id = c.id
                       AND status IN ('pending', 'processing'))) AS in_flight
    FROM collections c LEFT JOIN owners o ON o.collection_id = c.id
), checks AS (
    SELECT *,
           (holds OR in_flight) AND
               (NOT filed OR type <> 'sequence' OR NOT (program OR curator)) AS invalid_home,
           (visibility = 'restricted') <> targeted AS scope_mismatch,
           CASE WHEN filed THEN NOT program AND NOT active
                ELSE people <> 1 OR program OR NOT active END AS review_owners
    FROM facts
)
SELECT CASE WHEN filed THEN 'filed' ELSE 'unfiled' END AS location,
       count(*) AS total,
       count(*) FILTER (WHERE review_owners OR invalid_home OR scope_mismatch
                       OR (filed AND (student OR staff OR visibility = 'private'))
                       OR (NOT filed AND (hidden OR visibility = 'restricted'))) AS review_total,
       count(*) FILTER (WHERE people > 1) AS shared,
       count(*) FILTER (WHERE program) AS program_owned,
       count(*) FILTER (WHERE people = 0 AND NOT program) AS ownerless,
       count(*) FILTER (WHERE people > 0 AND NOT active AND NOT program) AS inactive_only,
       count(*) FILTER (WHERE student) AS student_owned,
       count(*) FILTER (WHERE staff) AS staff_owned,
       count(*) FILTER (WHERE visibility = 'private') AS private,
       count(*) FILTER (WHERE visibility = 'public') AS public,
       count(*) FILTER (WHERE visibility = 'restricted') AS restricted,
       count(*) FILTER (WHERE scope_mismatch) AS scope_mismatch,
       count(*) FILTER (WHERE hidden) AS hidden,
       count(*) FILTER (WHERE hidden AND student) AS hidden_student_owned,
       count(*) FILTER (WHERE hidden AND (holds OR in_flight)) AS hidden_holder,
       count(*) FILTER (WHERE holds) AS original_images_present,
       count(*) FILTER (WHERE in_flight) AS pending_destination,
       count(*) FILTER (WHERE holds OR in_flight) AS holders,
       count(*) FILTER (WHERE invalid_home) AS invalid_home
FROM checks
GROUP BY filed
ORDER BY filed;
