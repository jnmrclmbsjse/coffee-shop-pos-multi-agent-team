-- Who gave an old expense its category, and when (ADR 0040). Every entry starts
-- without both. An entry that has them can be sorted again. An entry that staff
-- saved with a button never gets them.
ALTER TABLE "cash_movements"
    ADD COLUMN "category_added_at" TIMESTAMP(3),
    ADD COLUMN "category_added_by_user_id" UUID;

ALTER TABLE "cash_movements"
    ADD CONSTRAINT "cash_movements_category_added_by_user_id_fkey"
    FOREIGN KEY ("category_added_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Only staff name a person, on the POS, so a sorted entry never has one.
ALTER TABLE "cash_movements"
    ADD CONSTRAINT "cash_movements_category_added_check" CHECK (
        ("category_added_at" IS NULL) = ("category_added_by_user_id" IS NULL)
        AND (
            "category_added_at" IS NULL
            OR (
                "expense_category_id" IS NOT NULL
                AND "salary_staff_member_id" IS NULL
            )
        )
    );
