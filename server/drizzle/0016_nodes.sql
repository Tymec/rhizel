-- Node values live in Timescale hypertables (the db image is timescale/timescaledb; design M2 §3).
CREATE EXTENSION IF NOT EXISTS timescaledb;
--> statement-breakpoint
CREATE TABLE "binding" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"entity_id" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"role" text NOT NULL,
	"valid_from" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_to" timestamp with time zone,
	CONSTRAINT "binding_target_type_check" CHECK ("binding"."target_type" in ('reservoir', 'system'))
);
--> statement-breakpoint
CREATE TABLE "entity" (
	"node_id" text NOT NULL,
	"entity_id" text NOT NULL,
	"kind" text NOT NULL,
	"class" text,
	"unit" text,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"gone_at" timestamp with time zone,
	CONSTRAINT "entity_node_id_entity_id_pk" PRIMARY KEY("node_id","entity_id")
);
--> statement-breakpoint
CREATE TABLE "node" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"role" text NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"simulated" boolean DEFAULT false NOT NULL,
	"sim" jsonb,
	"power" text DEFAULT 'usb' NOT NULL,
	"report_s" integer,
	"last_meta" jsonb,
	"meta_at" timestamp with time zone,
	"conn" text DEFAULT 'unknown' NOT NULL,
	"conn_at" timestamp with time zone,
	"next_wake_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"bad_count" integer DEFAULT 0 NOT NULL,
	"bad_last" jsonb,
	"credential" text DEFAULT 'outside' NOT NULL,
	"credential_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "node_status_check" CHECK ("node"."status" in ('waiting', 'attached', 'removed')),
	CONSTRAINT "node_conn_check" CHECK ("node"."conn" in ('online', 'offline', 'asleep', 'unknown')),
	CONSTRAINT "node_power_check" CHECK ("node"."power" in ('usb', 'battery')),
	CONSTRAINT "node_credential_check" CHECK ("node"."credential" in ('app', 'outside'))
);
--> statement-breakpoint
CREATE TABLE "node_config" (
	"node_id" text PRIMARY KEY NOT NULL,
	"rev" integer NOT NULL,
	"desired" jsonb NOT NULL,
	"desired_at" timestamp with time zone NOT NULL,
	"reported_rev" integer,
	"reported" jsonb,
	"reported_at" timestamp with time zone,
	"rejected" jsonb
);
--> statement-breakpoint
CREATE TABLE "node_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"node_id" text NOT NULL,
	"type" text NOT NULL,
	"entity_id" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sample" (
	"time" timestamp with time zone NOT NULL,
	"node_id" text NOT NULL,
	"entity_id" text NOT NULL,
	"value" double precision,
	"quality" text DEFAULT 'ok' NOT NULL,
	"data" jsonb,
	CONSTRAINT "sample_node_id_entity_id_time_pk" PRIMARY KEY("node_id","entity_id","time")
);
--> statement-breakpoint
CREATE TABLE "sample_1h" (
	"bucket" timestamp with time zone NOT NULL,
	"node_id" text NOT NULL,
	"entity_id" text NOT NULL,
	"avg" double precision NOT NULL,
	"min" double precision NOT NULL,
	"max" double precision NOT NULL,
	"n" integer NOT NULL,
	CONSTRAINT "sample_1h_node_id_entity_id_bucket_pk" PRIMARY KEY("node_id","entity_id","bucket")
);
--> statement-breakpoint
CREATE TABLE "sample_5m" (
	"bucket" timestamp with time zone NOT NULL,
	"node_id" text NOT NULL,
	"entity_id" text NOT NULL,
	"avg" double precision NOT NULL,
	"min" double precision NOT NULL,
	"max" double precision NOT NULL,
	"n" integer NOT NULL,
	CONSTRAINT "sample_5m_node_id_entity_id_bucket_pk" PRIMARY KEY("node_id","entity_id","bucket")
);
--> statement-breakpoint
ALTER TABLE "system" ADD COLUMN "is_test" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "binding" ADD CONSTRAINT "binding_node_id_node_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."node"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity" ADD CONSTRAINT "entity_node_id_node_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."node"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "node_config" ADD CONSTRAINT "node_config_node_id_node_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."node"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "node_event" ADD CONSTRAINT "node_event_node_id_node_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."node"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "binding_target_idx" ON "binding" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "binding_open_uq" ON "binding" USING btree ("node_id","entity_id") WHERE "binding"."valid_to" is null;--> statement-breakpoint
CREATE INDEX "node_event_node_idx" ON "node_event" USING btree ("node_id","time");
--> statement-breakpoint
SELECT create_hypertable('sample', by_range('time', INTERVAL '1 day'));
--> statement-breakpoint
SELECT create_hypertable('sample_5m', by_range('bucket', INTERVAL '7 days'));
--> statement-breakpoint
SELECT create_hypertable('sample_1h', by_range('bucket', INTERVAL '30 days'));
--> statement-breakpoint
ALTER TABLE sample SET (timescaledb.compress, timescaledb.compress_segmentby = 'node_id, entity_id');
--> statement-breakpoint
SELECT add_compression_policy('sample', INTERVAL '7 days');
--> statement-breakpoint
SELECT add_retention_policy('sample', INTERVAL '30 days');
--> statement-breakpoint
SELECT add_retention_policy('sample_5m', INTERVAL '365 days');
