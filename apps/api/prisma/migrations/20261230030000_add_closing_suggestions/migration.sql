-- A suggestion at the closing count (ADR 0041). Every item starts with it on.
-- It still needs a size, a recipe and an earlier full count.
ALTER TABLE "inventory_items"
    ADD COLUMN "suggest_at_closing" BOOLEAN NOT NULL DEFAULT true;

CREATE TYPE "SuggestionResponse" AS ENUM ('ACCEPTED', 'CHANGED');

-- What staff did with the suggestion, and what it was. NULL: they saw none.
-- An accepted amount can stand without a response: a version of the app from
-- before this one copies only the amount into a correction.
ALTER TABLE "stock_count_lines"
    ADD COLUMN "suggestion_response" "SuggestionResponse",
    ADD COLUMN "suggested_quantity" INTEGER,
    ADD COLUMN "suggested_level" "StockLevel";

ALTER TABLE "stock_count_lines"
    ADD CONSTRAINT "stock_count_lines_suggestion_check" CHECK (
        (
            "suggestion_response" IS NOT NULL
            OR ("suggested_quantity" IS NULL AND "suggested_level" IS NULL)
        )
        AND (
            "suggestion_response" IS NULL
            OR "quantity" IS NOT NULL
            OR "level" IS NOT NULL
        )
        AND ("suggested_quantity" IS NULL OR "suggested_quantity" >= 0)
    );
