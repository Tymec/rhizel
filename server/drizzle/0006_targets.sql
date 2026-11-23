CREATE TABLE "notify_target" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"topics" jsonb DEFAULT '["*"]'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"ok_at" timestamp with time zone,
	"error" text,
	"error_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "push_device" ADD COLUMN "topics" jsonb DEFAULT '["*"]'::jsonb NOT NULL;--> statement-breakpoint
-- Gotify / Discord / healthchecks settings from before Apprise (never deployed).
DELETE FROM "setting" WHERE "key" IN ('channel.gotify', 'channel.discord', 'channel.healthchecks');
