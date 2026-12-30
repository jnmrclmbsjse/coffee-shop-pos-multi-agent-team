-- Extra and fewer coffee shots (ADR 0039). Every item starts without a shot
-- amount and every line without a change, which keeps both as they are.
ALTER TABLE "inventory_items"
    ADD COLUMN "shot_parts" INTEGER;

-- Parts are 240 to a gram, so 24 is 0.1 g and 24,000 is 100 g.
ALTER TABLE "inventory_items"
    ADD CONSTRAINT "inventory_items_shot_parts_check" CHECK (
        "shot_parts" IS NULL
        OR (
            "shot_parts" BETWEEN 24 AND 24000
            AND "shot_parts" % 24 = 0
            AND "base_unit" IS NOT NULL
            AND "base_unit" IN ('ML', 'G')
        )
    );

ALTER TABLE "sale_lines"
    ADD COLUMN "takes_shots" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "shot_change" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "sale_lines"
    ADD CONSTRAINT "sale_lines_shot_change_check" CHECK (
        "shot_change" BETWEEN -1 AND 2
        AND ("takes_shots" OR "shot_change" = 0)
    );
