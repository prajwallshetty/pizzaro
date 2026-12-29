-- WhatsApp bills, quotes, accounts, attendance and pay.
-- The first part is generated from schema.prisma, the rest is written by hand.

-- AlterEnum
ALTER TYPE "StockKind" ADD VALUE 'purchase_return';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "quote" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "CashMove" ADD COLUMN     "party" TEXT NOT NULL DEFAULT 'other';

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "vendor" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Purchase" ADD COLUMN     "gst" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "PurchaseReturn" (
    "id" SERIAL NOT NULL,
    "clientRef" TEXT NOT NULL,
    "purchaseId" INTEGER NOT NULL,
    "businessDate" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "gst" INTEGER NOT NULL DEFAULT 0,
    "items" JSONB NOT NULL,
    "method" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "userName" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceLink" (
    "id" SERIAL NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "orderId" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "InvoiceLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Share" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "customerId" INTEGER,
    "mobile" TEXT NOT NULL,
    "withLink" BOOLEAN NOT NULL,
    "message" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Share_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Quote" (
    "id" SERIAL NOT NULL,
    "text" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Quote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" SERIAL NOT NULL,
    "businessDate" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "source" TEXT,
    "memo" TEXT NOT NULL,
    "reversesId" INTEGER,
    "userName" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "id" SERIAL NOT NULL,
    "entryId" INTEGER NOT NULL,
    "accountId" INTEGER NOT NULL,
    "debit" INTEGER NOT NULL DEFAULT 0,
    "credit" INTEGER NOT NULL DEFAULT 0,
    "customerId" INTEGER,
    "supplierId" INTEGER,
    "employeeId" INTEGER,

    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartyPayment" (
    "id" SERIAL NOT NULL,
    "clientRef" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "charges" INTEGER NOT NULL DEFAULT 0,
    "method" TEXT NOT NULL,
    "customerId" INTEGER,
    "supplierId" INTEGER,
    "employeeId" INTEGER,
    "purchaseId" INTEGER,
    "payslipId" INTEGER,
    "shiftId" INTEGER,
    "note" TEXT NOT NULL DEFAULT '',
    "userName" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PartyPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecurringExpense" (
    "id" SERIAL NOT NULL,
    "category" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "vendor" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "every" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "nextDate" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "RecurringExpense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkShift" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "start" TEXT NOT NULL,
    "end" TEXT NOT NULL,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "graceMinutes" INTEGER NOT NULL DEFAULT 10,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "WorkShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Employee" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mobile" TEXT NOT NULL DEFAULT '',
    "designation" TEXT NOT NULL DEFAULT '',
    "joinedOn" TEXT NOT NULL,
    "leftOn" TEXT,
    "payBasis" TEXT NOT NULL,
    "salary" INTEGER NOT NULL,
    "overtimeRate" INTEGER NOT NULL DEFAULT 0,
    "workShiftId" INTEGER,
    "userId" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RosterDay" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "weekday" INTEGER NOT NULL,
    "workShiftId" INTEGER,

    CONSTRAINT "RosterDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Holiday" (
    "id" SERIAL NOT NULL,
    "date" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attendance" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "workShiftId" INTEGER,
    "checkIn" TIMESTAMPTZ(3),
    "checkOut" TIMESTAMPTZ(3),
    "breaks" JSONB NOT NULL DEFAULT '[]',
    "worked" INTEGER NOT NULL DEFAULT 0,
    "late" INTEGER NOT NULL DEFAULT 0,
    "early" INTEGER NOT NULL DEFAULT 0,
    "overtime" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT NOT NULL DEFAULT '',
    "userName" TEXT NOT NULL,

    CONSTRAINT "Attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payslip" (
    "id" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "month" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "gross" INTEGER NOT NULL,
    "advance" INTEGER NOT NULL,
    "net" INTEGER NOT NULL,
    "detail" JSONB NOT NULL,
    "userName" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMPTZ(3),

    CONSTRAINT "Payslip_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseReturn_clientRef_key" ON "PurchaseReturn"("clientRef");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceLink_tokenHash_key" ON "InvoiceLink"("tokenHash");

-- CreateIndex
CREATE INDEX "InvoiceLink_orderId_idx" ON "InvoiceLink"("orderId");

-- CreateIndex
CREATE INDEX "Share_orderId_idx" ON "Share"("orderId");

-- CreateIndex
CREATE INDEX "Share_customerId_idx" ON "Share"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "Quote_text_key" ON "Quote"("text");

-- CreateIndex
CREATE UNIQUE INDEX "Account_code_key" ON "Account"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Account_key_key" ON "Account"("key");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_source_key" ON "JournalEntry"("source");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_reversesId_key" ON "JournalEntry"("reversesId");

-- CreateIndex
CREATE INDEX "JournalEntry_businessDate_idx" ON "JournalEntry"("businessDate");

-- CreateIndex
CREATE INDEX "JournalLine_entryId_idx" ON "JournalLine"("entryId");

-- CreateIndex
CREATE INDEX "JournalLine_accountId_idx" ON "JournalLine"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "PartyPayment_clientRef_key" ON "PartyPayment"("clientRef");

-- CreateIndex
CREATE INDEX "PartyPayment_kind_businessDate_idx" ON "PartyPayment"("kind", "businessDate");

-- CreateIndex
CREATE INDEX "PartyPayment_shiftId_idx" ON "PartyPayment"("shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "Employee_code_key" ON "Employee"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Employee_userId_key" ON "Employee"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "RosterDay_employeeId_weekday_key" ON "RosterDay"("employeeId", "weekday");

-- CreateIndex
CREATE UNIQUE INDEX "Holiday_date_key" ON "Holiday"("date");

-- CreateIndex
CREATE INDEX "Attendance_date_idx" ON "Attendance"("date");

-- CreateIndex
CREATE UNIQUE INDEX "Attendance_employeeId_date_key" ON "Attendance"("employeeId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Payslip_number_key" ON "Payslip"("number");

-- CreateIndex
CREATE INDEX "Payslip_month_idx" ON "Payslip"("month");

-- AddForeignKey
ALTER TABLE "PurchaseReturn" ADD CONSTRAINT "PurchaseReturn_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLink" ADD CONSTRAINT "InvoiceLink_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Share" ADD CONSTRAINT "Share_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Share" ADD CONSTRAINT "Share_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "JournalEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartyPayment" ADD CONSTRAINT "PartyPayment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartyPayment" ADD CONSTRAINT "PartyPayment_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartyPayment" ADD CONSTRAINT "PartyPayment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartyPayment" ADD CONSTRAINT "PartyPayment_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartyPayment" ADD CONSTRAINT "PartyPayment_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "Payslip"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartyPayment" ADD CONSTRAINT "PartyPayment_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_workShiftId_fkey" FOREIGN KEY ("workShiftId") REFERENCES "WorkShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterDay" ADD CONSTRAINT "RosterDay_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterDay" ADD CONSTRAINT "RosterDay_workShiftId_fkey" FOREIGN KEY ("workShiftId") REFERENCES "WorkShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_workShiftId_fkey" FOREIGN KEY ("workShiftId") REFERENCES "WorkShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- --- By hand ---

-- Which customer a bill belongs to may be filled in after it is paid; it is not part of the bill.
-- The quote is: it stays as it was printed.
CREATE OR REPLACE FUNCTION pos_lock_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('pos.sync', true) = 'on' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'orders cannot be deleted';
  END IF;
  IF OLD."invoiceNo" IS NOT NULL AND (
    (OLD."invoiceNo", OLD."orderNo", OLD."businessDate", OLD."invoiceDate", OLD."subtotal", OLD."discount",
     OLD."taxable", OLD."cgst", OLD."sgst", OLD."roundOff", OLD."total", OLD."taxGroups", OLD."confirmedAt", OLD."shiftId", OLD."quote")
    IS DISTINCT FROM
    (NEW."invoiceNo", NEW."orderNo", NEW."businessDate", NEW."invoiceDate", NEW."subtotal", NEW."discount",
     NEW."taxable", NEW."cgst", NEW."sgst", NEW."roundOff", NEW."total", NEW."taxGroups", NEW."confirmedAt", NEW."shiftId", NEW."quote")
    OR (NEW."status" IS DISTINCT FROM OLD."status" AND NEW."status" <> 'cancelled')) THEN
    RAISE EXCEPTION 'confirmed bills cannot be changed';
  END IF;
  RETURN NEW;
END $$;

-- An entry must balance when the transaction ends, whoever wrote it.
CREATE FUNCTION pos_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE entry int; d bigint; c bigint; n int;
BEGIN
  IF current_setting('pos.sync', true) = 'on' THEN RETURN NULL; END IF;
  entry := CASE WHEN TG_TABLE_NAME = 'JournalEntry' THEN NEW.id ELSE (to_jsonb(NEW)->>'entryId')::int END;
  SELECT COALESCE(sum(debit), 0), COALESCE(sum(credit), 0), count(*) INTO d, c, n FROM "JournalLine" WHERE "entryId" = entry;
  IF d <> c OR d = 0 OR n < 2 THEN RAISE EXCEPTION 'journal entry % does not balance: debit %, credit %', entry, d, c; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER pos_balanced AFTER INSERT ON "JournalEntry" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pos_balanced();
CREATE CONSTRAINT TRIGGER pos_balanced AFTER INSERT ON "JournalLine" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pos_balanced();
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_side" CHECK (debit >= 0 AND credit >= 0 AND (debit = 0) <> (credit = 0));

-- Payments and payslips keep their amounts; they can only be marked as undone, once.
CREATE FUNCTION pos_void_only() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k text := TG_ARGV[0];
BEGIN
  IF current_setting('pos.sync', true) = 'on' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - k <> to_jsonb(OLD) - k OR (to_jsonb(OLD)->>k IS NOT NULL AND to_jsonb(NEW)->k <> to_jsonb(OLD)->k) THEN
    RAISE EXCEPTION '% records cannot be changed', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pos_void_only BEFORE UPDATE OR DELETE ON "PartyPayment" FOR EACH ROW EXECUTE FUNCTION pos_void_only('voidedAt');
CREATE TRIGGER pos_void_only BEFORE UPDATE OR DELETE ON "Payslip" FOR EACH ROW EXECUTE FUNCTION pos_void_only('cancelledAt');
-- One payslip per person and month, not counting cancelled ones.
CREATE UNIQUE INDEX "Payslip_once" ON "Payslip" ("employeeId", month) WHERE "cancelledAt" IS NULL;

DO $$
DECLARE t text; c record;
BEGIN
  FOREACH t IN ARRAY ARRAY['JournalEntry', 'JournalLine', 'Share', 'PurchaseReturn'] LOOP
    EXECUTE format('CREATE TRIGGER pos_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION pos_append_only()', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['PurchaseReturn', 'InvoiceLink', 'Share', 'Quote', 'Account', 'JournalEntry', 'JournalLine', 'PartyPayment', 'RecurringExpense', 'WorkShift', 'Employee', 'RosterDay', 'Holiday', 'Attendance', 'Payslip'] LOOP
    EXECUTE format('CREATE TRIGGER pos_outbox AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION pos_outbox()', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['JournalEntry', 'PartyPayment', 'Attendance', 'Quote', 'Share'] LOOP
    EXECUTE format('CREATE TRIGGER pos_live AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION pos_live()', t);
  END LOOP;
  FOR c IN SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
    WHERE contype = 'f' AND NOT condeferrable AND connamespace = current_schema()::regnamespace LOOP
    EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE', c.tbl, c.conname);
  END LOOP;
END $$;

INSERT INTO "Account" (code, name, kind, key) VALUES
  ('1000', 'Cash in hand', 'asset', 'cash'),
  ('1010', 'Bank', 'asset', 'bank'),
  ('1021', 'UPI received, not yet matched with the bank', 'asset', 'pay:upi'),
  ('1022', 'Card received, not yet matched with the bank', 'asset', 'pay:card'),
  ('1023', 'Other received, not yet matched with the bank', 'asset', 'pay:other'),
  ('1100', 'Owed by customers', 'asset', 'receivable'),
  ('1200', 'Stock', 'asset', 'stock'),
  ('1300', 'GST paid on purchases', 'asset', 'gst_in'),
  ('1400', 'Advances to staff', 'asset', 'advances'),
  ('1900', 'Cash in and out to be explained', 'asset', 'suspense'),
  ('2000', 'Owed to suppliers', 'liability', 'payable'),
  ('2100', 'CGST collected', 'liability', 'cgst'),
  ('2110', 'SGST collected', 'liability', 'sgst'),
  ('2200', 'Salaries to be paid', 'liability', 'salaries_due'),
  ('3000', 'Money put in by the owner', 'equity', 'capital'),
  ('3010', 'Money taken by the owner', 'equity', 'drawings'),
  ('3090', 'Opening balances', 'equity', 'opening'),
  ('4000', 'Sales', 'income', 'sales'),
  ('4010', 'Sales returned', 'income', 'returns'),
  ('4020', 'Discounts given', 'income', 'discounts'),
  ('4090', 'Round off', 'income', 'round_off'),
  ('4100', 'Other income', 'income', 'other_income'),
  ('5000', 'Ingredients used', 'expense', 'cogs'),
  ('5010', 'Waste', 'expense', 'waste'),
  ('5020', 'Stock corrections', 'expense', 'stock_fix'),
  ('5100', 'Salaries', 'expense', 'expense:salaries'),
  ('5200', 'Bank charges', 'expense', 'charges'),
  ('5210', 'Cash over and short', 'expense', 'cash_diff');

INSERT INTO "WorkShift" (name, start, "end", "breakMinutes") VALUES
  ('Morning', '08:00', '16:00', 30),
  ('Afternoon', '12:00', '20:00', 30),
  ('Night', '18:00', '02:00', 30);

-- What is on the shelf when the accounts start.
DO $$
DECLARE v int; e int;
BEGIN
  SELECT COALESCE(sum(round(GREATEST(s.qty, 0) * i."avgCost")), 0)::int INTO v FROM "Stock" s JOIN "Ingredient" i ON i.id = s."ingredientId";
  IF v > 0 THEN
    INSERT INTO "JournalEntry" ("businessDate", kind, source, memo, "userName")
      VALUES (to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'), 'opening', 'opening:stock', 'Stock when the accounts started', 'System') RETURNING id INTO e;
    INSERT INTO "JournalLine" ("entryId", "accountId", debit, credit)
      SELECT e, id, CASE key WHEN 'stock' THEN v ELSE 0 END, CASE key WHEN 'opening' THEN v ELSE 0 END FROM "Account" WHERE key IN ('stock', 'opening');
  END IF;
END $$;

-- The quote library. Written for this program; the restaurant can change, add and delete them.
INSERT INTO "Quote" (text, category, "builtIn") VALUES
  ('Calories consumed with friends do not count. We checked with the chef.', 'Funny food', true),
  ('Our diet plan is simple: plan the next meal.', 'Funny food', true),
  ('You came, you saw, you ordered extra.', 'Funny food', true),
  ('This receipt is proof that you make excellent decisions.', 'Funny food', true),
  ('Keep calm and pretend you will share.', 'Funny food', true),
  ('Your stomach called. It says thank you.', 'Funny food', true),
  ('Leftovers are just future happiness in a box.', 'Funny food', true),
  ('We put the ''yum'' in ''you must come back''.', 'Funny food', true),
  ('Exercise? We thought you said extra fries.', 'Funny food', true),
  ('One more bite never asked permission.', 'Funny food', true),
  ('Good food, zero regrets, slightly tight jeans.', 'Funny food', true),
  ('Your taste is as rare as your playlist.', 'Gen-Z slang and rizz', true),
  ('Main character energy, extra sauce included.', 'Gen-Z slang and rizz', true),
  ('You ate. Literally and figuratively.', 'Gen-Z slang and rizz', true),
  ('No cap, your order has elite taste.', 'Gen-Z slang and rizz', true),
  ('Lowkey hungry, highkey iconic.', 'Gen-Z slang and rizz', true),
  ('That order had more rizz than your last text.', 'Gen-Z slang and rizz', true),
  ('Plot twist: the snack was you all along.', 'Gen-Z slang and rizz', true),
  ('Vibe check passed with extra cheese.', 'Gen-Z slang and rizz', true),
  ('Certified foodie. Zero notes.', 'Gen-Z slang and rizz', true),
  ('Your order understood the assignment.', 'Gen-Z slang and rizz', true),
  ('Living rent free in our kitchen''s memory.', 'Gen-Z slang and rizz', true),
  ('Are you dessert? You just made the day sweeter.', 'Romantic and flirty', true),
  ('Some people light up a room. You also light up our order screen.', 'Romantic and flirty', true),
  ('If good taste were a crime, you would be on the run.', 'Romantic and flirty', true),
  ('We saved the best table for that smile.', 'Romantic and flirty', true),
  ('Love at first bite is a real thing. Ask your plate.', 'Romantic and flirty', true),
  ('You had us at ''I would like to order''.', 'Romantic and flirty', true),
  ('Two forks, one plate, endless possibilities.', 'Romantic and flirty', true),
  ('Your smile goes with everything on the menu.', 'Romantic and flirty', true),
  ('Not to be cheesy, but come back soon.', 'Romantic and flirty', true),
  ('The food was warm. So was having you here.', 'Romantic and flirty', true),
  ('Somebody out there hopes you will share that last bite.', 'Romantic and flirty', true),
  ('In a world full of slices, be the whole pizza.', 'Pizza and food humour', true),
  ('Life happens. Pizza helps.', 'Pizza and food humour', true),
  ('You bring the appetite, we bring the crust.', 'Pizza and food humour', true),
  ('Good things come to those who dough.', 'Pizza and food humour', true),
  ('Our dough rises every day. So can you.', 'Pizza and food humour', true),
  ('Slice, slice, repeat.', 'Pizza and food humour', true),
  ('A balanced diet is a slice in each hand.', 'Pizza and food humour', true),
  ('Crust issues? Ours are always resolved in the oven.', 'Pizza and food humour', true),
  ('Good friends share secrets. Best friends share slices.', 'Pizza and food humour', true),
  ('Every pizza is personal if you believe in yourself.', 'Pizza and food humour', true),
  ('Home is where the oven is hot.', 'Pizza and food humour', true),
  ('We would say eat slowly, but we saw you order.', 'Savage and sarcastic', true),
  ('Sharing was an option. You chose peace.', 'Savage and sarcastic', true),
  ('Your diet starts tomorrow. It always does.', 'Savage and sarcastic', true),
  ('You said ''just a bite''. The bill says otherwise.', 'Savage and sarcastic', true),
  ('Cooking at home? Bold of you to consider it.', 'Savage and sarcastic', true),
  ('Relax, the salad you skipped has forgiven you.', 'Savage and sarcastic', true),
  ('Hangry you left. Happy you stayed.', 'Savage and sarcastic', true),
  ('We will not tell anyone it was a meal for two.', 'Savage and sarcastic', true),
  ('Your fridge is feeling ignored, and we are not sorry.', 'Savage and sarcastic', true),
  ('Self control was not on the menu today.', 'Savage and sarcastic', true),
  ('Nice try, wallet. The appetite won again.', 'Savage and sarcastic', true),
  ('Big dreams need good meals.', 'Motivational', true),
  ('Fuel up. The best part of your day is still ahead.', 'Motivational', true),
  ('Small steps, full plate, steady heart.', 'Motivational', true),
  ('Do one thing today that future you will thank you for.', 'Motivational', true),
  ('You are doing better than you think.', 'Motivational', true),
  ('Rest, refuel, restart.', 'Motivational', true),
  ('Progress tastes better when you celebrate it.', 'Motivational', true),
  ('Today is still open for something wonderful.', 'Motivational', true),
  ('Keep going. Even slow cooking gets there.', 'Motivational', true),
  ('Be proud of how far you have come, then have dessert.', 'Motivational', true),
  ('Courage first, coffee close behind.', 'Motivational', true),
  ('Friends who eat together laugh louder.', 'Friendship', true),
  ('The best conversations have crumbs on the table.', 'Friendship', true),
  ('Save a seat for the friend who is always late.', 'Friendship', true),
  ('Real friends do not count who had the last piece.', 'Friendship', true),
  ('Good company is the secret ingredient.', 'Friendship', true),
  ('Call that friend. Tell them dinner is a plan now.', 'Friendship', true),
  ('Some memories are made of laughter and extra napkins.', 'Friendship', true),
  ('Friendship: splitting the bill, never the bond.', 'Friendship', true),
  ('A table is just wood until friends sit around it.', 'Friendship', true),
  ('Bring a friend next time. We have two of everything.', 'Friendship', true),
  ('Old friends, new flavours, same silly jokes.', 'Friendship', true),
  ('Warm plate, soft light, good day.', 'Short aesthetic', true),
  ('Slow down. Taste this moment.', 'Short aesthetic', true),
  ('Stay soft. Stay hungry.', 'Short aesthetic', true),
  ('Little joys, served hot.', 'Short aesthetic', true),
  ('Collect moments, not leftovers.', 'Short aesthetic', true),
  ('Golden hour, golden crust.', 'Short aesthetic', true),
  ('Good food. Quiet joy.', 'Short aesthetic', true),
  ('Simple things, beautifully done.', 'Short aesthetic', true),
  ('Made warm. Remembered longer.', 'Short aesthetic', true),
  ('Here, now, and one more bite.', 'Short aesthetic', true),
  ('Flavour is a kind of poetry.', 'Short aesthetic', true),
  ('You are the reason our kitchen smiles.', 'Customer appreciation', true),
  ('Our favourite ingredient is a guest like you.', 'Customer appreciation', true),
  ('Because of you, a small dream keeps cooking.', 'Customer appreciation', true),
  ('Every order you place means more than you know.', 'Customer appreciation', true),
  ('Guests like you make the long days easy.', 'Customer appreciation', true),
  ('You chose us today. We do not take that lightly.', 'Customer appreciation', true),
  ('Our team works hard for moments like yours.', 'Customer appreciation', true),
  ('You are always more than an order number here.', 'Customer appreciation', true),
  ('Good guests make good restaurants. Thank you for yours.', 'Customer appreciation', true),
  ('Your visit made our day a little brighter.', 'Customer appreciation', true),
  ('There is always a place for you at our table.', 'Customer appreciation', true),
  ('Thank you for letting us cook for you today.', 'Thank-you messages', true),
  ('Thanks a lot. We hope every bite was worth it.', 'Thank-you messages', true),
  ('Thank you for coming. The kitchen sends its best.', 'Thank-you messages', true),
  ('From our kitchen to your heart: thank you.', 'Thank-you messages', true),
  ('Thank you! Your seat will be waiting.', 'Thank-you messages', true),
  ('Grateful for you today and every day.', 'Thank-you messages', true),
  ('A big thank you from a small, happy team.', 'Thank-you messages', true),
  ('Thanks for stopping by. Come hungry again soon.', 'Thank-you messages', true),
  ('Thank you for supporting a kitchen that cares.', 'Thank-you messages', true),
  ('We cooked with love. Thank you for tasting it.', 'Thank-you messages', true),
  ('Thank you for making us part of your day.', 'Thank-you messages', true);
