ALTER TABLE "journal_entry" ALTER COLUMN "plant_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD COLUMN "batch_id" uuid;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_batch_id_seed_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."seed_batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_entry_batch_idx" ON "journal_entry" USING btree ("batch_id","time");--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_owner_check" CHECK (num_nonnulls("journal_entry"."plant_id", "journal_entry"."batch_id") = 1);