-- What one drink of each size uses. Rows are only added, so an earlier day keeps
-- the recipe it had.

CREATE TYPE "RecipeUse" AS ENUM ('AMOUNT', 'NOT_USED', 'AMOUNT_MISSING');

CREATE TABLE "recipe_saves" (
    "id" UUID NOT NULL,
    "client_generated_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "starts_on" DATE NOT NULL,
    "saved_by_user_id" UUID NOT NULL,
    "saved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "recipe_saves_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "recipe_versions" (
    "id" UUID NOT NULL,
    "recipe_save_id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    CONSTRAINT "recipe_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "recipe_lines" (
    "id" UUID NOT NULL,
    "recipe_version_id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "use" "RecipeUse" NOT NULL,
    "amount_parts" INTEGER,
    "base_unit" "StockBaseUnit",
    CONSTRAINT "recipe_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "recipe_saves_client_generated_id_key" ON "recipe_saves"("client_generated_id");

CREATE UNIQUE INDEX "recipe_saves_product_id_number_key" ON "recipe_saves"("product_id", "number");

CREATE INDEX "recipe_versions_product_variant_id_idx" ON "recipe_versions"("product_variant_id");

CREATE UNIQUE INDEX "recipe_versions_recipe_save_id_product_variant_id_key" ON "recipe_versions"("recipe_save_id", "product_variant_id");

CREATE INDEX "recipe_lines_inventory_item_id_idx" ON "recipe_lines"("inventory_item_id");

CREATE UNIQUE INDEX "recipe_lines_recipe_version_id_inventory_item_id_key" ON "recipe_lines"("recipe_version_id", "inventory_item_id");

ALTER TABLE "recipe_saves" ADD CONSTRAINT "recipe_saves_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "recipe_saves" ADD CONSTRAINT "recipe_saves_saved_by_user_id_fkey" FOREIGN KEY ("saved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "recipe_versions" ADD CONSTRAINT "recipe_versions_recipe_save_id_fkey" FOREIGN KEY ("recipe_save_id") REFERENCES "recipe_saves"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "recipe_versions" ADD CONSTRAINT "recipe_versions_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_recipe_version_id_fkey" FOREIGN KEY ("recipe_version_id") REFERENCES "recipe_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "recipe_saves"
    ADD CONSTRAINT "recipe_saves_number_check" CHECK ("number" >= 1);

-- Amounts are whole 240ths of a unit, so a tenth of a unit is 24.
ALTER TABLE "recipe_lines"
    ADD CONSTRAINT "recipe_lines_amount_check" CHECK (
        ("use" = 'AMOUNT') = ("amount_parts" IS NOT NULL)
        AND ("use" = 'AMOUNT') = ("base_unit" IS NOT NULL)
        AND (
            "amount_parts" IS NULL
            OR (
                "amount_parts" BETWEEN 24 AND 240000000
                AND "amount_parts" % 24 = 0
            )
        )
    );
