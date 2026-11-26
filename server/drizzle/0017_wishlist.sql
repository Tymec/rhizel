CREATE TABLE "wish" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"species_id" text,
	"species_text" text,
	"cultivar" text,
	"form" text NOT NULL,
	"source" text,
	"link" text,
	"from_month" date,
	"notes" text,
	"got_at" timestamp with time zone,
	"got_packet_id" uuid,
	"got_plant_id" uuid,
	"got_species_text" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wish_form_check" CHECK ("wish"."form" in ('seeds', 'plant', 'cutting')),
	CONSTRAINT "wish_name_check" CHECK ("wish"."species_id" IS NOT NULL OR "wish"."species_text" IS NOT NULL OR "wish"."cultivar" IS NOT NULL),
	CONSTRAINT "wish_species_check" CHECK ("wish"."species_id" IS NULL OR "wish"."species_text" IS NULL),
	CONSTRAINT "wish_got_link_check" CHECK ("wish"."got_packet_id" IS NULL OR "wish"."got_plant_id" IS NULL),
	CONSTRAINT "wish_got_check" CHECK ("wish"."got_at" IS NOT NULL OR ("wish"."got_packet_id" IS NULL AND "wish"."got_plant_id" IS NULL AND "wish"."got_species_text" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "wish" ADD CONSTRAINT "wish_species_id_species_id_fk" FOREIGN KEY ("species_id") REFERENCES "public"."species"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wish" ADD CONSTRAINT "wish_got_packet_id_seed_packet_id_fk" FOREIGN KEY ("got_packet_id") REFERENCES "public"."seed_packet"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wish" ADD CONSTRAINT "wish_got_plant_id_plant_id_fk" FOREIGN KEY ("got_plant_id") REFERENCES "public"."plant"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wish_got_packet_idx" ON "wish" USING btree ("got_packet_id");--> statement-breakpoint
CREATE INDEX "wish_got_plant_idx" ON "wish" USING btree ("got_plant_id");