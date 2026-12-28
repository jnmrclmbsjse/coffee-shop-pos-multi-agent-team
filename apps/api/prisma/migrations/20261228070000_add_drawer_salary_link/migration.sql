-- Salary taken from the drawer becomes an Advance when the owner confirms it
-- (ADR 0034). Existing Advances get no link.
ALTER TABLE "staff_compensation_adjustments"
    ADD COLUMN "drawer_entry_id" UUID,
    ADD COLUMN "drawer_confirmed_entry_id" UUID;

-- One Advance for one drawer entry, however often it is confirmed.
CREATE UNIQUE INDEX "staff_compensation_adjustments_drawer_entry_id_key"
    ON "staff_compensation_adjustments"("drawer_entry_id");

ALTER TABLE "staff_compensation_adjustments"
    ADD CONSTRAINT "staff_compensation_adjustments_drawer_entry_id_fkey"
    FOREIGN KEY ("drawer_entry_id") REFERENCES "cash_movements"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "staff_compensation_adjustments_drawer_confirmed_entry_id_fkey"
    FOREIGN KEY ("drawer_confirmed_entry_id") REFERENCES "cash_movements"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "staff_compensation_adjustments_drawer_entry_check" CHECK (
        ("drawer_entry_id" IS NULL) = ("drawer_confirmed_entry_id" IS NULL)
        AND ("drawer_entry_id" IS NULL OR "kind" = 'ADVANCE')
    );

-- A correction is a new row, so the unique index alone would let the corrected
-- entry have an Advance of its own. The link must name the first entry.
CREATE FUNCTION "check_drawer_entry_is_first"() RETURNS trigger AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "cash_movements"
        WHERE "id" = NEW."drawer_entry_id"
          AND "amends_cash_movement_id" IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'drawer_entry_id must be the first entry, not a correction'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path FROM CURRENT;

CREATE TRIGGER "staff_compensation_adjustments_drawer_entry_is_first"
    BEFORE INSERT OR UPDATE OF "drawer_entry_id"
    ON "staff_compensation_adjustments"
    FOR EACH ROW EXECUTE FUNCTION "check_drawer_entry_is_first"();

CREATE TYPE "DrawerSalaryAnswer" AS ENUM ('NOT_SALARY', 'KEEP_ADVANCE');

CREATE TABLE "drawer_salary_answers" (
    "cash_movement_id" UUID NOT NULL,
    "answer" "DrawerSalaryAnswer" NOT NULL,
    "answered_by_user_id" UUID NOT NULL,
    "answered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "drawer_salary_answers_pkey" PRIMARY KEY ("cash_movement_id", "answer")
);

ALTER TABLE "drawer_salary_answers"
    ADD CONSTRAINT "drawer_salary_answers_cash_movement_id_fkey"
    FOREIGN KEY ("cash_movement_id") REFERENCES "cash_movements"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "drawer_salary_answers_answered_by_user_id_fkey"
    FOREIGN KEY ("answered_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
