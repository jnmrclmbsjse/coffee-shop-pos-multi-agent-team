-- Why a cup or lid count differs from what should be there (ADR 0035).
CREATE TYPE "StockGapReason" AS ENUM ('DAMAGED', 'SPILLED_OR_REMADE', 'EXTRA_GIVEN', 'USED_BY_STAFF', 'ORDER_CHANGED', 'DELIVERY_NOT_RECORDED', 'DRINK_NOT_MADE', 'EARLIER_COUNT_WRONG', 'UNKNOWN', 'OTHER');

-- All empty for older counts, and for a count from an earlier app version.
ALTER TABLE "stock_count_lines"
    ADD COLUMN "expected_quantity" INTEGER,
    ADD COLUMN "first_total_quantity" INTEGER,
    ADD COLUMN "gap_reason" "StockGapReason",
    ADD COLUMN "gap_reason_notes" TEXT;

-- An expected number belongs to a line with both places counted. It can be
-- below zero: that shows that something is wrong with the records.
ALTER TABLE "stock_count_lines"
    ADD CONSTRAINT "stock_count_lines_expected_quantity_check" CHECK (
        "expected_quantity" IS NULL
        OR ("quantity" IS NOT NULL AND "storage_quarters" IS NOT NULL)
    ),
    ADD CONSTRAINT "stock_count_lines_first_total_quantity_check" CHECK (
        "first_total_quantity" IS NULL OR "first_total_quantity" >= 0
    ),
    -- A reason explains a gap, so there must be one. Packs are not pieces, so the
    -- app alone checks a line with storage in packs.
    ADD CONSTRAINT "stock_count_lines_gap_reason_check" CHECK (
        "gap_reason" IS NULL
        OR (
            "expected_quantity" IS NOT NULL
            AND (
                "storage_by_pack" IS TRUE
                OR "quantity"::BIGINT * 4 + "storage_quarters" <> "expected_quantity"::BIGINT * 4
            )
        )
    ),
    ADD CONSTRAINT "stock_count_lines_gap_reason_notes_check" CHECK (
        (
            "gap_reason_notes" IS NULL
            AND "gap_reason" IS DISTINCT FROM 'OTHER'
        )
        OR (
            "gap_reason_notes" IS NOT NULL
            AND "gap_reason" IS NOT NULL
            AND btrim("gap_reason_notes") <> ''
            AND char_length("gap_reason_notes") <= 500
        )
    );

-- The first answers for which staff were shown the expected number.
CREATE TABLE "shown_expected_amounts" (
    "id" UUID NOT NULL,
    "trading_day_id" UUID NOT NULL,
    "phase" "StockCountPhase" NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "storage_quarters" INTEGER NOT NULL,
    "expected_quantity" INTEGER NOT NULL,
    "shown_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shown_expected_amounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shown_expected_amounts_answers_check" CHECK (
        "quantity" >= 0 AND "storage_quarters" >= 0 AND "storage_quarters" % 4 = 0
    )
);

CREATE UNIQUE INDEX "shown_expected_amounts_trading_day_id_phase_inventory_item__key" ON "shown_expected_amounts"("trading_day_id", "phase", "inventory_item_id");

ALTER TABLE "shown_expected_amounts" ADD CONSTRAINT "shown_expected_amounts_trading_day_id_fkey" FOREIGN KEY ("trading_day_id") REFERENCES "trading_days"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "shown_expected_amounts" ADD CONSTRAINT "shown_expected_amounts_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
