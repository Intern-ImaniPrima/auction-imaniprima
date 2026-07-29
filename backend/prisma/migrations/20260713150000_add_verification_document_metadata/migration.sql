ALTER TABLE "verification_requests"
ADD COLUMN "document_original_name" VARCHAR(255),
ADD COLUMN "document_mime_type" VARCHAR(120),
ADD COLUMN "document_size_bytes" INTEGER;
