-- D276: two new report reasons, and people's suggested fixes to places.
ALTER TYPE "ReportReason" ADD VALUE IF NOT EXISTS 'SEXUAL_HARASSMENT';
ALTER TYPE "ReportReason" ADD VALUE IF NOT EXISTS 'UNDERAGE';

CREATE TABLE "PlaceEditSuggestion" (
    "id" UUID NOT NULL,
    "placeId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" VARCHAR(200),
    "category" VARCHAR(60),
    "address" VARCHAR(300),
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "note" VARCHAR(500),
    "status" "ChangeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "decisionNote" VARCHAR(500),
    "decidedByAdminId" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlaceEditSuggestion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlaceEditSuggestion_status_createdAt_idx" ON "PlaceEditSuggestion"("status", "createdAt");
CREATE INDEX "PlaceEditSuggestion_userId_idx" ON "PlaceEditSuggestion"("userId");
-- One open suggestion per person per place.
CREATE UNIQUE INDEX "PlaceEditSuggestion_one_open" ON "PlaceEditSuggestion"("placeId", "userId") WHERE (status = 'PENDING');

ALTER TABLE "PlaceEditSuggestion" ADD CONSTRAINT "PlaceEditSuggestion_placeId_fkey" FOREIGN KEY ("placeId") REFERENCES "BusinessPlace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlaceEditSuggestion" ADD CONSTRAINT "PlaceEditSuggestion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At least one change; a pin comes as a pair.
ALTER TABLE "PlaceEditSuggestion" ADD CONSTRAINT "PlaceEditSuggestion_something"
  CHECK ("name" IS NOT NULL OR "category" IS NOT NULL OR "address" IS NOT NULL OR "latitude" IS NOT NULL);
ALTER TABLE "PlaceEditSuggestion" ADD CONSTRAINT "PlaceEditSuggestion_pin_pair"
  CHECK (("latitude" IS NULL) = ("longitude" IS NULL));
