CREATE TABLE "wave_service_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"wave_id" text NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"scopes" jsonb NOT NULL,
	"created_by_user_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "wave_service_tokens" ADD CONSTRAINT "wave_service_tokens_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wave_service_tokens" ADD CONSTRAINT "wave_service_tokens_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wave_service_tokens_hash_idx" ON "wave_service_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "wave_service_tokens_wave_idx" ON "wave_service_tokens" USING btree ("wave_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wave_service_tokens_name_idx" ON "wave_service_tokens" USING btree ("wave_id","name") WHERE "wave_service_tokens"."revoked_at" is null;
