ALTER TABLE "Song" ADD COLUMN "storageKey" text;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageEnabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageProvider" text DEFAULT 'custom-s3' NOT NULL;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageAccessMode" text DEFAULT 'public' NOT NULL;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageAccountId" text;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageEndpoint" text;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageRegion" text;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageBucket" text;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageAccessKey" text;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageSecretKey" text;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStoragePublicBaseUrl" text;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStoragePathPrefix" text DEFAULT 'songs' NOT NULL;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageMaxFileSizeMb" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageAllowedExtensions" text DEFAULT 'mp3,m4a,flac,wav,ogg,aac' NOT NULL;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStoragePresignPutExpiresSeconds" integer DEFAULT 900 NOT NULL;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageSignedUrlTtlSeconds" integer DEFAULT 43200 NOT NULL;--> statement-breakpoint
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageSignedContentType" boolean DEFAULT true NOT NULL;