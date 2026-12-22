ALTER TABLE "task" DROP CONSTRAINT "task_source_check";--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "batch_id" uuid;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_batch_id_seed_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."seed_batch"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_open_heat_uq" ON "task" USING btree ("scope_type","scope_id") WHERE "task"."state" = 'open' and "task"."source" = 'heat';--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_source_check" CHECK ("task"."source" in ('reading', 'one_off', 'heat'));--> statement-breakpoint
-- From here on the app knows which trays were on heat: a batch sown before this day reads "not known", never "no heat".
INSERT INTO "setting" ("key", "value")
VALUES ('heat_since', to_jsonb(to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))
ON CONFLICT ("key") DO NOTHING;
