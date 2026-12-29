-- From a pizza shop to any restaurant. Written by hand so nothing that was recorded is lost.

-- Roles: the old admin is now the super admin; owner is new.
ALTER TYPE "Role" RENAME VALUE 'admin' TO 'super_admin';
ALTER TYPE "Role" ADD VALUE 'owner' AFTER 'super_admin';
ALTER TYPE "PrintKind" ADD VALUE 'cancel' BEFORE 'shift';
ALTER TYPE "PrintKind" ADD VALUE 'day' BEFORE 'test';

-- Payment methods come from Settings now.
ALTER TABLE "Payment" ALTER COLUMN "method" TYPE TEXT USING "method"::text;
ALTER TABLE "Refund" ALTER COLUMN "method" TYPE TEXT USING "method"::text;
ALTER TABLE "Expense" ALTER COLUMN "method" TYPE TEXT USING "method"::text;
DROP TYPE "PayMethod";

ALTER TABLE "Category" ADD COLUMN "available" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Product" DROP COLUMN "allowHalf", ADD COLUMN "description" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Offer" ADD COLUMN "code" TEXT, ADD COLUMN "maxUses" INTEGER, ADD COLUMN "maxPerCustomer" INTEGER, ADD COLUMN "birthdayDays" INTEGER;
CREATE UNIQUE INDEX "Offer_code_key" ON "Offer"("code");
ALTER TABLE "Customer" ADD COLUMN "birthday" TEXT;
ALTER TABLE "Order" ADD COLUMN "couponCode" TEXT NOT NULL DEFAULT '', ADD COLUMN "mergedIntoId" INTEGER;
ALTER TABLE "OrderItem" ADD COLUMN "stockQty" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "freeValue" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CashMove" ADD COLUMN "withdrawal" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Expense" ADD COLUMN "receipt" TEXT;

-- Stock was taken when the bill was made, so everything billed has left the shelf already.
UPDATE "OrderItem" i SET "stockQty" = i."qty" FROM "Order" o WHERE o.id = i."orderId" AND o."invoiceNo" IS NOT NULL;

CREATE TABLE "DayReport" (
    "id" SERIAL NOT NULL,
    "businessDate" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DayReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DayReport_businessDate_key" ON "DayReport"("businessDate");
CREATE TRIGGER pos_outbox AFTER INSERT OR UPDATE OR DELETE ON "DayReport" FOR EACH ROW EXECUTE FUNCTION pos_outbox();

-- Counts how often an offer was used.
CREATE INDEX "Order_offerId_idx" ON "Order"("offerId") WHERE "offerId" IS NOT NULL;

-- Tells open screens that something changed, so they do not have to keep asking.
-- Only the name of the table is sent; the screen then loads what it may see.
CREATE FUNCTION pos_live() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('pos_live', TG_TABLE_NAME);
  RETURN NULL;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Order', 'Kot', 'PrintJob', 'Shift', 'CashMove', 'Expense', 'Category', 'Product', 'Modifier', 'Offer', 'Stock', 'Printer'] LOOP
    EXECUTE format('CREATE TRIGGER pos_live AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION pos_live()', t);
  END LOOP;
END $$;

-- The example pictures are no longer part of the program.
UPDATE "Product" SET "image" = NULL WHERE "image" LIKE '/menu/%';
