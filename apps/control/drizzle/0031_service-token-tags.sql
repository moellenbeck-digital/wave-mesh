ALTER TABLE "wave_service_tokens" ADD COLUMN "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;
