-- A deleted bill is hidden, not erased: its number stays accounted for.
ALTER TABLE "Order" ADD COLUMN "deletedAt" TIMESTAMPTZ(3), ADD COLUMN "deletedBy" TEXT;
