-- The owed change that went back with a void (ADR 0025). The order itself only
-- says when its change was settled, not whether that was before the void or with
-- it. Older voids keep null, which means that it is not known.
ALTER TABLE "sales"
  ADD COLUMN "change_returned_cents" INTEGER;
