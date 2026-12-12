CREATE TABLE "env_reading" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"value" real NOT NULL,
	"time" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "env_reading_target_check" CHECK ("env_reading"."target_type" in ('area', 'system', 'vessel', 'plant', 'equipment')),
	CONSTRAINT "env_reading_metric_check" CHECK ("env_reading"."metric" in ('lux', 'probe_c'))
);
--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "level" smallint;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "level_max" smallint;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "measured_level" smallint;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "on_at" time;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "off_at" time;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "setpoint_c" real;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "measured_watts" real;--> statement-breakpoint
ALTER TABLE "equipment_period" ADD COLUMN "used_watts" real;--> statement-breakpoint
CREATE INDEX "env_reading_target_idx" ON "env_reading" USING btree ("target_type","target_id","metric","time");--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_level_check" CHECK (("equipment"."level" is null) = ("equipment"."level_max" is null) and ("equipment"."level" is null or "equipment"."level" between 1 and "equipment"."level_max") and ("equipment"."level_max" is null or "equipment"."level_max" between 2 and 100));--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_schedule_check" CHECK (("equipment"."on_at" is null) = ("equipment"."off_at" is null) and ("equipment"."on_at" is null or "equipment"."on_at" <> "equipment"."off_at"));--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_setpoint_check" CHECK ("equipment"."setpoint_c" is null or "equipment"."setpoint_c" between 5 and 45);--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_measured_check" CHECK ("equipment"."measured_watts" is null or "equipment"."measured_watts" > 0);