CREATE TABLE "safety_test" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"entity_id" text NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"result" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "safety_test_result_check" CHECK ("safety_test"."result" in ('passed', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "alert" DROP CONSTRAINT "alert_scope_type_check";--> statement-breakpoint
ALTER TABLE "alert" DROP CONSTRAINT "alert_kind_check";--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "safety" jsonb;--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "safety_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "safety_test" ADD CONSTRAINT "safety_test_node_id_node_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."node"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "safety_test_node_entity_time_idx" ON "safety_test" USING btree ("node_id","entity_id","time");--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_scope_type_check" CHECK ("alert"."scope_type" in ('system', 'reservoir', 'node', 'rack'));--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_kind_check" CHECK ("alert"."kind" in ('out_of_range', 'level_critical', 'node_offline', 'battery_low', 'stale_entity', 'broker_down', 'uncalibrated', 'calibration_due', 'probe_slope_low', 'pen_mismatch', 'config_out_of_sync', 'leak', 'floor_leak', 'bus_tripped', 'bus_disagreement', 'safe_hold', 'probe_fault', 'maintenance_expiring', 'sensor_test_due', 'rack_node_silent'));