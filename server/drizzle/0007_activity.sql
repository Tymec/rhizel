CREATE TABLE "activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"time" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" uuid,
	"actor_label" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"target_label" text,
	"entry_type" text,
	"entry_id" text,
	"place_id" uuid,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reason" jsonb,
	"group_id" uuid,
	CONSTRAINT "activity_actor_type_check" CHECK ("activity"."actor_type" in ('user', 'assistant', 'automation', 'system'))
);
--> statement-breakpoint
CREATE INDEX "activity_time_idx" ON "activity" USING btree ("time","id");--> statement-breakpoint
CREATE INDEX "activity_target_idx" ON "activity" USING btree ("target_type","target_id","time");--> statement-breakpoint
CREATE INDEX "activity_entry_idx" ON "activity" USING btree ("entry_type","entry_id");--> statement-breakpoint
CREATE INDEX "activity_actor_idx" ON "activity" USING btree ("actor_type","time");--> statement-breakpoint
CREATE INDEX "activity_place_idx" ON "activity" USING btree ("place_id","time");--> statement-breakpoint
CREATE INDEX "activity_group_idx" ON "activity" USING btree ("group_id");--> statement-breakpoint
CREATE FUNCTION activity_add_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'activity is add-only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER activity_add_only BEFORE UPDATE OR DELETE ON "activity" FOR EACH STATEMENT EXECUTE FUNCTION activity_add_only();
