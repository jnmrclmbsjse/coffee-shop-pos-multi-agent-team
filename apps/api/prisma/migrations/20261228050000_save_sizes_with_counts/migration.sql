-- How a line was counted, and the sizes at that time, so that a later change of
-- a size never changes the total of a past day. Lines from before this stay NULL
-- and are read one by one, as they are today.
ALTER TABLE "stock_count_lines"
    ADD COLUMN "open_level" "StockLevel",
    ADD COLUMN "storage_by_pack" BOOLEAN,
    ADD COLUMN "open_one_measured" BOOLEAN,
    ADD COLUMN "base_unit" "StockBaseUnit",
    ADD COLUMN "full_size" INTEGER,
    ADD COLUMN "pack_name" TEXT,
    ADD COLUMN "pack_size" INTEGER,
    ADD COLUMN "accepted_counter_parts" BIGINT,
    ADD COLUMN "accepted_full_size" INTEGER;

-- Part of a pack is now also right for a counted item, when its storage was
-- counted by pack. IS TRUE, because a CHECK accepts NULL.
ALTER TABLE "stock_count_lines"
    DROP CONSTRAINT "stock_count_lines_storage_quarters_check";
ALTER TABLE "stock_count_lines"
    ADD CONSTRAINT "stock_count_lines_storage_quarters_check" CHECK (
        "storage_quarters" IS NULL
        OR (
            "storage_quarters" >= 0
            AND (
                "quantity" IS NULL
                OR "storage_quarters" % 4 = 0
                OR "storage_by_pack" IS TRUE
            )
        )
    ),
    ADD CONSTRAINT "stock_count_lines_open_level_check" CHECK (
        "open_level" IS NULL
        OR ("quantity" IS NOT NULL AND "open_one_measured" IS TRUE)
    ),
    ADD CONSTRAINT "stock_count_lines_sizes_check" CHECK (
        ("storage_by_pack" IS NULL) = ("open_one_measured" IS NULL)
        AND (
            "storage_by_pack" IS NOT NULL
            OR (
                "base_unit" IS NULL
                AND "full_size" IS NULL
                AND "pack_name" IS NULL
                AND "pack_size" IS NULL
            )
        )
        AND ("full_size" IS NULL OR "full_size" BETWEEN 1 AND 1000000)
        AND ("pack_size" IS NULL OR "pack_size" BETWEEN 1 AND 1000000)
        AND ("pack_name" IS NULL) = ("pack_size" IS NULL)
    ),
    -- The largest whole number that stays exact in the app.
    ADD CONSTRAINT "stock_count_lines_accepted_check" CHECK (
        ("accepted_counter_parts" IS NULL) = ("accepted_full_size" IS NULL)
        AND (
            "accepted_counter_parts" IS NULL
            OR (
                "accepted_counter_parts" BETWEEN 0 AND 9007199254740991
                AND "accepted_full_size" BETWEEN 1 AND 1000000
                AND ("quantity" IS NOT NULL OR "level" IS NOT NULL)
            )
        )
    );

-- NULL: the quantity is in the unit of the item, one by one, as before.
ALTER TABLE "stock_movements" ADD COLUMN "base_unit" "StockBaseUnit";
