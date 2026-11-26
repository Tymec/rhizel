CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category" text NOT NULL,
	"note" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"fixed_note" text,
	"fixed_at" timestamp with time zone,
	"image" text,
	"thumb" text,
	"width" integer,
	"height" integer,
	"context" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_category_check" CHECK ("feedback"."category" in ('broken', 'looks', 'awkward')),
	CONSTRAINT "feedback_status_check" CHECK ("feedback"."status" in ('open', 'fixed'))
);
--> statement-breakpoint
CREATE INDEX "feedback_status_idx" ON "feedback" USING btree ("status","created_at");