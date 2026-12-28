-- The first answers for which staff were shown the expected number, when they
-- count everything again after a day was opened again. The answers for the first
-- closing count stay in "shown_expected_amounts".
CREATE TABLE "shown_count_again_amounts" (
    "id" UUID NOT NULL,
    "day_reopening_id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "storage_quarters" INTEGER NOT NULL,
    "expected_quantity" INTEGER NOT NULL,
    "shown_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shown_count_again_amounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shown_count_again_amounts_answers_check" CHECK (
        "quantity" >= 0 AND "storage_quarters" >= 0 AND "storage_quarters" % 4 = 0
    )
);

CREATE UNIQUE INDEX "shown_count_again_amounts_day_reopening_id_inventory_item_i_key" ON "shown_count_again_amounts"("day_reopening_id", "inventory_item_id");

ALTER TABLE "shown_count_again_amounts" ADD CONSTRAINT "shown_count_again_amounts_day_reopening_id_fkey" FOREIGN KEY ("day_reopening_id") REFERENCES "day_reopenings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "shown_count_again_amounts" ADD CONSTRAINT "shown_count_again_amounts_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
