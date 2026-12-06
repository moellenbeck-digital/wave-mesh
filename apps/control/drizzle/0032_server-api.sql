CREATE TABLE "server_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"scopes" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "server_waves" (
	"wave_id" text PRIMARY KEY NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"dns_suffix" text NOT NULL,
	"owner_email" text NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"delete_after" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "server_waves" ADD CONSTRAINT "server_waves_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "server_tokens_hash_idx" ON "server_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "server_tokens_name_idx" ON "server_tokens" USING btree ("name") WHERE "server_tokens"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "server_waves_external_id_idx" ON "server_waves" USING btree ("external_id");
