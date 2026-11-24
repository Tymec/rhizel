CREATE TABLE "plant_recovery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plant_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"reason" text NOT NULL,
	"maintenance_id" uuid,
	"edited" boolean DEFAULT false NOT NULL,
	"settled_logged" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plant_recovery_reason_check" CHECK ("plant_recovery"."reason" in ('repot', 'division', 'cutting', 'medium_change', 'manual')),
	CONSTRAINT "plant_recovery_span_check" CHECK ("plant_recovery"."ends_at" > "plant_recovery"."started_at")
);
--> statement-breakpoint
ALTER TABLE "plant" ADD COLUMN "tracking" text DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "plant_recovery" ADD CONSTRAINT "plant_recovery_plant_id_plant_id_fk" FOREIGN KEY ("plant_id") REFERENCES "public"."plant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plant_recovery_plant_idx" ON "plant_recovery" USING btree ("plant_id","started_at");--> statement-breakpoint
CREATE INDEX "plant_recovery_maintenance_idx" ON "plant_recovery" USING btree ("maintenance_id");--> statement-breakpoint
ALTER TABLE "plant" ADD CONSTRAINT "plant_tracking_check" CHECK ("plant"."tracking" in ('full', 'display'));