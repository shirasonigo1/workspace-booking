-- CreateEnum
CREATE TYPE "approval_trigger" AS ENUM ('always', 'cost_over');

-- CreateEnum
CREATE TYPE "approval_status" AS ENUM ('pending', 'approved', 'rejected', 'expired', 'cancelled');

-- AlterTable
-- Hand-edited: existing rows get their own key, then the column becomes NOT NULL.
ALTER TABLE "booking_items" ADD COLUMN "slot_key" UUID;
UPDATE "booking_items" SET "slot_key" = "id";
ALTER TABLE "booking_items" ALTER COLUMN "slot_key" SET NOT NULL;

-- CreateTable
CREATE TABLE "approval_rules" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "resource_type_id" UUID,
    "location_id" UUID,
    "resource_id" UUID,
    "trigger" "approval_trigger" NOT NULL,
    "threshold_minor" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "approval_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_tasks" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "booking_item_id" UUID NOT NULL,
    "status" "approval_status" NOT NULL DEFAULT 'pending',
    "reasons" JSONB NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "approval_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "approval_rules_org_id_id_key" ON "approval_rules"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_rules_org_id_name_key" ON "approval_rules"("org_id", "name");

-- CreateIndex
CREATE INDEX "approval_tasks_org_id_status_created_at_idx" ON "approval_tasks"("org_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "approval_tasks_org_id_id_key" ON "approval_tasks"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_tasks_org_id_booking_item_id_key" ON "approval_tasks"("org_id", "booking_item_id");

-- AddForeignKey
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_org_id_resource_type_id_fkey" FOREIGN KEY ("org_id", "resource_type_id") REFERENCES "resource_types"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_org_id_location_id_fkey" FOREIGN KEY ("org_id", "location_id") REFERENCES "locations"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_org_id_resource_id_fkey" FOREIGN KEY ("org_id", "resource_id") REFERENCES "resources"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_tasks" ADD CONSTRAINT "approval_tasks_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_tasks" ADD CONSTRAINT "approval_tasks_org_id_booking_item_id_fkey" FOREIGN KEY ("org_id", "booking_item_id") REFERENCES "booking_items"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_tasks" ADD CONSTRAINT "approval_tasks_org_id_decided_by_id_fkey" FOREIGN KEY ("org_id", "decided_by_id") REFERENCES "users"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ---------------------------------------------------------------- hand-written (ADR-0017)

-- An item and its pending change share a slot_key, so only they may overlap each other.
ALTER TABLE "booking_items" DROP CONSTRAINT "booking_items_no_overlap";
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_no_overlap"
  EXCLUDE USING gist (
    "org_id" WITH =,
    "resource_id" WITH =,
    tstzrange("starts_at", "ends_at", '[)') WITH &&,
    "slot_key" WITH <>
  ) WHERE ("booking_mode" = 'exclusive' AND "status" IN ('pending_approval', 'confirmed'));

-- A change points at another item of the same request.
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_not_self_replacing"
  CHECK ("replaces_item_id" IS NULL OR "replaces_item_id" <> "id");

ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_one_scope"
  CHECK (num_nonnulls("resource_type_id", "location_id", "resource_id") <= 1);
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_name_not_blank"
  CHECK (btrim("name") <> '');
-- cost_over needs a threshold; always must not have one.
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_threshold_matches_trigger"
  CHECK (("trigger" = 'cost_over') = ("threshold_minor" IS NOT NULL));
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_threshold_non_negative"
  CHECK ("threshold_minor" IS NULL OR "threshold_minor" >= 0);

ALTER TABLE "approval_tasks" ADD CONSTRAINT "approval_tasks_reasons_is_array"
  CHECK (jsonb_typeof("reasons") = 'array');
-- Pending ⇔ undecided. Approved and rejected need a person; expired and cancelled may be the system.
ALTER TABLE "approval_tasks" ADD CONSTRAINT "approval_tasks_decided_iff_not_pending"
  CHECK (("status" = 'pending') = ("decided_at" IS NULL));
ALTER TABLE "approval_tasks" ADD CONSTRAINT "approval_tasks_decider_for_decisions"
  CHECK ("status" NOT IN ('approved', 'rejected') OR "decided_by_id" IS NOT NULL);
ALTER TABLE "approval_tasks" ADD CONSTRAINT "approval_tasks_reject_has_comment"
  CHECK ("status" <> 'rejected' OR btrim(coalesce("comment", '')) <> '');
