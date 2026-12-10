-- Ending a plant now resolves its open health issues; this does the same for plants ended before that. They are
-- resolved when the plant ended, or at their own start if that is later. Safe to run again: only open ones change.
UPDATE "health_issue" AS h
SET "resolved_at" = greatest(p."ended_at", h."started_at"),
    "note" = concat_ws(E'\n', h."note", 'plant ended')
FROM "plant" AS p
WHERE p."id" = h."plant_id"
  AND h."resolved_at" IS NULL
  AND p."status" <> 'alive'
  AND p."ended_at" IS NOT NULL;
