ALTER TABLE "wave_services" ADD COLUMN "source" text DEFAULT 'connector' NOT NULL;
--> statement-breakpoint
ALTER TABLE "wave_services" ADD CONSTRAINT "wave_services_source_check" CHECK ("source" IN ('connector', 'local'));
