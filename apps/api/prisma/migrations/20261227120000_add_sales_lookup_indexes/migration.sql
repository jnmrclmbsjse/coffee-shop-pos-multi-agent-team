-- Order history finds the lines and the void of every order. Without these it
-- reads both whole tables each time, which grows with the shop's sales.
CREATE INDEX "sales_corrects_sale_id_idx" ON "sales"("corrects_sale_id");
CREATE INDEX "sale_lines_sale_id_idx" ON "sale_lines"("sale_id");
