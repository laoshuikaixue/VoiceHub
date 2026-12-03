CREATE TABLE "StorageCleanupJob" (
	"id" uuid PRIMARY KEY NOT NULL,
	"fileId" uuid,
	"targetHash" text NOT NULL,
	"objectKey" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"availableAt" timestamp NOT NULL,
	"leaseToken" uuid,
	"leaseUntil" timestamp,
	"lastError" text,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "storage_cleanup_status_check" CHECK ("StorageCleanupJob"."status" IN ('pending', 'running', 'done', 'held')),
	CONSTRAINT "storage_cleanup_kind_check" CHECK ("StorageCleanupJob"."kind" IN ('temporary', 'candidate', 'final')),
	CONSTRAINT "storage_cleanup_attempt_check" CHECK ("StorageCleanupJob"."attempts" >= 0),
	CONSTRAINT "storage_cleanup_lease_check" CHECK (("StorageCleanupJob"."status" = 'running') = ("StorageCleanupJob"."leaseToken" IS NOT NULL AND "StorageCleanupJob"."leaseUntil" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "StorageFileReference" (
	"id" uuid PRIMARY KEY NOT NULL,
	"fileId" uuid NOT NULL,
	"songId" integer NOT NULL,
	"exclusive" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "StorageFile" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ownerId" integer,
	"purpose" text NOT NULL,
	"targetHash" text NOT NULL,
	"temporaryKey" text,
	"objectKey" text,
	"fileName" text NOT NULL,
	"extension" text NOT NULL,
	"contentType" text NOT NULL,
	"expectedSize" bigint NOT NULL,
	"size" bigint,
	"etag" text,
	"status" text DEFAULT 'uploading' NOT NULL,
	"legacy" boolean DEFAULT false NOT NULL,
	"uploadExpiresAt" timestamp NOT NULL,
	"expiresAt" timestamp NOT NULL,
	"verifyToken" uuid,
	"verifyUntil" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "storage_file_status_check" CHECK ("StorageFile"."status" IN ('uploading', 'verifying', 'ready', 'delete-pending', 'deleting', 'deleted', 'retained')),
	CONSTRAINT "storage_file_size_check" CHECK ("StorageFile"."expectedSize" >= 0 AND ("StorageFile"."size" IS NULL OR "StorageFile"."size" >= 0)),
	CONSTRAINT "storage_file_ready_check" CHECK ("StorageFile"."status" <> 'ready' OR "StorageFile"."objectKey" IS NOT NULL),
	CONSTRAINT "storage_file_verify_check" CHECK (("StorageFile"."status" = 'verifying') = ("StorageFile"."verifyToken" IS NOT NULL AND "StorageFile"."verifyUntil" IS NOT NULL))
);
--> statement-breakpoint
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
ALTER TABLE "SystemSettings" ADD COLUMN "songStorageSignedContentType" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "StorageCleanupJob" ADD CONSTRAINT "StorageCleanupJob_fileId_StorageFile_id_fk" FOREIGN KEY ("fileId") REFERENCES "public"."StorageFile"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StorageFileReference" ADD CONSTRAINT "StorageFileReference_fileId_StorageFile_id_fk" FOREIGN KEY ("fileId") REFERENCES "public"."StorageFile"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StorageFileReference" ADD CONSTRAINT "StorageFileReference_songId_Song_id_fk" FOREIGN KEY ("songId") REFERENCES "public"."Song"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "StorageFile" ADD CONSTRAINT "StorageFile_ownerId_User_id_fk" FOREIGN KEY ("ownerId") REFERENCES "public"."User"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "storage_cleanup_object_unique" ON "StorageCleanupJob" USING btree ("targetHash","objectKey");--> statement-breakpoint
CREATE INDEX "storage_cleanup_due_idx" ON "StorageCleanupJob" USING btree ("status","availableAt");--> statement-breakpoint
CREATE UNIQUE INDEX "storage_reference_song_unique" ON "StorageFileReference" USING btree ("songId");--> statement-breakpoint
CREATE UNIQUE INDEX "storage_reference_exclusive_unique" ON "StorageFileReference" USING btree ("fileId") WHERE "StorageFileReference"."exclusive" = true;--> statement-breakpoint
CREATE INDEX "storage_reference_file_idx" ON "StorageFileReference" USING btree ("fileId");--> statement-breakpoint
CREATE UNIQUE INDEX "storage_file_object_unique" ON "StorageFile" USING btree ("targetHash","objectKey");--> statement-breakpoint
CREATE UNIQUE INDEX "storage_file_temporary_unique" ON "StorageFile" USING btree ("targetHash","temporaryKey");--> statement-breakpoint
CREATE INDEX "storage_file_expiry_idx" ON "StorageFile" USING btree ("status","expiresAt");--> statement-breakpoint
CREATE INDEX "storage_file_owner_idx" ON "StorageFile" USING btree ("ownerId","status");