ALTER TABLE "server_tokens" ADD COLUMN "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;
