ALTER TABLE "RequestTime" ADD COLUMN "priority" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "RequestTime" ADD COLUMN "acceptMode" text DEFAULT 'ANY' NOT NULL;