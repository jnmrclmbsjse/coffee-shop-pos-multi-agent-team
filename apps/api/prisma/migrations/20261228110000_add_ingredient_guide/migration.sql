-- What should have been left of each ingredient on a closed day, beside what staff
-- counted (ADR 0038). Rows are only added, so a later change of a recipe or a size
-- never changes an earlier day.

CREATE TYPE "NoGuideReason" AS ENUM ('SIZE_MISSING', 'NOT_IN_RECIPE', 'NO_STARTING_POINT', 'AMOUNT_MISSING', 'UNIT_CHANGED', 'MOVEMENT_UNIT', 'AMOUNT_TOO_LARGE');

-- False for every day that is closed already, true for each later one. The app does
-- not set it, so a closing without saved figures cannot pass unseen.
ALTER TABLE "day_closings"
    ADD COLUMN "keeps_ingredient_guide" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "day_closings"
    ALTER COLUMN "keeps_ingredient_guide" SET DEFAULT true;

CREATE TABLE "ingredient_guides" (
    "id" UUID NOT NULL,
    "day_closing_id" UUID NOT NULL,
    "location_id" UUID,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ingredient_guides_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ingredient_guide_lines" (
    "id" UUID NOT NULL,
    "ingredient_guide_id" UUID NOT NULL,
    "phase" "StockCountPhase" NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "item_name_snapshot" TEXT NOT NULL,
    "stock_count_line_id" UUID,
    "unit" TEXT NOT NULL,
    "base_unit" "StockBaseUnit",
    "full_size" INTEGER,
    "pack_name" TEXT,
    "pack_size" INTEGER,
    "storage_by_pack" BOOLEAN NOT NULL,
    "starting_parts" BIGINT,
    "started_on" DATE,
    "new_stock_parts" BIGINT,
    "wastage_parts" BIGINT,
    "used_parts" BIGINT,
    "expected_parts" BIGINT,
    "no_number_reason" "NoGuideReason",
    "drinks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "suggested_quantity" INTEGER,
    "suggested_level" "StockLevel",
    "suggested_storage_quarters" INTEGER,
    "counted_parts" BIGINT,
    "is_gap" BOOLEAN,
    "carried_counter_parts" BIGINT,

    CONSTRAINT "ingredient_guide_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ingredient_guides_day_closing_id_key" ON "ingredient_guides"("day_closing_id");

CREATE INDEX "ingredient_guide_lines_inventory_item_id_idx" ON "ingredient_guide_lines"("inventory_item_id");

CREATE INDEX "ingredient_guide_lines_stock_count_line_id_idx" ON "ingredient_guide_lines"("stock_count_line_id");

CREATE UNIQUE INDEX "ingredient_guide_lines_ingredient_guide_id_phase_inventory__key" ON "ingredient_guide_lines"("ingredient_guide_id", "phase", "inventory_item_id");

ALTER TABLE "ingredient_guides" ADD CONSTRAINT "ingredient_guides_day_closing_id_fkey" FOREIGN KEY ("day_closing_id") REFERENCES "day_closings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ingredient_guides" ADD CONSTRAINT "ingredient_guides_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ingredient_guide_lines" ADD CONSTRAINT "ingredient_guide_lines_ingredient_guide_id_fkey" FOREIGN KEY ("ingredient_guide_id") REFERENCES "ingredient_guides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ingredient_guide_lines" ADD CONSTRAINT "ingredient_guide_lines_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ingredient_guide_lines" ADD CONSTRAINT "ingredient_guide_lines_stock_count_line_id_fkey" FOREIGN KEY ("stock_count_line_id") REFERENCES "stock_count_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ingredient_guide_lines"
    ADD CONSTRAINT "ingredient_guide_lines_expected_check" CHECK (
        ("expected_parts" IS NULL) = ("no_number_reason" IS NOT NULL)
        AND ("expected_parts" IS NULL) = ("starting_parts" IS NULL)
        AND ("expected_parts" IS NULL) = ("started_on" IS NULL)
        AND ("expected_parts" IS NULL) = ("new_stock_parts" IS NULL)
        AND ("expected_parts" IS NULL) = ("wastage_parts" IS NULL)
        AND ("expected_parts" IS NULL) = ("used_parts" IS NULL)
        AND ("expected_parts" IS NULL) = ("suggested_storage_quarters" IS NULL)
        -- Below zero is right: more was used than there was.
        AND (
            "expected_parts" IS NULL
            OR "expected_parts" = "starting_parts" + "new_stock_parts" - "wastage_parts" - "used_parts"
        )
    ),
    ADD CONSTRAINT "ingredient_guide_lines_amounts_check" CHECK (
        ("starting_parts" IS NULL OR "starting_parts" >= 0)
        AND ("new_stock_parts" IS NULL OR "new_stock_parts" >= 0)
        AND ("wastage_parts" IS NULL OR "wastage_parts" >= 0)
        AND ("used_parts" IS NULL OR "used_parts" >= 0)
        AND ("suggested_quantity" IS NULL OR "suggested_quantity" >= 0)
        AND ("suggested_storage_quarters" IS NULL OR "suggested_storage_quarters" >= 0)
        AND (
            "counted_parts" IS NULL
            OR ("counted_parts" >= 0 AND "stock_count_line_id" IS NOT NULL)
        )
    ),
    ADD CONSTRAINT "ingredient_guide_lines_gap_check" CHECK (
        ("is_gap" IS NOT NULL) = ("expected_parts" IS NOT NULL AND "counted_parts" IS NOT NULL)
        -- After a gap the next day starts from the answer of staff.
        AND ("carried_counter_parts" IS NOT NULL) = ("is_gap" IS NOT DISTINCT FROM false)
    ),
    ADD CONSTRAINT "ingredient_guide_lines_sizes_check" CHECK (
        ("full_size" IS NULL OR "full_size" BETWEEN 1 AND 1000000)
        AND ("pack_size" IS NULL OR "pack_size" BETWEEN 1 AND 1000000)
        AND ("pack_name" IS NULL) = ("pack_size" IS NULL)
        AND ("expected_parts" IS NULL OR ("base_unit" IS NOT NULL AND "full_size" IS NOT NULL))
    ),
    -- An opening line is there only for a morning that could be compared.
    ADD CONSTRAINT "ingredient_guide_lines_opening_check" CHECK (
        "phase" = 'CLOSE' OR "is_gap" IS NOT NULL
    );
