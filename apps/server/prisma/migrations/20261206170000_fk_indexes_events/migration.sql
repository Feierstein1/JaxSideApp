-- Every foreign key gets an index (P13.1); these two came with the events work (D230 / owner requests).
-- CreateIndex
CREATE INDEX "EventImport_eventId_idx" ON "EventImport"("eventId");

-- CreateIndex
CREATE INDEX "EventOwnerRequest_userId_idx" ON "EventOwnerRequest"("userId");
