ALTER TABLE "care_rule" DROP CONSTRAINT "care_rule_scope_type_check";--> statement-breakpoint
ALTER TABLE "equipment" DROP CONSTRAINT "equipment_kind_check";--> statement-breakpoint
ALTER TABLE "maintenance" DROP CONSTRAINT "maintenance_scope_type_check";--> statement-breakpoint
ALTER TABLE "photo" DROP CONSTRAINT "photo_owner_type_check";--> statement-breakpoint
ALTER TABLE "product_use" DROP CONSTRAINT "product_use_target_type_check";--> statement-breakpoint
ALTER TABLE "task" DROP CONSTRAINT "task_scope_type_check";--> statement-breakpoint
ALTER TABLE "area" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "location" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "plant" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "rack" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "seed_batch" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "seed_packet" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "species" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "system" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "vessel" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "area" ADD CONSTRAINT "area_aliases_cap" CHECK (cardinality("area"."aliases") <= 10);--> statement-breakpoint
ALTER TABLE "care_rule" ADD CONSTRAINT "care_rule_scope_type_check" CHECK ("care_rule"."scope_type" in ('system', 'vessel', 'plant', 'equipment'));--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_aliases_cap" CHECK (cardinality("equipment"."aliases") <= 10);--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_kind_check" CHECK ("equipment"."kind" in ('light', 'pump', 'air_pump', 'fan', 'heater', 'tool', 'other'));--> statement-breakpoint
ALTER TABLE "location" ADD CONSTRAINT "location_aliases_cap" CHECK (cardinality("location"."aliases") <= 10);--> statement-breakpoint
ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_scope_type_check" CHECK ("maintenance"."scope_type" in ('system', 'vessel', 'plant', 'equipment'));--> statement-breakpoint
ALTER TABLE "node" ADD CONSTRAINT "node_aliases_cap" CHECK (cardinality("node"."aliases") <= 10);--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_owner_type_check" CHECK ("photo"."owner_type" in ('plant', 'system', 'vessel', 'batch', 'journal', 'health_issue', 'packet', 'purchase', 'equipment'));--> statement-breakpoint
ALTER TABLE "plant" ADD CONSTRAINT "plant_aliases_cap" CHECK (cardinality("plant"."aliases") <= 10);--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_aliases_cap" CHECK (cardinality("product"."aliases") <= 10);--> statement-breakpoint
ALTER TABLE "product_use" ADD CONSTRAINT "product_use_target_type_check" CHECK ("product_use"."target_type" in ('system', 'vessel', 'plant', 'batch', 'equipment'));--> statement-breakpoint
ALTER TABLE "rack" ADD CONSTRAINT "rack_aliases_cap" CHECK (cardinality("rack"."aliases") <= 10);--> statement-breakpoint
ALTER TABLE "seed_batch" ADD CONSTRAINT "seed_batch_aliases_cap" CHECK (cardinality("seed_batch"."aliases") <= 10);--> statement-breakpoint
ALTER TABLE "seed_packet" ADD CONSTRAINT "seed_packet_aliases_cap" CHECK (cardinality("seed_packet"."aliases") <= 10);--> statement-breakpoint
ALTER TABLE "species" ADD CONSTRAINT "species_aliases_cap" CHECK (cardinality("species"."aliases") <= 10);--> statement-breakpoint
ALTER TABLE "system" ADD CONSTRAINT "system_aliases_cap" CHECK (cardinality("system"."aliases") <= 10);--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_scope_type_check" CHECK ("task"."scope_type" in ('system', 'vessel', 'plant', 'equipment'));--> statement-breakpoint
ALTER TABLE "vessel" ADD CONSTRAINT "vessel_aliases_cap" CHECK (cardinality("vessel"."aliases") <= 10);