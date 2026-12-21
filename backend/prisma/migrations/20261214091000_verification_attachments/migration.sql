CREATE TABLE "verification_attachments" (
    "id" UUID NOT NULL,
    "verification_request_id" UUID NOT NULL,
    "document_type" "VerificationDocumentType" NOT NULL,
    "document_url" VARCHAR(500) NOT NULL,
    "document_original_name" VARCHAR(255) NOT NULL,
    "document_mime_type" VARCHAR(120) NOT NULL,
    "document_size_bytes" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    CONSTRAINT "verification_attachments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "verification_attachments_verification_request_id_fkey" FOREIGN KEY ("verification_request_id") REFERENCES "verification_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "verification_attachments_verification_request_id_position_key" ON "verification_attachments"("verification_request_id", "position");
