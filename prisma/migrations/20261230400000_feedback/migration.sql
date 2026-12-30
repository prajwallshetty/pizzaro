-- Ratings from the QR code on the bill.
ALTER TABLE "Order" ADD COLUMN "feedbackToken" TEXT;
CREATE UNIQUE INDEX "Order_feedbackToken_key" ON "Order"("feedbackToken");

CREATE TABLE "Feedback" (
    "id" INTEGER NOT NULL,
    "overall" INTEGER NOT NULL,
    "food" INTEGER,
    "service" INTEGER,
    "comment" TEXT NOT NULL DEFAULT '',
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atShop" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Feedback_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Feedback_at_idx" ON "Feedback"("at");
ALTER TABLE "Feedback" ADD CONSTRAINT "Feedback_id_fkey" FOREIGN KEY ("id") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Feedback" ALTER CONSTRAINT "Feedback_id_fkey" DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "Feedback" ADD CONSTRAINT feedback_stars CHECK (overall BETWEEN 1 AND 5 AND food BETWEEN 1 AND 5 AND service BETWEEN 1 AND 5);
-- What a customer said stays as they said it.
CREATE TRIGGER pos_append_only BEFORE UPDATE OR DELETE ON "Feedback" FOR EACH ROW EXECUTE FUNCTION pos_append_only();
CREATE TRIGGER pos_outbox AFTER INSERT OR UPDATE OR DELETE ON "Feedback" FOR EACH ROW EXECUTE FUNCTION pos_outbox();
CREATE TRIGGER pos_live AFTER INSERT OR UPDATE OR DELETE ON "Feedback" FOR EACH STATEMENT EXECUTE FUNCTION pos_live();
