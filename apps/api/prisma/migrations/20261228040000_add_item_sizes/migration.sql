-- What a full one and an unopened pack hold, so that the counter and the storage
-- can be added up. Every column is empty or off, which keeps items as they are.
CREATE TYPE "StockBaseUnit" AS ENUM ('PIECE', 'ML', 'G');

ALTER TABLE "inventory_items"
    ADD COLUMN "base_unit" "StockBaseUnit",
    ADD COLUMN "full_size" INTEGER,
    ADD COLUMN "pack_name" TEXT,
    ADD COLUMN "pack_size" INTEGER,
    ADD COLUMN "storage_by_pack" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "open_one_measured" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "buy_when_storage_below" INTEGER;

ALTER TABLE "inventory_items"
    ADD CONSTRAINT "inventory_items_size_range_check" CHECK (
        ("full_size" IS NULL OR "full_size" BETWEEN 1 AND 1000000)
        AND ("pack_size" IS NULL OR "pack_size" BETWEEN 1 AND 1000000)
        AND (
            "buy_when_storage_below" IS NULL
            OR "buy_when_storage_below" BETWEEN 1 AND 1000000
        )
    ),
    ADD CONSTRAINT "inventory_items_size_unit_check" CHECK (
        "base_unit" IS NOT NULL
        OR ("full_size" IS NULL AND "pack_size" IS NULL)
    ),
    ADD CONSTRAINT "inventory_items_pack_check" CHECK (
        ("pack_name" IS NULL) = ("pack_size" IS NULL)
        AND (
            "pack_name" IS NULL
            OR (
                btrim("pack_name") <> ''
                AND char_length("pack_name") <= 30
            )
        )
        AND (NOT "storage_by_pack" OR "pack_size" IS NOT NULL)
    ),
    ADD CONSTRAINT "inventory_items_open_one_check" CHECK (
        NOT "open_one_measured" OR "full_size" IS NOT NULL
    );
