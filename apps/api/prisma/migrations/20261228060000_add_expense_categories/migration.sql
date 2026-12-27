-- The buttons staff tap when they record an expense (ADR 0032). Old entries
-- keep their typed category and get no link here.
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_weight" INTEGER NOT NULL,
    "needs_staff_name" BOOLEAN NOT NULL DEFAULT false,
    "needs_description" BOOLEAN NOT NULL DEFAULT false,
    "is_hidden" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "expense_categories_name_check"
        CHECK ("name" = BTRIM("name") AND CHAR_LENGTH("name") BETWEEN 1 AND 40)
);

CREATE UNIQUE INDEX "expense_categories_normalized_name_key"
    ON "expense_categories" (LOWER("name"));

CREATE TABLE "expense_ready_amounts" (
    "id" UUID NOT NULL,
    "expense_category_id" UUID NOT NULL,
    "label" TEXT,
    "amount_cents" INTEGER NOT NULL,
    "sort_weight" INTEGER NOT NULL,

    CONSTRAINT "expense_ready_amounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "expense_ready_amounts_amount_cents_check"
        CHECK ("amount_cents" > 0),
    CONSTRAINT "expense_ready_amounts_label_check"
        CHECK ("label" IS NULL OR BTRIM("label") <> '')
);

CREATE INDEX "expense_ready_amounts_expense_category_id_idx"
    ON "expense_ready_amounts"("expense_category_id");

ALTER TABLE "expense_ready_amounts"
    ADD CONSTRAINT "expense_ready_amounts_expense_category_id_fkey"
    FOREIGN KEY ("expense_category_id") REFERENCES "expense_categories"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_movements"
    ADD COLUMN "expense_category_id" UUID,
    ADD COLUMN "expense_category_name_snapshot" TEXT,
    ADD COLUMN "salary_staff_member_id" UUID,
    ADD COLUMN "salary_staff_name_snapshot" TEXT;

ALTER TABLE "cash_movements"
    ADD CONSTRAINT "cash_movements_expense_category_id_fkey"
    FOREIGN KEY ("expense_category_id") REFERENCES "expense_categories"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "cash_movements_salary_staff_member_id_fkey"
    FOREIGN KEY ("salary_staff_member_id") REFERENCES "staff_members"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- No rule here says that every expense needs a category: old entries have none,
-- and the version before this one must still be able to save after a rollback.
ALTER TABLE "cash_movements"
    ADD CONSTRAINT "cash_movements_expense_category_check" CHECK (
        ("expense_category_id" IS NULL OR "kind" = 'EXPENSE')
        AND ("expense_category_id" IS NULL) = ("expense_category_name_snapshot" IS NULL)
    ),
    ADD CONSTRAINT "cash_movements_salary_staff_check" CHECK (
        ("salary_staff_member_id" IS NULL OR "expense_category_id" IS NOT NULL)
        AND ("salary_staff_member_id" IS NULL) = ("salary_staff_name_snapshot" IS NULL)
    );

INSERT INTO "expense_categories"
    ("id", "name", "sort_weight", "needs_staff_name", "needs_description", "updated_at")
VALUES
    (gen_random_uuid(), 'Ice', 1, false, false, CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'Helper pay', 2, false, false, CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'Yakult', 3, false, false, CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'Water', 4, false, false, CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'Transport', 5, false, false, CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'Supplies', 6, false, false, CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'Utilities', 7, false, false, CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'Rent', 8, false, false, CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'Salary', 9, true, false, CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'Other', 10, false, true, CURRENT_TIMESTAMP);
