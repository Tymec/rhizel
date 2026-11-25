CREATE TABLE "seed_packet" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"species_id" text NOT NULL,
	"cultivar" text,
	"source" text,
	"notes" text,
	"packed_on" date,
	"bought_on" date,
	"count_kind" text NOT NULL,
	"count" integer,
	"used_up_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seed_packet_count_kind_check" CHECK ("seed_packet"."count_kind" in ('exact', 'approx', 'unknown')),
	CONSTRAINT "seed_packet_count_check" CHECK ("seed_packet"."count" IS NULL OR "seed_packet"."count" >= 0),
	CONSTRAINT "seed_packet_count_fits_check" CHECK (("seed_packet"."count_kind" = 'unknown') = ("seed_packet"."count" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "photo" DROP CONSTRAINT "photo_owner_type_check";--> statement-breakpoint
ALTER TABLE "seed_batch" ADD COLUMN "packet_id" uuid;--> statement-breakpoint
ALTER TABLE "seed_batch" ADD COLUMN "packet_taken" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "seed_packet" ADD CONSTRAINT "seed_packet_species_id_species_id_fk" FOREIGN KEY ("species_id") REFERENCES "public"."species"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_batch" ADD CONSTRAINT "seed_batch_packet_id_seed_packet_id_fk" FOREIGN KEY ("packet_id") REFERENCES "public"."seed_packet"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seed_batch_packet_idx" ON "seed_batch" USING btree ("packet_id");--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_owner_type_check" CHECK ("photo"."owner_type" in ('plant', 'system', 'vessel', 'batch', 'journal', 'health_issue', 'packet'));--> statement-breakpoint
ALTER TABLE "seed_batch" ADD CONSTRAINT "seed_batch_packet_taken_check" CHECK ("seed_batch"."packet_taken" >= 0);