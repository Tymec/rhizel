CREATE TABLE "ext_device" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"topic" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"stale_after_s" integer DEFAULT 7200 NOT NULL,
	"on_words" text[] DEFAULT '{on,true,1,open}'::text[] NOT NULL,
	"off_words" text[] DEFAULT '{off,false,0,closed}'::text[] NOT NULL,
	"last_payload" text,
	"last_at" timestamp with time zone,
	"bad_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ext_device_topic_unique" UNIQUE("topic"),
	CONSTRAINT "ext_device_aliases_cap" CHECK (cardinality("ext_device"."aliases") <= 10),
	CONSTRAINT "ext_device_stale_check" CHECK ("ext_device"."stale_after_s" between 300 and 604800),
	CONSTRAINT "ext_device_topic_check" CHECK (octet_length("ext_device"."topic") between 1 and 200 and strpos("ext_device"."topic", '+') = 0 and strpos("ext_device"."topic", '#') = 0
        and left("ext_device"."topic", 1) not in ('$', '/')
        and lower(split_part("ext_device"."topic", '/', 1)) <> 'rhizel')
);
--> statement-breakpoint
CREATE TABLE "ext_login" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"username" text NOT NULL,
	"prefixes" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"password_set_at" timestamp with time zone,
	CONSTRAINT "ext_login_username_unique" UNIQUE("username"),
	CONSTRAINT "ext_login_username_check" CHECK ("ext_login"."username" ~ '^ext-[a-z0-9-]{1,40}$'),
	CONSTRAINT "ext_login_prefixes_check" CHECK (cardinality("ext_login"."prefixes") between 1 and 4)
);
--> statement-breakpoint
CREATE TABLE "ext_mapping" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" uuid NOT NULL,
	"path" text DEFAULT '' NOT NULL,
	"metric" text NOT NULL,
	"target_type" text,
	"target_id" uuid,
	"scale" real DEFAULT 1 NOT NULL,
	"offset" real DEFAULT 0 NOT NULL,
	"alert_min" real,
	"alert_max" real,
	"last_value" real,
	"last_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ext_mapping_device_path_metric_uq" UNIQUE("device_id","path","metric"),
	CONSTRAINT "ext_mapping_metric_check" CHECK ("ext_mapping"."metric" in ('lux', 'air_c', 'rh', 'probe_c', 'watts', 'on')),
	CONSTRAINT "ext_mapping_target_type_check" CHECK ("ext_mapping"."target_type" in ('area', 'system', 'vessel', 'plant', 'equipment')),
	CONSTRAINT "ext_mapping_target_both_check" CHECK (("ext_mapping"."target_type" is null) = ("ext_mapping"."target_id" is null)),
	CONSTRAINT "ext_mapping_pairing_check" CHECK ("ext_mapping"."target_type" is null or ("ext_mapping"."metric" in ('lux', 'air_c', 'rh') and "ext_mapping"."target_type" <> 'equipment')
        or ("ext_mapping"."metric" in ('probe_c', 'watts', 'on') and "ext_mapping"."target_type" = 'equipment')),
	CONSTRAINT "ext_mapping_limits_check" CHECK (("ext_mapping"."alert_min" is null and "ext_mapping"."alert_max" is null) or "ext_mapping"."metric" in ('air_c', 'rh', 'probe_c', 'watts'))
);
--> statement-breakpoint
CREATE TABLE "ext_sample" (
	"time" timestamp with time zone NOT NULL,
	"mapping_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"value" real NOT NULL,
	CONSTRAINT "ext_sample_mapping_id_time_pk" PRIMARY KEY("mapping_id","time")
);
--> statement-breakpoint
CREATE TABLE "ext_sample_1h" (
	"bucket" timestamp with time zone NOT NULL,
	"mapping_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"avg" double precision NOT NULL,
	"min" double precision NOT NULL,
	"max" double precision NOT NULL,
	"n" integer NOT NULL,
	CONSTRAINT "ext_sample_1h_mapping_id_target_type_target_id_metric_bucket_pk" PRIMARY KEY("mapping_id","target_type","target_id","metric","bucket")
);
--> statement-breakpoint
CREATE TABLE "ext_sample_5m" (
	"bucket" timestamp with time zone NOT NULL,
	"mapping_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"avg" double precision NOT NULL,
	"min" double precision NOT NULL,
	"max" double precision NOT NULL,
	"n" integer NOT NULL,
	CONSTRAINT "ext_sample_5m_mapping_id_target_type_target_id_metric_bucket_pk" PRIMARY KEY("mapping_id","target_type","target_id","metric","bucket")
);
--> statement-breakpoint
ALTER TABLE "alert" DROP CONSTRAINT "alert_scope_type_check";--> statement-breakpoint
ALTER TABLE "ext_mapping" ADD CONSTRAINT "ext_mapping_device_id_ext_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."ext_device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ext_mapping_target_idx" ON "ext_mapping" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "ext_sample_target_idx" ON "ext_sample" USING btree ("target_type","target_id","metric","time" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "ext_sample_1h_target_idx" ON "ext_sample_1h" USING btree ("target_type","target_id","metric","bucket");--> statement-breakpoint
CREATE INDEX "ext_sample_5m_target_idx" ON "ext_sample_5m" USING btree ("target_type","target_id","metric","bucket");--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_scope_type_check" CHECK ("alert"."scope_type" in ('system', 'reservoir', 'node', 'rack', 'external'));--> statement-breakpoint
SELECT create_hypertable('ext_sample', by_range('time', INTERVAL '1 day'));--> statement-breakpoint
SELECT create_hypertable('ext_sample_5m', by_range('bucket', INTERVAL '7 days'));--> statement-breakpoint
SELECT create_hypertable('ext_sample_1h', by_range('bucket', INTERVAL '30 days'));--> statement-breakpoint
ALTER TABLE ext_sample SET (timescaledb.compress, timescaledb.compress_segmentby = 'mapping_id');--> statement-breakpoint
SELECT add_compression_policy('ext_sample', INTERVAL '7 days');--> statement-breakpoint
SELECT add_retention_policy('ext_sample', INTERVAL '30 days');--> statement-breakpoint
SELECT add_retention_policy('ext_sample_5m', INTERVAL '365 days');
