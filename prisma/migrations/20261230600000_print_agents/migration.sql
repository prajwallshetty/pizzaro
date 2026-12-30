-- Print agents: computers in the shop that take jobs from the server over HTTPS.
CREATE TABLE "PrintDevice" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "pairHash" TEXT,
    "pairExpiresAt" TIMESTAMPTZ(3),
    "secretHash" TEXT,
    "tokenHash" TEXT,
    "tokenExpiresAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    "lastSeenAt" TIMESTAMPTZ(3),
    "version" TEXT NOT NULL DEFAULT '',
    "platform" TEXT NOT NULL DEFAULT '',
    "found" JSONB,
    "status" JSONB,
    "errors" JSONB,
    "scanWanted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrintDevice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PrintDevice_pairHash_key" ON "PrintDevice"("pairHash");
CREATE UNIQUE INDEX "PrintDevice_secretHash_key" ON "PrintDevice"("secretHash");
CREATE UNIQUE INDEX "PrintDevice_tokenHash_key" ON "PrintDevice"("tokenHash");

-- No foreign keys: devices belong to one installation and are not part of backups or the cloud copy.
ALTER TABLE "Printer" ADD COLUMN "deviceId" INTEGER;
ALTER TABLE "PrintJob" ADD COLUMN "deviceId" INTEGER, ADD COLUMN "restaurantId" TEXT NOT NULL DEFAULT '', ADD COLUMN "proof" TEXT NOT NULL DEFAULT '';
UPDATE "PrintJob" SET "restaurantId" = COALESCE((SELECT value #>> '{}' FROM "Setting" WHERE id = 'outlet'), '');
CREATE FUNCTION pos_job_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."restaurantId" := COALESCE((SELECT value #>> '{}' FROM "Setting" WHERE id = 'outlet'), '');
  RETURN NEW;
END $$;
CREATE TRIGGER pos_job_owner BEFORE INSERT ON "PrintJob" FOR EACH ROW EXECUTE FUNCTION pos_job_owner();
CREATE TRIGGER pos_live AFTER INSERT OR UPDATE OR DELETE ON "PrintDevice" FOR EACH STATEMENT EXECUTE FUNCTION pos_live();

-- Wrong PINs and keys are counted here, so the lock holds however many copies of the server run.
CREATE TABLE "LoginAttempt" (
    "key" TEXT NOT NULL,
    "wrong" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3) NOT NULL DEFAULT 'epoch',

    CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("key")
);

-- The queue under the usual names, for reading by other tools.
CREATE VIEW print_jobs AS
SELECT j.id, j."restaurantId" AS restaurant_id, o."invoiceNo" AS invoice_id, j."orderId" AS order_id, j."deviceId" AS device_id,
  j."printerId" AS printer_id, j.kind::text AS job_type, j.payload,
  CASE j.status::text WHEN 'queued' THEN CASE WHEN j.attempts = 0 THEN 'pending' ELSE 'retrying' END
    WHEN 'printing' THEN 'processing' WHEN 'printed' THEN 'completed' ELSE j.status::text END AS status,
  j.attempts, j."dedupeKey" AS idempotency_key, j."createdAt" AS created_at, j."claimedAt" AS started_at,
  j."printedAt" AS completed_at, j.error AS error_message, NULLIF(j.proof, '') AS proof
FROM "PrintJob" j LEFT JOIN "Order" o ON o.id = j."orderId";
