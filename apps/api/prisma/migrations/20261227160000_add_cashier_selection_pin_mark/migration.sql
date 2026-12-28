-- Records which PIN a cashier was chosen with, so replacing the PIN ends the
-- choice. Existing selections keep NULL and stand until the account changes.
ALTER TABLE "cashier_selections" ADD COLUMN "pin_mark" TEXT;
