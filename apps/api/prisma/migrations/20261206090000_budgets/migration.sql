-- CreateEnum
CREATE TYPE "ledger_kind" AS ENUM ('allocation', 'top_up', 'reserve', 'release_reservation', 'commit', 'refund', 'adjustment');

-- AlterTable
ALTER TABLE "booking_items" ADD COLUMN     "budget_id" UUID;

-- AlterTable
ALTER TABLE "booking_requests" ADD COLUMN     "funding_group_id" UUID;

-- CreateTable
CREATE TABLE "budgets" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budget_ledger" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "budget_id" UUID NOT NULL,
    "booking_item_id" UUID,
    "kind" "ledger_kind" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "created_by_id" UUID,
    "actor_kind" "actor_kind" NOT NULL,
    "memo" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "budget_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "budgets_org_id_id_key" ON "budgets"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "budgets_org_id_group_id_period_start_key" ON "budgets"("org_id", "group_id", "period_start");

-- CreateIndex
CREATE INDEX "budget_ledger_org_id_budget_id_created_at_idx" ON "budget_ledger"("org_id", "budget_id", "created_at");

-- CreateIndex
CREATE INDEX "budget_ledger_org_id_booking_item_id_idx" ON "budget_ledger"("org_id", "booking_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "budget_ledger_org_id_id_key" ON "budget_ledger"("org_id", "id");

-- CreateIndex
CREATE INDEX "booking_items_org_id_budget_id_idx" ON "booking_items"("org_id", "budget_id");

-- AddForeignKey
ALTER TABLE "booking_requests" ADD CONSTRAINT "booking_requests_org_id_funding_group_id_fkey" FOREIGN KEY ("org_id", "funding_group_id") REFERENCES "groups"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_org_id_budget_id_fkey" FOREIGN KEY ("org_id", "budget_id") REFERENCES "budgets"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_org_id_group_id_fkey" FOREIGN KEY ("org_id", "group_id") REFERENCES "groups"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "budget_ledger" ADD CONSTRAINT "budget_ledger_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "budget_ledger" ADD CONSTRAINT "budget_ledger_org_id_budget_id_fkey" FOREIGN KEY ("org_id", "budget_id") REFERENCES "budgets"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "budget_ledger" ADD CONSTRAINT "budget_ledger_org_id_booking_item_id_fkey" FOREIGN KEY ("org_id", "booking_item_id") REFERENCES "booking_items"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "budget_ledger" ADD CONSTRAINT "budget_ledger_org_id_created_by_id_fkey" FOREIGN KEY ("org_id", "created_by_id") REFERENCES "users"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ---------------------------------------------------------------- hand-written (ADR-0008, ADR-0018)

ALTER TABLE "budgets" ADD CONSTRAINT "budgets_period_order"
  CHECK ("period_end" > "period_start");

-- Amounts are positive; only an adjustment is signed (and never zero).
ALTER TABLE "budget_ledger" ADD CONSTRAINT "budget_ledger_amount_sign"
  CHECK (CASE WHEN "kind" = 'adjustment' THEN "amount_minor" <> 0 ELSE "amount_minor" > 0 END);
-- Booking movements name their item; allocations and adjustments never do.
ALTER TABLE "budget_ledger" ADD CONSTRAINT "budget_ledger_item_matches_kind"
  CHECK (CASE
    WHEN "kind" IN ('reserve', 'release_reservation', 'commit', 'refund') THEN "booking_item_id" IS NOT NULL
    WHEN "kind" IN ('allocation', 'adjustment') THEN "booking_item_id" IS NULL
    ELSE TRUE
  END);
-- A person's money decision says why.
ALTER TABLE "budget_ledger" ADD CONSTRAINT "budget_ledger_memo_required"
  CHECK ("kind" NOT IN ('top_up', 'adjustment') OR btrim("memo") <> '');
-- One allocation per budget (ADR-0018 §6); later money comes as top-ups or adjustments.
CREATE UNIQUE INDEX "budget_ledger_one_allocation"
  ON "budget_ledger" ("org_id", "budget_id") WHERE "kind" = 'allocation';

-- A priced item that is charged has a budget; a free one never has.
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_budget_only_if_priced"
  CHECK ("budget_id" IS NULL OR "price_minor" > 0);

-- Balances are derived, never stored (ADR-0008). available may go below zero while
-- over-budget items wait for approval.
CREATE VIEW "budget_balances" AS
SELECT
  b."org_id",
  b."id" AS "budget_id",
  b."group_id",
  b."period_start",
  b."period_end",
  COALESCE(SUM(l."amount_minor") FILTER (WHERE l."kind" IN ('allocation', 'top_up', 'adjustment')), 0)::bigint AS "allocated_minor",
  (COALESCE(SUM(l."amount_minor") FILTER (WHERE l."kind" = 'reserve'), 0)
   - COALESCE(SUM(l."amount_minor") FILTER (WHERE l."kind" = 'release_reservation'), 0))::bigint AS "reserved_minor",
  (COALESCE(SUM(l."amount_minor") FILTER (WHERE l."kind" = 'commit'), 0)
   - COALESCE(SUM(l."amount_minor") FILTER (WHERE l."kind" = 'refund'), 0))::bigint AS "committed_minor"
FROM "budgets" b
LEFT JOIN "budget_ledger" l ON l."org_id" = b."org_id" AND l."budget_id" = b."id"
GROUP BY b."org_id", b."id", b."group_id", b."period_start", b."period_end";

-- The ledger is append-only for the runtime role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wb_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON "budget_ledger" FROM wb_app;
    GRANT SELECT ON "budget_balances" TO wb_app;
  END IF;
END $$;
