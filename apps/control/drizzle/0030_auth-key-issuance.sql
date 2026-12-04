ALTER TABLE "wave_auth_keys" ADD COLUMN "hostname" text;--> statement-breakpoint
ALTER TABLE "wave_auth_keys" ADD COLUMN "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "wave_auth_keys" ADD COLUMN "issued_by" text;
