-- Data only, no schema change. Gives every install its starting "extras" switches and the welcome guide's flag.
-- An install that already uses a part of the app keeps it on; a fresh (empty) install gets everything off and
-- shows the welcome guide. Safe to run again: an existing row is never overwritten.
INSERT INTO "setting" ("key", "value")
SELECT 'extras', jsonb_build_object(
  'costs', EXISTS (SELECT 1 FROM "purchase") OR EXISTS (SELECT 1 FROM "energy_price") OR EXISTS (SELECT 1 FROM "market_price")
    OR EXISTS (SELECT 1 FROM "harvest" WHERE "value_minor" IS NOT NULL),
  'supplies', EXISTS (SELECT 1 FROM "product") OR EXISTS (SELECT 1 FROM "wish"),
  'nodes', EXISTS (SELECT 1 FROM "node" WHERE "status" <> 'removed'),
  'assistants', EXISTS (SELECT 1 FROM "access_key" WHERE "revoked_at" IS NULL)
)
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
INSERT INTO "setting" ("key", "value")
SELECT 'welcome_done', to_jsonb(
  EXISTS (SELECT 1 FROM "location") OR EXISTS (SELECT 1 FROM "plant") OR EXISTS (SELECT 1 FROM "system")
  OR EXISTS (SELECT 1 FROM "vessel") OR EXISTS (SELECT 1 FROM "seed_batch")
  OR EXISTS (SELECT 1 FROM "seed_packet") OR EXISTS (SELECT 1 FROM "product") OR EXISTS (SELECT 1 FROM "wish")
  OR EXISTS (SELECT 1 FROM "species" WHERE "source" <> 'builtin')
)
ON CONFLICT ("key") DO NOTHING;
