-- Why cash moved (ADR 0037). Every entry so far is ordinary, and an older
-- version of the app can still save, because the column has a default.
CREATE TYPE "CashMovementPurpose" AS ENUM ('ORDINARY', 'GCASH_SENT', 'GCASH_RECEIVED');

ALTER TABLE "cash_movements"
    ADD COLUMN "purpose" "CashMovementPurpose" NOT NULL DEFAULT 'ORDINARY';

-- A customer who gets GCash pays cash into the drawer, and the other way round.
-- An expense can have neither purpose.
ALTER TABLE "cash_movements"
    ADD CONSTRAINT "cash_movements_purpose_check" CHECK (
        "purpose" = 'ORDINARY'
        OR ("purpose" = 'GCASH_SENT' AND "kind" = 'CASH_IN')
        OR ("purpose" = 'GCASH_RECEIVED' AND "kind" = 'CASH_OUT')
    );

-- No ledger is changed here. A version from before this one cannot read a
-- ledger with this value, so the owner sets it after the release.
ALTER TYPE "JournalSuggestionKind" ADD VALUE 'ONLINE_SALES';
