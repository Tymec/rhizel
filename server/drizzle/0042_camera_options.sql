CREATE TABLE "camera_still_leftover" (
	"file" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE "camera" ADD COLUMN "show_every_s" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "camera" ADD COLUMN "save_pictures" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "camera" ADD COLUMN "timelapse_every_min" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "camera" ADD COLUMN "keep_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "camera" ADD COLUMN "then_daily" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "camera" ADD COLUMN "in_backups" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "camera" ADD COLUMN "timelapse_link" text;--> statement-breakpoint
ALTER TABLE "camera" ADD CONSTRAINT "camera_show_every_check" CHECK ("camera"."show_every_s" between 2 and 3600);--> statement-breakpoint
ALTER TABLE "camera" ADD CONSTRAINT "camera_timelapse_every_check" CHECK ("camera"."timelapse_every_min" between 10 and 1440);--> statement-breakpoint
ALTER TABLE "camera" ADD CONSTRAINT "camera_keep_days_check" CHECK ("camera"."keep_days" between 1 and 3650);--> statement-breakpoint
-- Cameras already here could save pictures and had their timelapse in backups: both stay so. New ones start with both off.
UPDATE "camera" SET "save_pictures" = true, "in_backups" = true;
