ALTER TABLE "activity" ADD COLUMN "undone_by" uuid;--> statement-breakpoint
-- Activity stays add-only. The one change allowed is marking an entry undone, once: undone_by goes from empty to
-- the id of the entry that undid it, and nothing else in the row changes.
DROP TRIGGER activity_add_only ON "activity";--> statement-breakpoint
CREATE TRIGGER activity_add_only BEFORE DELETE ON "activity" FOR EACH STATEMENT EXECUTE FUNCTION activity_add_only();--> statement-breakpoint
CREATE FUNCTION activity_undone_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.undone_by IS NULL AND NEW.undone_by IS NOT NULL
     AND to_jsonb(NEW) - 'undone_by' = to_jsonb(OLD) - 'undone_by' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'activity is add-only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER activity_undone_only BEFORE UPDATE ON "activity" FOR EACH ROW EXECUTE FUNCTION activity_undone_only();
