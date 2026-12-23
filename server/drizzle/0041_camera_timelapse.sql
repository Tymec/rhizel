CREATE TABLE "camera_still" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL,
	"hour_at" timestamp with time zone NOT NULL,
	"taken_at" timestamp with time zone NOT NULL,
	"file" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "camera" ADD COLUMN "timelapse" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "camera_still" ADD CONSTRAINT "camera_still_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "camera_still_hour_idx" ON "camera_still" USING btree ("equipment_id","hour_at");