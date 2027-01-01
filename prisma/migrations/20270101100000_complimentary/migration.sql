-- Bills that are given away: why, to whom it may concern, and who allowed it.
ALTER TABLE "Order" ADD COLUMN "compReason" TEXT, ADD COLUMN "compNote" TEXT NOT NULL DEFAULT '', ADD COLUMN "freeBy" TEXT NOT NULL DEFAULT '', ADD COLUMN "freeByPin" BOOLEAN NOT NULL DEFAULT false;
-- Nothing is ever paid or owed for one.
ALTER TABLE "Order" ADD CONSTRAINT "Order_complimentary" CHECK ("compReason" IS NULL OR ("total" = 0 AND "due" = 0));
CREATE INDEX "Order_compReason_idx" ON "Order"("invoiceDate") WHERE "compReason" IS NOT NULL;

-- The cost of what is given away, apart from the cost of what is sold. The first free numbers, because the shop may have accounts of its own.
INSERT INTO "Account" (code, name, kind, key)
SELECT (SELECT min(c)::text FROM generate_series(5220, 5299) c WHERE c::text NOT IN (SELECT code FROM "Account")), 'Complimentary and promotional food', 'expense', 'given';
INSERT INTO "Account" (code, name, kind, key)
SELECT (SELECT min(c)::text FROM generate_series(5220, 5299) c WHERE c::text NOT IN (SELECT code FROM "Account")), 'Packaging moved to complimentary', 'expense', 'given_pack';

-- As before, with the new columns.
CREATE OR REPLACE FUNCTION pos_lock_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('pos.sync', true) = 'on' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'orders cannot be deleted';
  END IF;
  IF OLD."invoiceNo" IS NOT NULL AND (
    (OLD."invoiceNo", OLD."orderNo", OLD."businessDate", OLD."invoiceDate", OLD."subtotal", OLD."discount",
     OLD."taxable", OLD."cgst", OLD."sgst", OLD."roundOff", OLD."total", OLD."taxGroups", OLD."confirmedAt", OLD."shiftId", OLD."quote",
     OLD."compReason", OLD."compNote", OLD."freeBy", OLD."freeByPin")
    IS DISTINCT FROM
    (NEW."invoiceNo", NEW."orderNo", NEW."businessDate", NEW."invoiceDate", NEW."subtotal", NEW."discount",
     NEW."taxable", NEW."cgst", NEW."sgst", NEW."roundOff", NEW."total", NEW."taxGroups", NEW."confirmedAt", NEW."shiftId", NEW."quote",
     NEW."compReason", NEW."compNote", NEW."freeBy", NEW."freeByPin")
    OR (NEW."status" IS DISTINCT FROM OLD."status" AND NEW."status" <> 'cancelled')) THEN
    RAISE EXCEPTION 'confirmed bills cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION pos_lock_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('pos.sync', true) = 'on' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF EXISTS (SELECT 1 FROM "Order" WHERE id = OLD."orderId" AND "invoiceNo" IS NOT NULL) AND (
    TG_OP = 'DELETE' OR
    (OLD."orderId", OLD."productId", OLD."name", OLD."qty", OLD."unitPrice", OLD."lineTotal", OLD."gstBps", OLD."netTotal", OLD."mods", OLD."cost", OLD."packCost", OLD."otherCost", OLD."freeValue")
    IS DISTINCT FROM
    (NEW."orderId", NEW."productId", NEW."name", NEW."qty", NEW."unitPrice", NEW."lineTotal", NEW."gstBps", NEW."netTotal", NEW."mods", NEW."cost", NEW."packCost", NEW."otherCost", NEW."freeValue")) THEN
    RAISE EXCEPTION 'confirmed bills cannot be changed';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
