-- Identifies the payment attempt that completed a sale, so a retry of that
-- attempt can be told apart from a second collection on another till.
-- Existing completed sales keep NULL.
ALTER TABLE "sales" ADD COLUMN "completion_id" UUID;
