CREATE TABLE "guide" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by_type" text NOT NULL,
	"changed_by_label" text NOT NULL,
	CONSTRAINT "guide_target_type_check" CHECK ("guide"."target_type" in ('plant', 'species', 'location', 'area', 'system', 'vessel', 'equipment', 'node'))
);
--> statement-breakpoint
ALTER TABLE "photo" DROP CONSTRAINT "photo_owner_type_check";--> statement-breakpoint
CREATE INDEX "guide_target_idx" ON "guide" USING btree ("target_type","target_id");--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_owner_type_check" CHECK ("photo"."owner_type" in ('plant', 'system', 'vessel', 'batch', 'journal', 'health_issue', 'packet', 'purchase', 'equipment', 'node', 'product', 'guide'));