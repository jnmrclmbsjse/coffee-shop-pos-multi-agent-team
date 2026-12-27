-- Identifies one save of a stock count or movement, so a retry whose first
-- response was lost returns the stored record instead of saving it again.
-- Existing rows, and pages loaded before this release, keep NULL.
ALTER TABLE "stock_counts" ADD COLUMN "client_generated_id" UUID;
ALTER TABLE "stock_movements" ADD COLUMN "client_generated_id" UUID;

CREATE UNIQUE INDEX "stock_counts_client_generated_id_key" ON "stock_counts"("client_generated_id");
CREATE UNIQUE INDEX "stock_movements_client_generated_id_key" ON "stock_movements"("client_generated_id");
