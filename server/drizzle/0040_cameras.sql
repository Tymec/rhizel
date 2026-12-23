CREATE TABLE "camera" (
	"equipment_id" uuid PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"login_kind" text NOT NULL,
	"username" text,
	"secret" text,
	"refused_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "camera_login_kind_check" CHECK ("camera"."login_kind" in ('none', 'password', 'token')),
	CONSTRAINT "camera_login_check" CHECK ("camera"."login_kind" = 'password' or "camera"."username" is null),
	CONSTRAINT "camera_secret_check" CHECK ("camera"."login_kind" <> 'none' or "camera"."secret" is null)
);
--> statement-breakpoint
ALTER TABLE "equipment" DROP CONSTRAINT "equipment_kind_check";--> statement-breakpoint
ALTER TABLE "camera" ADD CONSTRAINT "camera_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_kind_check" CHECK ("equipment"."kind" in ('light', 'pump', 'air_pump', 'fan', 'heater', 'camera', 'tool', 'other'));