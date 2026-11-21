CREATE TABLE "batch_count" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"sprouted" integer NOT NULL,
	"alive" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "harvest" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plant_id" uuid NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"count" integer,
	"weight_g" real,
	"quality" integer,
	"note" text,
	CONSTRAINT "harvest_amount_check" CHECK ("harvest"."count" is not null or "harvest"."weight_g" is not null),
	CONSTRAINT "harvest_quality_check" CHECK ("harvest"."quality" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "health_issue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"severity" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"note" text,
	CONSTRAINT "health_issue_kind_check" CHECK ("health_issue"."kind" in ('pest', 'disease', 'deficiency', 'damage', 'other')),
	CONSTRAINT "health_issue_severity_check" CHECK ("health_issue"."severity" in ('low', 'medium', 'high'))
);
--> statement-breakpoint
CREATE TABLE "health_score" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plant_id" uuid NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"score" integer NOT NULL,
	CONSTRAINT "health_score_score_check" CHECK ("health_score"."score" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "journal_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plant_id" uuid NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"text" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "photo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_type" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"taken_at" timestamp with time zone NOT NULL,
	"file" text NOT NULL,
	"thumb" text NOT NULL,
	"width" integer,
	"height" integer,
	"caption" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "photo_owner_type_check" CHECK ("photo"."owner_type" in ('plant', 'system', 'vessel', 'batch', 'journal', 'health_issue'))
);
--> statement-breakpoint
CREATE TABLE "placement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plant_id" uuid NOT NULL,
	"site_id" uuid,
	"vessel_id" uuid,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_to" timestamp with time zone,
	CONSTRAINT "placement_one_target_check" CHECK (("placement"."site_id" is null) <> ("placement"."vessel_id" is null))
);
--> statement-breakpoint
CREATE TABLE "plant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"species_id" text NOT NULL,
	"cultivar" text,
	"origin" text NOT NULL,
	"origin_batch_id" uuid,
	"parent_plant_id" uuid,
	"acquired_at" date NOT NULL,
	"status" text DEFAULT 'alive' NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	"care_overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plant_origin_check" CHECK ("plant"."origin" in ('seed', 'cutting', 'division', 'bought')),
	CONSTRAINT "plant_status_check" CHECK ("plant"."status" in ('alive', 'dead', 'given_away', 'composted', 'lost'))
);
--> statement-breakpoint
CREATE TABLE "plant_stage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plant_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"time" timestamp with time zone NOT NULL,
	CONSTRAINT "plant_stage_stage_check" CHECK ("plant_stage"."stage" in ('germinating', 'rooting', 'seedling', 'vegetative', 'flowering', 'fruiting', 'growing', 'dormant'))
);
--> statement-breakpoint
CREATE TABLE "seed_batch" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vessel_id" uuid NOT NULL,
	"species_id" text NOT NULL,
	"cultivar" text,
	"seed_source" text,
	"sown_at" date NOT NULL,
	"sown_count" integer NOT NULL,
	"pretreatment" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"given_away" integer DEFAULT 0 NOT NULL,
	"composted" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seed_batch_sown_count_check" CHECK ("seed_batch"."sown_count" > 0),
	CONSTRAINT "seed_batch_status_check" CHECK ("seed_batch"."status" in ('active', 'done'))
);
--> statement-breakpoint
CREATE TABLE "treatment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"health_issue_id" uuid NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"what" text NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "vessel" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"location_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"medium" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vessel_kind_check" CHECK ("vessel"."kind" in ('cube_tray', 'jar', 'glass', 'pot', 'other')),
	CONSTRAINT "vessel_medium_check" CHECK ("vessel"."medium" in ('rockwool', 'leca', 'perlite', 'water', 'soil', 'other')),
	CONSTRAINT "vessel_status_check" CHECK ("vessel"."status" in ('active', 'archived'))
);
--> statement-breakpoint
ALTER TABLE "batch_count" ADD CONSTRAINT "batch_count_batch_id_seed_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."seed_batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "harvest" ADD CONSTRAINT "harvest_plant_id_plant_id_fk" FOREIGN KEY ("plant_id") REFERENCES "public"."plant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "health_issue" ADD CONSTRAINT "health_issue_plant_id_plant_id_fk" FOREIGN KEY ("plant_id") REFERENCES "public"."plant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "health_score" ADD CONSTRAINT "health_score_plant_id_plant_id_fk" FOREIGN KEY ("plant_id") REFERENCES "public"."plant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_plant_id_plant_id_fk" FOREIGN KEY ("plant_id") REFERENCES "public"."plant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placement" ADD CONSTRAINT "placement_plant_id_plant_id_fk" FOREIGN KEY ("plant_id") REFERENCES "public"."plant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placement" ADD CONSTRAINT "placement_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placement" ADD CONSTRAINT "placement_vessel_id_vessel_id_fk" FOREIGN KEY ("vessel_id") REFERENCES "public"."vessel"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant" ADD CONSTRAINT "plant_species_id_species_id_fk" FOREIGN KEY ("species_id") REFERENCES "public"."species"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant" ADD CONSTRAINT "plant_origin_batch_id_seed_batch_id_fk" FOREIGN KEY ("origin_batch_id") REFERENCES "public"."seed_batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant" ADD CONSTRAINT "plant_parent_plant_id_plant_id_fk" FOREIGN KEY ("parent_plant_id") REFERENCES "public"."plant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_stage" ADD CONSTRAINT "plant_stage_plant_id_plant_id_fk" FOREIGN KEY ("plant_id") REFERENCES "public"."plant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_batch" ADD CONSTRAINT "seed_batch_vessel_id_vessel_id_fk" FOREIGN KEY ("vessel_id") REFERENCES "public"."vessel"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_batch" ADD CONSTRAINT "seed_batch_species_id_species_id_fk" FOREIGN KEY ("species_id") REFERENCES "public"."species"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment" ADD CONSTRAINT "treatment_health_issue_id_health_issue_id_fk" FOREIGN KEY ("health_issue_id") REFERENCES "public"."health_issue"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vessel" ADD CONSTRAINT "vessel_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "batch_count_batch_idx" ON "batch_count" USING btree ("batch_id","time");--> statement-breakpoint
CREATE INDEX "harvest_plant_idx" ON "harvest" USING btree ("plant_id","time");--> statement-breakpoint
CREATE INDEX "health_issue_plant_idx" ON "health_issue" USING btree ("plant_id");--> statement-breakpoint
CREATE INDEX "health_score_plant_idx" ON "health_score" USING btree ("plant_id","time");--> statement-breakpoint
CREATE INDEX "journal_entry_plant_idx" ON "journal_entry" USING btree ("plant_id","time");--> statement-breakpoint
CREATE INDEX "photo_owner_idx" ON "photo" USING btree ("owner_type","owner_id","taken_at");--> statement-breakpoint
CREATE UNIQUE INDEX "placement_open_unique" ON "placement" USING btree ("plant_id") WHERE "placement"."valid_to" is null;--> statement-breakpoint
CREATE INDEX "placement_site_idx" ON "placement" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "placement_vessel_idx" ON "placement" USING btree ("vessel_id");--> statement-breakpoint
CREATE INDEX "plant_origin_batch_idx" ON "plant" USING btree ("origin_batch_id");--> statement-breakpoint
CREATE INDEX "plant_stage_plant_idx" ON "plant_stage" USING btree ("plant_id","time");--> statement-breakpoint
CREATE INDEX "treatment_issue_idx" ON "treatment" USING btree ("health_issue_id");--> statement-breakpoint
CREATE INDEX "system_log_system_idx" ON "system_log" USING btree ("system_id","time");