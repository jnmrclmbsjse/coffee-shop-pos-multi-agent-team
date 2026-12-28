-- Remembers which save each client-generated request ID belongs to, for saves
-- whose record can be merged, edited or deleted afterwards.
CREATE TABLE "client_requests" (
    "id" UUID NOT NULL,
    "operation" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "record_id" UUID NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_requests_pkey" PRIMARY KEY ("id")
);
