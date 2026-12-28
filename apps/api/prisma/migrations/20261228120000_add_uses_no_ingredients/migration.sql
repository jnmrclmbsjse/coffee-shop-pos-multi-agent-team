-- "This product uses no ingredients" (ADR 0038). Part of a recipe save, so it
-- starts on a business day and earlier days keep what was valid then.
ALTER TABLE "recipe_saves"
  ADD COLUMN "uses_no_ingredients" BOOLEAN NOT NULL DEFAULT false;
