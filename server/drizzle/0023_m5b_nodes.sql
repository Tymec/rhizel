CREATE TABLE "calibration" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"entity_id" text NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"points" jsonb NOT NULL,
	"slope_pct" real,
	"offset_mv" real,
	"k_factor" real,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "commissioning" RENAME COLUMN "device_id" TO "node_id";--> statement-breakpoint
ALTER TABLE "commissioning" ALTER COLUMN "node_id" SET DATA TYPE text USING "node_id"::text;--> statement-breakpoint
ALTER TABLE "alert" DROP CONSTRAINT "alert_kind_check";--> statement-breakpoint
ALTER TABLE "binding" DROP CONSTRAINT "binding_target_type_check";--> statement-breakpoint
ALTER TABLE "commissioning" DROP CONSTRAINT "commissioning_one_owner_check";--> statement-breakpoint
ALTER TABLE "binding" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "rack_id" uuid;--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "chem_s" integer;--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "tds_factor" real;--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "light_config" jsonb;--> statement-breakpoint
ALTER TABLE "calibration" ADD CONSTRAINT "calibration_node_id_node_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."node"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calibration_node_entity_time_idx" ON "calibration" USING btree ("node_id","entity_id","time");--> statement-breakpoint
ALTER TABLE "commissioning" ADD CONSTRAINT "commissioning_node_id_node_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."node"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "node" ADD CONSTRAINT "node_rack_id_rack_id_fk" FOREIGN KEY ("rack_id") REFERENCES "public"."rack"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_kind_check" CHECK ("alert"."kind" in ('out_of_range', 'level_critical', 'node_offline', 'battery_low', 'stale_entity', 'broker_down', 'uncalibrated', 'calibration_due', 'probe_slope_low', 'pen_mismatch', 'config_out_of_sync'));--> statement-breakpoint
ALTER TABLE "binding" ADD CONSTRAINT "binding_target_type_check" CHECK ("binding"."target_type" in ('reservoir', 'system', 'rack'));--> statement-breakpoint
ALTER TABLE "commissioning" ADD CONSTRAINT "commissioning_one_owner_check" CHECK (("commissioning"."system_id" is null) <> ("commissioning"."node_id" is null));--> statement-breakpoint
ALTER TABLE "node" ADD CONSTRAINT "node_chem_s_check" CHECK ("node"."chem_s" is null or ("node"."chem_s" >= 30 and "node"."chem_s" <= 3600));--> statement-breakpoint
ALTER TABLE "node" ADD CONSTRAINT "node_tds_factor_check" CHECK ("node"."tds_factor" is null or ("node"."tds_factor" >= 0.4 and "node"."tds_factor" <= 1.0));