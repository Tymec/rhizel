CREATE TABLE "area" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"location_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "area_id_location_uq" UNIQUE("id","location_id"),
	CONSTRAINT "area_kind_check" CHECK ("area"."kind" in ('shelf', 'table', 'windowsill', 'floor', 'other'))
);
--> statement-breakpoint
CREATE TABLE "light_beside" (
	"equipment_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	CONSTRAINT "light_beside_equipment_id_target_type_target_id_pk" PRIMARY KEY("equipment_id","target_type","target_id"),
	CONSTRAINT "light_beside_target_type_check" CHECK ("light_beside"."target_type" in ('system', 'vessel', 'plant'))
);
--> statement-breakpoint
ALTER TABLE "equipment_serves" DROP CONSTRAINT "equipment_serves_target_type_check";--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "whole_room" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "system" ADD COLUMN "area_id" uuid;--> statement-breakpoint
ALTER TABLE "vessel" ADD COLUMN "area_id" uuid;--> statement-breakpoint
ALTER TABLE "area" ADD CONSTRAINT "area_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "light_beside" ADD CONSTRAINT "light_beside_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "area_location_name_uq" ON "area" USING btree ("location_id",lower("name"));--> statement-breakpoint
CREATE INDEX "area_location_sort_idx" ON "area" USING btree ("location_id","sort");--> statement-breakpoint
CREATE INDEX "light_beside_target_idx" ON "light_beside" USING btree ("target_type","target_id");--> statement-breakpoint
ALTER TABLE "system" ADD CONSTRAINT "system_area_fk" FOREIGN KEY ("area_id","location_id") REFERENCES "public"."area"("id","location_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vessel" ADD CONSTRAINT "vessel_area_fk" FOREIGN KEY ("area_id","location_id") REFERENCES "public"."area"("id","location_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "system_area_idx" ON "system" USING btree ("area_id");--> statement-breakpoint
CREATE INDEX "vessel_area_idx" ON "vessel" USING btree ("area_id");--> statement-breakpoint
ALTER TABLE "equipment_serves" ADD CONSTRAINT "equipment_serves_target_type_check" CHECK ("equipment_serves"."target_type" in ('system', 'vessel', 'plant', 'area'));--> statement-breakpoint
-- Fans with nothing picked were room fans: they now say so. Other empty equipment stays unset for the grower.
UPDATE "equipment" AS e SET "whole_room" = true
WHERE e."kind" = 'fan'
  AND NOT EXISTS (SELECT 1 FROM "equipment_serves" s WHERE s."equipment_id" = e."id");
