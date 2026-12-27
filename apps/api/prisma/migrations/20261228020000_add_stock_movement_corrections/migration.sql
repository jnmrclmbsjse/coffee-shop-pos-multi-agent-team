-- A correction is a new row that replaces the values of the row it names. The
-- unique index allows one correction per row, so corrections form a chain.
ALTER TABLE "stock_movements" ADD COLUMN "corrects_stock_movement_id" UUID;

CREATE UNIQUE INDEX "stock_movements_corrects_stock_movement_id_key"
    ON "stock_movements"("corrects_stock_movement_id");

ALTER TABLE "stock_movements"
    ADD CONSTRAINT "stock_movements_corrects_stock_movement_id_fkey"
    FOREIGN KEY ("corrects_stock_movement_id") REFERENCES "stock_movements"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
