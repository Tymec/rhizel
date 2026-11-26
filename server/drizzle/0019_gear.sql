CREATE TABLE "equipment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"location_id" uuid NOT NULL,
	"rack_id" uuid,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"power" text DEFAULT 'fixed' NOT NULL,
	"watts" real,
	"hours_per_day" real,
	"in_use_since" date DEFAULT current_date NOT NULL,
	"notes" text,
	"status" text DEFAULT 'active' NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "equipment_kind_check" CHECK ("equipment"."kind" in ('light', 'pump', 'air_pump', 'fan', 'heater', 'other')),
	CONSTRAINT "equipment_power_check" CHECK ("equipment"."power" in ('fixed', 'none', 'metered')),
	CONSTRAINT "equipment_status_check" CHECK ("equipment"."status" in ('active', 'retired')),
	CONSTRAINT "equipment_watts_check" CHECK ("equipment"."watts" is null or "equipment"."watts" > 0),
	CONSTRAINT "equipment_hours_check" CHECK ("equipment"."hours_per_day" is null or ("equipment"."hours_per_day" > 0 and "equipment"."hours_per_day" <= 24))
);
--> statement-breakpoint
CREATE TABLE "equipment_serves" (
	"equipment_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	CONSTRAINT "equipment_serves_equipment_id_target_type_target_id_pk" PRIMARY KEY("equipment_id","target_type","target_id"),
	CONSTRAINT "equipment_serves_target_type_check" CHECK ("equipment_serves"."target_type" in ('system', 'vessel', 'plant'))
);
--> statement-breakpoint
CREATE TABLE "product" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"product_role" text NOT NULL,
	"unit" text NOT NULL,
	"dose_per_l" real,
	"dose_by_stage" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_role_check" CHECK ("product"."product_role" in ('nutrient', 'supplement', 'ph_down', 'ph_up', 'sanitiser', 'pest', 'medium', 'other')),
	CONSTRAINT "product_unit_check" CHECK ("product"."unit" in ('ml', 'l', 'g', 'kg', 'pcs')),
	CONSTRAINT "product_dose_check" CHECK ("product"."dose_per_l" is null or "product"."dose_per_l" >= 0)
);
--> statement-breakpoint
CREATE TABLE "product_container" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"size" real NOT NULL,
	"opened_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_container_size_check" CHECK ("product_container"."size" > 0)
);
--> statement-breakpoint
CREATE TABLE "product_use" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"container_id" uuid NOT NULL,
	"amount" real NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"maintenance_id" uuid,
	"treatment_id" uuid,
	"context" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_use_target_type_check" CHECK ("product_use"."target_type" in ('system', 'vessel', 'plant', 'batch')),
	CONSTRAINT "product_use_context_check" CHECK ("product_use"."context" in ('care', 'treatment', 'setup', 'sowing', 'other')),
	CONSTRAINT "product_use_amount_check" CHECK ("product_use"."amount" > 0),
	CONSTRAINT "product_use_one_log_check" CHECK (not ("product_use"."maintenance_id" is not null and "product_use"."treatment_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_rack_id_rack_id_fk" FOREIGN KEY ("rack_id") REFERENCES "public"."rack"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment_serves" ADD CONSTRAINT "equipment_serves_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_container" ADD CONSTRAINT "product_container_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_use" ADD CONSTRAINT "product_use_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_use" ADD CONSTRAINT "product_use_container_id_product_container_id_fk" FOREIGN KEY ("container_id") REFERENCES "public"."product_container"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_use" ADD CONSTRAINT "product_use_maintenance_id_maintenance_id_fk" FOREIGN KEY ("maintenance_id") REFERENCES "public"."maintenance"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_use" ADD CONSTRAINT "product_use_treatment_id_treatment_id_fk" FOREIGN KEY ("treatment_id") REFERENCES "public"."treatment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "equipment_location_idx" ON "equipment" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "equipment_rack_idx" ON "equipment" USING btree ("rack_id");--> statement-breakpoint
CREATE INDEX "equipment_serves_target_idx" ON "equipment_serves" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "product_container_product_idx" ON "product_container" USING btree ("product_id","opened_on");--> statement-breakpoint
CREATE INDEX "product_use_product_idx" ON "product_use" USING btree ("product_id","time");--> statement-breakpoint
CREATE INDEX "product_use_target_idx" ON "product_use" USING btree ("target_type","target_id","time");--> statement-breakpoint
CREATE INDEX "product_use_container_idx" ON "product_use" USING btree ("container_id");--> statement-breakpoint
CREATE INDEX "product_use_maintenance_idx" ON "product_use" USING btree ("maintenance_id");--> statement-breakpoint
CREATE INDEX "product_use_treatment_idx" ON "product_use" USING btree ("treatment_id");