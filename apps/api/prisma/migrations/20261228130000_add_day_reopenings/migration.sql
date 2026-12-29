-- A closed day can be reopened and closed again. Each closing keeps its own row
-- and gets a number within its day. Existing rows, and a server from before this
-- release, use 1, so such a server cannot store a second closing for a day.
ALTER TABLE "day_closings" ADD COLUMN "closing_number" INTEGER NOT NULL DEFAULT 1;

CREATE UNIQUE INDEX "day_closings_trading_day_id_closing_number_key"
    ON "day_closings"("trading_day_id", "closing_number");
DROP INDEX "day_closings_trading_day_id_key";

-- Who reopened a day, when and why. The unique index on the closing allows one
-- reopening for each closing.
CREATE TABLE "day_reopenings" (
    "id" UUID NOT NULL,
    "trading_day_id" UUID NOT NULL,
    "day_closing_id" UUID NOT NULL,
    "reopened_by_user_id" UUID NOT NULL,
    "reopened_by_name_snapshot" TEXT NOT NULL,
    "reason" VARCHAR(255) NOT NULL,
    "reopened_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "day_reopenings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "day_reopenings_reason_not_blank" CHECK (BTRIM("reason") <> '')
);

CREATE UNIQUE INDEX "day_reopenings_day_closing_id_key"
    ON "day_reopenings"("day_closing_id");
CREATE INDEX "day_reopenings_trading_day_id_idx"
    ON "day_reopenings"("trading_day_id");

ALTER TABLE "day_reopenings"
    ADD CONSTRAINT "day_reopenings_trading_day_id_fkey"
    FOREIGN KEY ("trading_day_id") REFERENCES "trading_days"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "day_reopenings_day_closing_id_fkey"
    FOREIGN KEY ("day_closing_id") REFERENCES "day_closings"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "day_reopenings_reopened_by_user_id_fkey"
    FOREIGN KEY ("reopened_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- A reopening is a permanent record, and so is the closing it reopened.
CREATE FUNCTION "refuse_permanent_record_change"() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'A row of % is permanent and cannot be changed or deleted', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

-- The closing itself, its lines and its cash count. A line can also not be added
-- to such a closing, or moved to it from another one.
CREATE FUNCTION "refuse_reopened_closing_change"() RETURNS TRIGGER AS $$
DECLARE
    closing_ids UUID[];
BEGIN
    IF TG_TABLE_NAME = 'day_closings' THEN
        closing_ids := ARRAY[OLD."id"];
    ELSIF TG_TABLE_NAME = 'cash_counts' THEN
        closing_ids := ARRAY(
            SELECT "id" FROM "day_closings" WHERE "cash_count_id" = OLD."id"
        );
    ELSIF TG_OP = 'INSERT' THEN
        closing_ids := ARRAY[NEW."day_closing_id"];
    ELSIF TG_OP = 'UPDATE' THEN
        closing_ids := ARRAY[OLD."day_closing_id", NEW."day_closing_id"];
    ELSE
        closing_ids := ARRAY[OLD."day_closing_id"];
    END IF;
    IF EXISTS (
        SELECT 1 FROM "day_reopenings" WHERE "day_closing_id" = ANY (closing_ids)
    ) THEN
        RAISE EXCEPTION 'The closing record of a reopened day cannot be changed or deleted';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "refuse_reopened_closing_truncate"() RETURNS TRIGGER AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "day_reopenings") THEN
        RAISE EXCEPTION 'The closing record of a reopened day cannot be changed or deleted';
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "day_reopenings_permanent"
    BEFORE UPDATE OR DELETE ON "day_reopenings"
    FOR EACH ROW EXECUTE FUNCTION "refuse_permanent_record_change"();
CREATE TRIGGER "day_reopenings_no_truncate"
    BEFORE TRUNCATE ON "day_reopenings"
    FOR EACH STATEMENT EXECUTE FUNCTION "refuse_permanent_record_change"();
CREATE TRIGGER "day_closings_kept_after_reopening"
    BEFORE UPDATE OR DELETE ON "day_closings"
    FOR EACH ROW EXECUTE FUNCTION "refuse_reopened_closing_change"();
CREATE TRIGGER "day_closing_lines_kept_after_reopening"
    BEFORE INSERT OR UPDATE OR DELETE ON "day_closing_lines"
    FOR EACH ROW EXECUTE FUNCTION "refuse_reopened_closing_change"();
CREATE TRIGGER "cash_counts_kept_after_reopening"
    BEFORE UPDATE OR DELETE ON "cash_counts"
    FOR EACH ROW EXECUTE FUNCTION "refuse_reopened_closing_change"();
-- Emptying the other two tables also empties "day_reopenings", which refuses it.
CREATE TRIGGER "day_closing_lines_no_truncate_after_reopening"
    BEFORE TRUNCATE ON "day_closing_lines"
    FOR EACH STATEMENT EXECUTE FUNCTION "refuse_reopened_closing_truncate"();
