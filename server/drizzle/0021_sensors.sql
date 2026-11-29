CREATE TABLE "alert" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope_type" text NOT NULL,
	"scope_id" text NOT NULL,
	"kind" text NOT NULL,
	"metric" text,
	"severity" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"acked_at" timestamp with time zone,
	"acked_by" text,
	"value" real,
	"limit" real,
	"test" boolean DEFAULT false NOT NULL,
	"notified_at" timestamp with time zone,
	"held_at" timestamp with time zone,
	"urgent_sent" boolean DEFAULT false NOT NULL,
	CONSTRAINT "alert_scope_type_check" CHECK ("alert"."scope_type" in ('system', 'reservoir', 'node')),
	CONSTRAINT "alert_kind_check" CHECK ("alert"."kind" in ('out_of_range', 'level_critical', 'node_offline', 'battery_low', 'stale_entity', 'broker_down')),
	CONSTRAINT "alert_severity_check" CHECK ("alert"."severity" in ('warning', 'critical'))
);
--> statement-breakpoint
CREATE TABLE "target" (
	"system_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"min" real,
	"max" real,
	"crit_min" real,
	"crit_max" real,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "target_system_id_metric_pk" PRIMARY KEY("system_id","metric"),
	CONSTRAINT "target_metric_check" CHECK ("target"."metric" in ('ph', 'ec', 'water_c', 'air_c', 'humidity_pct'))
);
--> statement-breakpoint
ALTER TABLE "notify_log" DROP CONSTRAINT "notify_log_state_check";--> statement-breakpoint
ALTER TABLE "notify_target" ALTER COLUMN "topics" SET DEFAULT '["digest","urgent","warnings","node_health"]'::jsonb;--> statement-breakpoint
ALTER TABLE "push_device" ALTER COLUMN "topics" SET DEFAULT '["digest","urgent","warnings","node_health"]'::jsonb;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "closed_by" text;--> statement-breakpoint
ALTER TABLE "target" ADD CONSTRAINT "target_system_id_system_id_fk" FOREIGN KEY ("system_id") REFERENCES "public"."system"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alert_open_uq" ON "alert" USING btree ("scope_type","scope_id","kind",coalesce("metric", '')) WHERE "alert"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "alert_recent_idx" ON "alert" USING btree ("closed_at","opened_at");--> statement-breakpoint
ALTER TABLE "notify_log" ADD CONSTRAINT "notify_log_state_check" CHECK ("notify_log"."state" in ('sent', 'empty', 'failed', 'held'));--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_closed_by_check" CHECK ("task"."closed_by" in ('grower', 'reading', 'sensor'));--> statement-breakpoint
-- Notification categories (M5a): a phone or service that had "alert" gets Urgent, Warnings and Node health.
UPDATE "push_device" SET "topics" = (
	SELECT jsonb_agg(DISTINCT t) FROM jsonb_array_elements_text("topics" || '["urgent","warnings","node_health"]'::jsonb) t
	WHERE t <> 'alert'
) WHERE "topics" ? 'alert';--> statement-breakpoint
UPDATE "notify_target" SET "topics" = (
	SELECT jsonb_agg(DISTINCT t) FROM jsonb_array_elements_text("topics" || '["urgent","warnings","node_health"]'::jsonb) t
	WHERE t <> 'alert'
) WHERE "topics" ? 'alert';
