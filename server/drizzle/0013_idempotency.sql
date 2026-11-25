CREATE TABLE "idempotency_key" (
	"key" uuid PRIMARY KEY NOT NULL,
	"route" text NOT NULL,
	"status" integer NOT NULL,
	"body" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
