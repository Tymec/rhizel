CREATE TABLE "node_template" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"icon" text NOT NULL,
	"pot_type" text NOT NULL,
	"ports" jsonb NOT NULL,
	"trigger" jsonb NOT NULL,
	"button" text NOT NULL,
	"report_s" integer NOT NULL,
	"light" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "node_template_name_check" CHECK (char_length("node_template"."name") between 1 and 40),
	CONSTRAINT "node_template_pot_type_check" CHECK ("node_template"."pot_type" in ('soil_pot', 'hydroculture', 'kratky', 'water_culture')),
	CONSTRAINT "node_template_button_check" CHECK ("node_template"."button" in ('watered', 'fed', 'misted', 'checked', 'nothing')),
	CONSTRAINT "node_template_report_s_check" CHECK ("node_template"."report_s" >= 60 and "node_template"."report_s" <= 86400)
);
--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "template_key" text;--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "template_id" uuid;--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "pot_ports" jsonb;--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "pot_trigger" jsonb;--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "pot_button" text;--> statement-breakpoint
ALTER TABLE "node" ADD COLUMN "last_attention" text;--> statement-breakpoint
ALTER TABLE "plant" ADD COLUMN "dry_suggest_after" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "node_template_name_uq" ON "node_template" USING btree (lower("name"));--> statement-breakpoint
ALTER TABLE "node" ADD CONSTRAINT "node_template_id_node_template_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."node_template"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
DELETE FROM "node_event" a USING "node_event" b WHERE a."type" = 'button_press' AND b."type" = 'button_press' AND a."node_id" = b."node_id" AND a."time" = b."time" AND a.ctid > b.ctid;--> statement-breakpoint
CREATE UNIQUE INDEX "node_event_button_press_uq" ON "node_event" USING btree ("node_id","time") WHERE "node_event"."type" = 'button_press';--> statement-breakpoint
ALTER TABLE "node" ADD CONSTRAINT "node_template_one_check" CHECK ("node"."template_key" is null or "node"."template_id" is null);--> statement-breakpoint
ALTER TABLE "node" ADD CONSTRAINT "node_template_key_check" CHECK ("node"."template_key" is null or "node"."template_key" in ('soil_pot', 'hydroculture', 'kratky', 'water_culture'));--> statement-breakpoint
ALTER TABLE "node" ADD CONSTRAINT "node_pot_button_check" CHECK ("node"."pot_button" is null or "node"."pot_button" in ('watered', 'fed', 'misted', 'checked', 'nothing'));--> statement-breakpoint
UPDATE "node" n SET
  "pot_trigger" = '{"mode":"off"}'::jsonb,
  "report_s" = LEAST(GREATEST(COALESCE(
    (SELECT (c."desired"->'intervals'->>'report_s')::numeric FROM "node_config" c
      WHERE c."node_id" = n."id" AND jsonb_typeof(c."desired"->'intervals'->'report_s') = 'number'),
    n."report_s",
    10800), 60), 86400)::int
WHERE n."role" = 'pot' AND n."power" = 'battery' AND n."removed_at" IS NULL;
