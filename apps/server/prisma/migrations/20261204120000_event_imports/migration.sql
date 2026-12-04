-- D283: events JaxSide lists from public information (source credit) and the import review list.
ALTER TABLE "Event" ADD COLUMN "sourceName" VARCHAR(100),
                    ADD COLUMN "sourceUrl" VARCHAR(500),
                    ADD COLUMN "importKey" VARCHAR(64);
CREATE UNIQUE INDEX "Event_importKey_key" ON "Event"("importKey");

CREATE TYPE "EventImportStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "EventImport" (
    "id" UUID NOT NULL,
    "batch" VARCHAR(100) NOT NULL,
    "status" "EventImportStatus" NOT NULL DEFAULT 'PENDING',
    "data" JSONB NOT NULL,
    "problems" JSONB NOT NULL DEFAULT '[]',
    "importKey" VARCHAR(64) NOT NULL,
    "similarToId" UUID,
    "eventId" UUID,
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventImport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EventImport_importKey_key" ON "EventImport"("importKey");
CREATE INDEX "EventImport_status_batch_idx" ON "EventImport"("status", "batch");
ALTER TABLE "EventImport" ADD CONSTRAINT "EventImport_eventId_fkey"
  FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;
