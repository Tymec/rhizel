CREATE TABLE "care_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope_type" text NOT NULL,
	"scope_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"every_days" integer,
	"learn" boolean DEFAULT false NOT NULL,
	"text" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"source" text NOT NULL,
	"anchor_at" timestamp with time zone DEFAULT now() NOT NULL,
	"snoozed_until" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "care_rule_scope_type_check" CHECK ("care_rule"."scope_type" in ('system', 'vessel', 'plant')),
	CONSTRAINT "care_rule_kind_check" CHECK ("care_rule"."kind" in ('top_up', 'reservoir_change', 'reading', 'ph_adjust', 'ec_adjust', 'flush', 'clean', 'calibrate', 'check', 'check_trays', 'water', 'fertilize', 'rotate', 'repot', 'prune', 'wipe_leaves', 'mist', 'change_water', 'treat', 'custom')),
	CONSTRAINT "care_rule_source_check" CHECK ("care_rule"."source" in ('template', 'user')),
	CONSTRAINT "care_rule_every_days_check" CHECK ("care_rule"."every_days" is null or "care_rule"."every_days" between 1 and 365)
);
--> statement-breakpoint
CREATE TABLE "maintenance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope_type" text NOT NULL,
	"scope_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text,
	"source" text DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_scope_type_check" CHECK ("maintenance"."scope_type" in ('system', 'vessel', 'plant')),
	CONSTRAINT "maintenance_kind_check" CHECK ("maintenance"."kind" in ('top_up', 'reservoir_change', 'reading', 'ph_adjust', 'ec_adjust', 'flush', 'clean', 'calibrate', 'check', 'check_trays', 'water', 'fertilize', 'rotate', 'repot', 'prune', 'wipe_leaves', 'mist', 'change_water', 'treat', 'custom'))
);
--> statement-breakpoint
CREATE TABLE "manual_reading" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"scope_type" text NOT NULL,
	"scope_id" uuid NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"metric" text NOT NULL,
	"value" real NOT NULL,
	"note" text,
	CONSTRAINT "manual_reading_scope_type_check" CHECK ("manual_reading"."scope_type" in ('system', 'vessel', 'plant')),
	CONSTRAINT "manual_reading_metric_check" CHECK ("manual_reading"."metric" in ('ph', 'ec', 'water_c'))
);
--> statement-breakpoint
CREATE TABLE "setting" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid,
	"scope_type" text NOT NULL,
	"scope_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"due" date NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"snoozed_until" date,
	"text" text,
	"source" text NOT NULL,
	"metric" text,
	"done_at" timestamp with time zone,
	"maintenance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_scope_type_check" CHECK ("task"."scope_type" in ('system', 'vessel', 'plant')),
	CONSTRAINT "task_kind_check" CHECK ("task"."kind" in ('top_up', 'reservoir_change', 'reading', 'ph_adjust', 'ec_adjust', 'flush', 'clean', 'calibrate', 'check', 'check_trays', 'water', 'fertilize', 'rotate', 'repot', 'prune', 'wipe_leaves', 'mist', 'change_water', 'treat', 'custom')),
	CONSTRAINT "task_state_check" CHECK ("task"."state" in ('open', 'done', 'snoozed', 'skipped')),
	CONSTRAINT "task_source_check" CHECK ("task"."source" in ('reading', 'one_off'))
);
--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_rule_id_care_rule_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."care_rule"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "care_rule_scope_kind_uq" ON "care_rule" USING btree ("scope_type","scope_id","kind") WHERE "care_rule"."kind" <> 'custom';--> statement-breakpoint
CREATE INDEX "maintenance_scope_idx" ON "maintenance" USING btree ("scope_type","scope_id","kind","time");--> statement-breakpoint
CREATE INDEX "manual_reading_scope_idx" ON "manual_reading" USING btree ("scope_type","scope_id","metric","time");--> statement-breakpoint
CREATE INDEX "manual_reading_entry_idx" ON "manual_reading" USING btree ("entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_open_reading_uq" ON "task" USING btree ("scope_type","scope_id","kind") WHERE "task"."state" = 'open' and "task"."source" = 'reading';--> statement-breakpoint
CREATE INDEX "task_open_idx" ON "task" USING btree ("state","due");