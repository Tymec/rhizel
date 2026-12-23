-- photo.owner_id becomes text, for node ids. The plant guard (0022) cast every id to uuid up front; it now casts
-- only where the row points at a plant or a note. The trigger on photo depends on the column, so it is put back after.
CREATE OR REPLACE FUNCTION plant_ref_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r jsonb := to_jsonb(NEW);
  t text := r->>TG_ARGV[0];
BEGIN
  IF t = 'plant' THEN
    PERFORM 1 FROM plant WHERE id = (r->>TG_ARGV[1])::uuid FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE foreign_key_violation USING MESSAGE = format('%s points at a plant that is gone', TG_TABLE_NAME);
    END IF;
  ELSIF t = 'journal' AND TG_TABLE_NAME = 'photo' THEN
    PERFORM 1 FROM journal_entry WHERE id = (r->>TG_ARGV[1])::uuid FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE foreign_key_violation USING MESSAGE = 'photo points at a note that is gone';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER photo_plant_ref ON "photo";--> statement-breakpoint
ALTER TABLE "photo" DROP CONSTRAINT "photo_owner_type_check";--> statement-breakpoint
ALTER TABLE "photo" ALTER COLUMN "owner_id" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_owner_type_check" CHECK ("photo"."owner_type" in ('plant', 'system', 'vessel', 'batch', 'journal', 'health_issue', 'packet', 'purchase', 'equipment', 'node', 'product'));--> statement-breakpoint
CREATE TRIGGER photo_plant_ref BEFORE INSERT OR UPDATE OF owner_type, owner_id ON "photo"
  FOR EACH ROW EXECUTE FUNCTION plant_ref_guard('owner_type', 'owner_id');
