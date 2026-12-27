-- Postgres cut the original index name at 63 characters, which differs from the
-- shorter name Prisma derives from the schema. Only the name changes.
ALTER INDEX "staff_compensation_adjustments_staff_member_id_effective_date_i"
  RENAME TO "staff_compensation_adjustments_staff_member_id_effective_da_idx";
