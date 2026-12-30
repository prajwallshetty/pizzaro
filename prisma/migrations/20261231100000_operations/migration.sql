-- Pay later per bill, product costs, notifications, and following up on ratings.
ALTER TYPE "KitchenStatus" ADD VALUE 'served' BEFORE 'completed';
ALTER TYPE "PrintKind" ADD VALUE 'payment';

-- --- What is still to be paid on a bill -------------------------------------
ALTER TABLE "Order" ADD COLUMN "due" INTEGER NOT NULL DEFAULT 0 CHECK ("due" >= 0);
CREATE INDEX "Order_due_idx" ON "Order"("due") WHERE "due" > 0;
-- Part of a refund that lowered what was owed instead of being paid out.
ALTER TABLE "Refund" ADD COLUMN "offDue" INTEGER NOT NULL DEFAULT 0;

-- Which bills a payment was for. One payment can settle several bills, and one bill can take several payments.
CREATE TABLE "DuePaid" (
    "id" SERIAL NOT NULL,
    "paymentId" INTEGER NOT NULL,
    "orderId" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,

    CONSTRAINT "DuePaid_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DuePaid_orderId_idx" ON "DuePaid"("orderId");
CREATE INDEX "DuePaid_paymentId_idx" ON "DuePaid"("paymentId");
ALTER TABLE "DuePaid" ADD CONSTRAINT "DuePaid_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "PartyPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DuePaid" ADD CONSTRAINT "DuePaid_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DuePaid" ADD CONSTRAINT duepaid_amount CHECK (amount > 0);

-- Bills on account from before: what customers paid since settles their oldest bills first.
WITH bill AS (
  SELECT o.id, o."customerId", p.amount - COALESCE((SELECT sum(r.amount) FROM "Refund" r WHERE r."orderId" = o.id AND r.method = 'credit'), 0) AS open
  FROM "Order" o JOIN (SELECT "orderId", sum(amount) AS amount FROM "Payment" WHERE method = 'credit' GROUP BY 1) p ON p."orderId" = o.id
  WHERE o.status = 'confirmed' AND o."customerId" IS NOT NULL
), b AS (SELECT *, sum(open) OVER (PARTITION BY "customerId" ORDER BY id) AS upto FROM bill WHERE open > 0),
pay AS (SELECT id, "customerId", sum(amount) OVER (PARTITION BY "customerId" ORDER BY id) AS upto, amount FROM "PartyPayment" WHERE kind = 'customer' AND "voidedAt" IS NULL)
INSERT INTO "DuePaid" ("paymentId", "orderId", amount)
SELECT pay.id, b.id, LEAST(pay.upto, b.upto) - GREATEST(pay.upto - pay.amount, b.upto - b.open)
FROM b JOIN pay USING ("customerId") WHERE LEAST(pay.upto, b.upto) > GREATEST(pay.upto - pay.amount, b.upto - b.open);
UPDATE "Order" o SET "due" = GREATEST(0, p.amount
    - COALESCE((SELECT sum(r.amount) FROM "Refund" r WHERE r."orderId" = o.id AND r.method = 'credit'), 0)
    - COALESCE((SELECT sum(d.amount) FROM "DuePaid" d WHERE d."orderId" = o.id), 0))
FROM (SELECT "orderId", sum(amount) AS amount FROM "Payment" WHERE method = 'credit' GROUP BY 1) p WHERE p."orderId" = o.id AND o.status = 'confirmed';

-- --- What a product costs ----------------------------------------------------
ALTER TABLE "Ingredient" ADD COLUMN "buyUnit" TEXT NOT NULL DEFAULT '', ADD COLUMN "buySize" DECIMAL(14,3) NOT NULL DEFAULT 1;
ALTER TABLE "RecipeLine" ALTER COLUMN qty TYPE DECIMAL(14,6);
ALTER TABLE "RecipeLine" ADD COLUMN "unit" TEXT NOT NULL DEFAULT '', ADD COLUMN "wasteBps" INTEGER NOT NULL DEFAULT 0;

-- Costs besides ingredients, for one piece. No size: for every size that has no row of its own.
CREATE TABLE "ProductCost" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "sizeId" INTEGER,
    "originalPrice" INTEGER,
    "packaging" INTEGER NOT NULL DEFAULT 0,
    "other" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ProductCost_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProductCost_productId_sizeId_key" ON "ProductCost"("productId", COALESCE("sizeId", 0));
ALTER TABLE "ProductCost" ADD CONSTRAINT "ProductCost_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Costs as they were when the bill was made. Null on bills from before this was kept.
ALTER TABLE "OrderItem" ADD COLUMN "cost" INTEGER, ADD COLUMN "packCost" INTEGER, ADD COLUMN "otherCost" INTEGER;

-- What an ingredient cost over time, in paise for one unit.
CREATE TABLE "IngredientPrice" (
    "id" SERIAL NOT NULL,
    "ingredientId" INTEGER NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "businessDate" TEXT NOT NULL,
    "price" DECIMAL(14,4) NOT NULL,
    "avgCost" DECIMAL(14,4),
    "source" TEXT NOT NULL,
    "userName" TEXT NOT NULL,

    CONSTRAINT "IngredientPrice_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "IngredientPrice_ingredientId_id_idx" ON "IngredientPrice"("ingredientId", "id");
ALTER TABLE "IngredientPrice" ADD CONSTRAINT "IngredientPrice_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
INSERT INTO "IngredientPrice" ("ingredientId", at, "businessDate", price, source, "userName")
SELECT l."ingredientId", p.at, p."businessDate", l.amount / l.qty, 'purchase', p."userName" FROM "PurchaseLine" l JOIN "Purchase" p ON p.id = l."purchaseId" WHERE l.qty > 0 ORDER BY p.id, l.id;

CREATE OR REPLACE FUNCTION pos_lock_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('pos.sync', true) = 'on' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF EXISTS (SELECT 1 FROM "Order" WHERE id = OLD."orderId" AND "invoiceNo" IS NOT NULL) AND (
    TG_OP = 'DELETE' OR
    (OLD."orderId", OLD."productId", OLD."name", OLD."qty", OLD."unitPrice", OLD."lineTotal", OLD."gstBps", OLD."netTotal", OLD."mods", OLD."cost", OLD."packCost", OLD."otherCost")
    IS DISTINCT FROM
    (NEW."orderId", NEW."productId", NEW."name", NEW."qty", NEW."unitPrice", NEW."lineTotal", NEW."gstBps", NEW."netTotal", NEW."mods", NEW."cost", NEW."packCost", NEW."otherCost")) THEN
    RAISE EXCEPTION 'confirmed bills cannot be changed';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

-- --- Notifications -------------------------------------------------------------
-- key: what it is about. While one with a key is open, the same thing cannot be reported twice.
CREATE TABLE "Notification" (
    "id" SERIAL NOT NULL,
    "category" TEXT NOT NULL,
    "important" BOOLEAN NOT NULL DEFAULT false,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "href" TEXT NOT NULL DEFAULT '',
    "key" TEXT,
    "jobId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Notification_key_key" ON "Notification"("key");
CREATE INDEX "Notification_createdAt_idx" ON "Notification"("createdAt");
-- Read and put away, for each person on their own.
CREATE TABLE "NotificationState" (
    "id" SERIAL NOT NULL,
    "notificationId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "archivedAt" TIMESTAMPTZ(3),

    CONSTRAINT "NotificationState_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NotificationState_userId_notificationId_key" ON "NotificationState"("userId", "notificationId");
ALTER TABLE "NotificationState" ADD CONSTRAINT "NotificationState_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Categories a person does not want. The id is that of the user.
CREATE TABLE "NotificationPref" (
    "id" INTEGER NOT NULL,
    "muted" TEXT[] NOT NULL DEFAULT '{}',

    CONSTRAINT "NotificationPref_pkey" PRIMARY KEY ("id")
);

-- --- Ratings ---------------------------------------------------------------------
ALTER TABLE "Feedback" ADD COLUMN "name" TEXT NOT NULL DEFAULT '', ADD COLUMN "mobile" TEXT NOT NULL DEFAULT '';
-- What the restaurant did about a rating. Apart from it, because what the customer said never changes.
CREATE TABLE "FeedbackFollowUp" (
    "id" INTEGER NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "assignedTo" TEXT NOT NULL DEFAULT '',
    "resolvedAt" TIMESTAMPTZ(3),
    "resolvedBy" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userName" TEXT NOT NULL,

    CONSTRAINT "FeedbackFollowUp_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "FeedbackFollowUp" ADD CONSTRAINT "FeedbackFollowUp_id_fkey" FOREIGN KEY ("id") REFERENCES "Feedback"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- --- Same rules as the other tables ------------------------------------------------
CREATE TRIGGER pos_append_only BEFORE UPDATE OR DELETE ON "DuePaid" FOR EACH ROW EXECUTE FUNCTION pos_append_only();
CREATE TRIGGER pos_append_only BEFORE UPDATE OR DELETE ON "IngredientPrice" FOR EACH ROW EXECUTE FUNCTION pos_append_only();
DO $$
DECLARE t text; c record;
BEGIN
  FOREACH t IN ARRAY ARRAY['DuePaid', 'ProductCost', 'IngredientPrice', 'Notification', 'NotificationState', 'NotificationPref', 'FeedbackFollowUp'] LOOP
    EXECUTE format('CREATE TRIGGER pos_outbox AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION pos_outbox()', t);
    EXECUTE format('CREATE TRIGGER pos_live AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION pos_live()', t);
  END LOOP;
  FOR c IN SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
    WHERE contype = 'f' AND NOT condeferrable AND connamespace = current_schema()::regnamespace LOOP
    EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE', c.tbl, c.conname);
  END LOOP;
END $$;
