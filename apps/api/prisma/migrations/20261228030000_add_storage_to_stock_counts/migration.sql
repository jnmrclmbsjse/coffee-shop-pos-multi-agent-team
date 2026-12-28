-- Storage is counted in quarters of a unit, as whole numbers, so a part-used
-- pack is exact. NULL means "not counted", which is not zero.
ALTER TABLE "stock_count_lines" ADD COLUMN "storage_quarters" INTEGER;

-- Items counted by number are counted in whole pieces in both places.
ALTER TABLE "stock_count_lines"
    ADD CONSTRAINT "stock_count_lines_storage_quarters_check" CHECK (
        "storage_quarters" IS NULL
        OR (
            "storage_quarters" >= 0
            AND ("quantity" IS NULL OR "storage_quarters" % 4 = 0)
        )
    );

-- Staff can answer storage before the counter, so a line may now hold storage
-- alone. A line with no answer at all is still refused.
ALTER TABLE "stock_count_lines" DROP CONSTRAINT "stock_count_lines_value_check";
ALTER TABLE "stock_count_lines"
    ADD CONSTRAINT "stock_count_lines_value_check" CHECK (
        (
            ("quantity" IS NOT NULL AND "level" IS NULL)
            OR ("quantity" IS NULL AND "level" IS NOT NULL)
            OR (
                "quantity" IS NULL
                AND "level" IS NULL
                AND "storage_quarters" IS NOT NULL
            )
        )
        AND ("quantity" IS NULL OR "quantity" >= 0)
    );

-- Sales and deliveries up to this time are already in the count. The default
-- keeps an earlier version of the app able to save counts.
ALTER TABLE "stock_counts"
    ADD COLUMN "cut_off_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- A correction has the time of the first count in its chain.
WITH RECURSIVE chain AS (
    SELECT "id", "recorded_at" AS "cut_off_at"
    FROM "stock_counts"
    WHERE "corrects_stock_count_id" IS NULL
    UNION ALL
    SELECT correction."id", chain."cut_off_at"
    FROM "stock_counts" AS correction
    INNER JOIN chain ON correction."corrects_stock_count_id" = chain."id"
)
UPDATE "stock_counts" AS stored
SET "cut_off_at" = chain."cut_off_at"
FROM chain
WHERE stored."id" = chain."id";
