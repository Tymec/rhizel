ALTER TABLE "photo" ADD COLUMN "moved_from" text;--> statement-breakpoint
CREATE INDEX "photo_taken_idx" ON "photo" USING btree ("taken_at","id");