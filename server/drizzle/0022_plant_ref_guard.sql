-- Rows that point at a plant (or a plant's note) by type + id have no foreign key. This guard gives them the
-- same safety: it locks the plant or note row (FOR KEY SHARE, as a foreign key check does) until the write
-- commits, so a plant being removed at the same moment (put back in its batch) either waits for the write and
-- then sees it, or removes the plant first and the write fails as a foreign key violation (23503).
-- TG_ARGV: the type column, the id column.
CREATE FUNCTION plant_ref_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r jsonb := to_jsonb(NEW);
  t text := r->>TG_ARGV[0];
  i uuid := (r->>TG_ARGV[1])::uuid;
BEGIN
  IF t = 'plant' THEN
    PERFORM 1 FROM plant WHERE id = i FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE foreign_key_violation USING MESSAGE = format('%s points at a plant that is gone', TG_TABLE_NAME);
    END IF;
  ELSIF t = 'journal' AND TG_TABLE_NAME = 'photo' THEN
    PERFORM 1 FROM journal_entry WHERE id = i FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE foreign_key_violation USING MESSAGE = 'photo points at a note that is gone';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER photo_plant_ref BEFORE INSERT OR UPDATE OF owner_type, owner_id ON "photo"
  FOR EACH ROW EXECUTE FUNCTION plant_ref_guard('owner_type', 'owner_id');
--> statement-breakpoint
CREATE TRIGGER maintenance_plant_ref BEFORE INSERT OR UPDATE OF scope_type, scope_id ON "maintenance"
  FOR EACH ROW EXECUTE FUNCTION plant_ref_guard('scope_type', 'scope_id');
--> statement-breakpoint
CREATE TRIGGER manual_reading_plant_ref BEFORE INSERT OR UPDATE OF scope_type, scope_id ON "manual_reading"
  FOR EACH ROW EXECUTE FUNCTION plant_ref_guard('scope_type', 'scope_id');
--> statement-breakpoint
CREATE TRIGGER care_rule_plant_ref BEFORE INSERT OR UPDATE OF scope_type, scope_id ON "care_rule"
  FOR EACH ROW EXECUTE FUNCTION plant_ref_guard('scope_type', 'scope_id');
--> statement-breakpoint
CREATE TRIGGER task_plant_ref BEFORE INSERT OR UPDATE OF scope_type, scope_id ON "task"
  FOR EACH ROW EXECUTE FUNCTION plant_ref_guard('scope_type', 'scope_id');
--> statement-breakpoint
CREATE TRIGGER equipment_serves_plant_ref BEFORE INSERT OR UPDATE OF target_type, target_id ON "equipment_serves"
  FOR EACH ROW EXECUTE FUNCTION plant_ref_guard('target_type', 'target_id');
--> statement-breakpoint
CREATE TRIGGER product_use_plant_ref BEFORE INSERT OR UPDATE OF target_type, target_id ON "product_use"
  FOR EACH ROW EXECUTE FUNCTION plant_ref_guard('target_type', 'target_id');
--> statement-breakpoint
CREATE TRIGGER purchase_share_plant_ref BEFORE INSERT OR UPDATE OF target_type, target_id ON "purchase_share"
  FOR EACH ROW EXECUTE FUNCTION plant_ref_guard('target_type', 'target_id');
--> statement-breakpoint
CREATE TRIGGER purchase_line_plant_ref BEFORE INSERT OR UPDATE OF link_type, link_id ON "purchase_line"
  FOR EACH ROW EXECUTE FUNCTION plant_ref_guard('link_type', 'link_id');
