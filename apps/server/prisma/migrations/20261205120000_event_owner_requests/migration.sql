-- D291: requests to remove or take over an event JaxSide listed itself.
CREATE TYPE "EventRequestKind" AS ENUM ('REMOVE', 'CLAIM');
CREATE TYPE "EventRequestStatus" AS ENUM ('OPEN', 'DONE', 'DENIED');

CREATE TABLE "EventOwnerRequest" (
    "id" UUID NOT NULL,
    "eventId" UUID,
    "eventTitle" VARCHAR(100) NOT NULL,
    "userId" UUID,
    "kind" "EventRequestKind" NOT NULL,
    "name" VARCHAR(80),
    "contactEmail" VARCHAR(254),
    "message" VARCHAR(500),
    "status" "EventRequestStatus" NOT NULL DEFAULT 'OPEN',
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventOwnerRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EventOwnerRequest_status_createdAt_idx" ON "EventOwnerRequest"("status", "createdAt");
-- One open request per person per event.
CREATE UNIQUE INDEX "EventOwnerRequest_open_once" ON "EventOwnerRequest"("eventId", "userId") WHERE "status" = 'OPEN';
ALTER TABLE "EventOwnerRequest" ADD CONSTRAINT "EventOwnerRequest_eventId_fkey"
  FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EventOwnerRequest" ADD CONSTRAINT "EventOwnerRequest_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
