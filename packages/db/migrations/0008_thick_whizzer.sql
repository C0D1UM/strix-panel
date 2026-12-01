CREATE TABLE "runtime_state" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "scan" ADD COLUMN "model" text DEFAULT 'openrouter/z-ai/glm-5.3' NOT NULL;