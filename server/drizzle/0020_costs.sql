CREATE TABLE "energy_price" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"from_on" date NOT NULL,
	"per_kwh" numeric(12, 4) NOT NULL,
	CONSTRAINT "energy_price_from_on_unique" UNIQUE("from_on"),
	CONSTRAINT "energy_price_per_kwh_check" CHECK ("energy_price"."per_kwh" > 0)
);
--> statement-breakpoint
CREATE TABLE "equipment_period" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"active" boolean NOT NULL,
	"power" text NOT NULL,
	"watts" real,
	"hours_per_day" real,
	"serves" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_price" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"species_id" text NOT NULL,
	"from_on" date NOT NULL,
	"per_kg" numeric(12, 4),
	"per_piece" numeric(12, 4),
	CONSTRAINT "market_price_one_check" CHECK ("market_price"."per_kg" is not null or "market_price"."per_piece" is not null)
);
--> statement-breakpoint
CREATE TABLE "purchase" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bought_on" date NOT NULL,
	"shop" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"what" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"link_type" text,
	"link_id" uuid,
	"split_mode" text,
	CONSTRAINT "purchase_line_amount_check" CHECK ("purchase_line"."amount_minor" >= 0),
	CONSTRAINT "purchase_line_quantity_check" CHECK ("purchase_line"."quantity" >= 1),
	CONSTRAINT "purchase_line_link_type_check" CHECK ("purchase_line"."link_type" is null or "purchase_line"."link_type" in ('packet', 'product', 'equipment', 'plant')),
	CONSTRAINT "purchase_line_split_mode_check" CHECK ("purchase_line"."split_mode" is null or "purchase_line"."split_mode" in ('even', 'percent', 'amount', 'ratio')),
	CONSTRAINT "purchase_line_link_pair_check" CHECK (("purchase_line"."link_type" is null) = ("purchase_line"."link_id" is null)),
	CONSTRAINT "purchase_line_link_split_check" CHECK (not ("purchase_line"."link_type" is not null and "purchase_line"."split_mode" is not null))
);
--> statement-breakpoint
CREATE TABLE "purchase_share" (
	"line_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"typed" numeric(14, 4),
	"share_minor" bigint NOT NULL,
	CONSTRAINT "purchase_share_line_id_target_type_target_id_pk" PRIMARY KEY("line_id","target_type","target_id"),
	CONSTRAINT "purchase_share_target_type_check" CHECK ("purchase_share"."target_type" in ('plant', 'system', 'vessel', 'room', 'batch'))
);
--> statement-breakpoint
ALTER TABLE "photo" DROP CONSTRAINT "photo_owner_type_check";--> statement-breakpoint
ALTER TABLE "harvest" ADD COLUMN "value_minor" bigint;--> statement-breakpoint
ALTER TABLE "product_container" ADD COLUMN "purchase_line_id" uuid;--> statement-breakpoint
ALTER TABLE "seed_batch" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "equipment_period" ADD CONSTRAINT "equipment_period_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_price" ADD CONSTRAINT "market_price_species_id_species_id_fk" FOREIGN KEY ("species_id") REFERENCES "public"."species"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_line" ADD CONSTRAINT "purchase_line_purchase_id_purchase_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchase"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_share" ADD CONSTRAINT "purchase_share_line_id_purchase_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."purchase_line"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "equipment_period_equipment_idx" ON "equipment_period" USING btree ("equipment_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "market_price_species_from_unique" ON "market_price" USING btree ("species_id","from_on");--> statement-breakpoint
CREATE INDEX "purchase_bought_on_idx" ON "purchase" USING btree ("bought_on");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_line_link_unique" ON "purchase_line" USING btree ("link_type","link_id") WHERE link_type in ('packet','equipment','plant');--> statement-breakpoint
CREATE INDEX "purchase_line_link_idx" ON "purchase_line" USING btree ("link_type","link_id");--> statement-breakpoint
CREATE INDEX "purchase_line_purchase_idx" ON "purchase_line" USING btree ("purchase_id","position");--> statement-breakpoint
CREATE INDEX "purchase_share_target_idx" ON "purchase_share" USING btree ("target_type","target_id");--> statement-breakpoint
ALTER TABLE "product_container" ADD CONSTRAINT "product_container_purchase_line_id_purchase_line_id_fk" FOREIGN KEY ("purchase_line_id") REFERENCES "public"."purchase_line"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_container_purchase_line_idx" ON "product_container" USING btree ("purchase_line_id");--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_owner_type_check" CHECK ("photo"."owner_type" in ('plant', 'system', 'vessel', 'batch', 'journal', 'health_issue', 'packet', 'purchase'));--> statement-breakpoint
INSERT INTO "equipment_period" ("equipment_id", "starts_at", "active", "power", "watts", "hours_per_day", "serves")
SELECT e."id", e."created_at", true, e."power", e."watts", e."hours_per_day",
  coalesce((SELECT jsonb_agg(jsonb_build_object('type', s."target_type", 'id', s."target_id") ORDER BY s."target_type", s."target_id")
    FROM "equipment_serves" s WHERE s."equipment_id" = e."id"), '[]'::jsonb)
FROM "equipment" e;--> statement-breakpoint
INSERT INTO "equipment_period" ("equipment_id", "starts_at", "active", "power", "watts", "hours_per_day", "serves")
SELECT p."equipment_id", e."retired_at", false, p."power", p."watts", p."hours_per_day", p."serves"
FROM "equipment" e JOIN "equipment_period" p ON p."equipment_id" = e."id"
WHERE e."retired_at" IS NOT NULL;
