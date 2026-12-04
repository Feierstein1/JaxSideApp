-- D290: calendar feeds read again every day.
CREATE TABLE "EventFeed" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "url" VARCHAR(500) NOT NULL,
    "sourceName" VARCHAR(100) NOT NULL,
    "sourceUrl" VARCHAR(500),
    "category" VARCHAR(30) NOT NULL,
    "setting" VARCHAR(10) NOT NULL,
    "free" BOOLEAN NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "autoApprove" BOOLEAN NOT NULL DEFAULT false,
    "createdById" UUID NOT NULL,
    "lastRunAt" TIMESTAMPTZ(3),
    "lastAdded" INTEGER NOT NULL DEFAULT 0,
    "lastError" VARCHAR(300),
    "failures" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventFeed_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EventFeed_url_key" ON "EventFeed"("url");
