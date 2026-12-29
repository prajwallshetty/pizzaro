-- Screens of the newer modules refresh by themselves too.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Account', 'Customer', 'RecurringExpense', 'Employee', 'WorkShift', 'Holiday', 'Payslip', 'Setting'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'pos_live' AND tgrelid = format('%I', t)::regclass) THEN
      EXECUTE format('CREATE TRIGGER pos_live AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION pos_live()', t);
    END IF;
  END LOOP;
END $$;
