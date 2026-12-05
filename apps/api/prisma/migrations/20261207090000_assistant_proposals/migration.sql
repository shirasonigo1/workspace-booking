-- CreateEnum
CREATE TYPE "proposal_kind" AS ENUM ('create', 'modify', 'cancel');

-- CreateEnum
CREATE TYPE "proposal_status" AS ENUM ('open', 'confirmed', 'discarded', 'expired');

-- CreateTable
CREATE TABLE "assistant_conversations" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "last_activity_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_proposals" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "proposal_kind" NOT NULL,
    "payload" JSONB NOT NULL,
    "preview" JSONB,
    "status" "proposal_status" NOT NULL DEFAULT 'open',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "result_request_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistant_conversations_org_id_user_id_last_activity_at_idx" ON "assistant_conversations"("org_id", "user_id", "last_activity_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "assistant_conversations_org_id_id_key" ON "assistant_conversations"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_conversations_org_id_id_user_id_key" ON "assistant_conversations"("org_id", "id", "user_id");

-- CreateIndex
CREATE INDEX "assistant_proposals_org_id_conversation_id_created_at_idx" ON "assistant_proposals"("org_id", "conversation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_proposals_org_id_id_key" ON "assistant_proposals"("org_id", "id");

-- AddForeignKey
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_org_id_user_id_fkey" FOREIGN KEY ("org_id", "user_id") REFERENCES "users"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_org_id_user_id_fkey" FOREIGN KEY ("org_id", "user_id") REFERENCES "users"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_org_id_conversation_id_user_id_fkey" FOREIGN KEY ("org_id", "conversation_id", "user_id") REFERENCES "assistant_conversations"("org_id", "id", "user_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_org_id_result_request_id_fkey" FOREIGN KEY ("org_id", "result_request_id") REFERENCES "booking_requests"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written (not expressible in Prisma) ---------------------------------------------------

-- A confirmed proposal names the booking it produced; no other status has one.
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_result_only_if_confirmed"
  CHECK (("status" = 'confirmed') = ("result_request_id" IS NOT NULL));

-- The payload is always a JSON object (a draft or a change), never a scalar or array.
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_payload_is_object"
  CHECK (jsonb_typeof("payload") = 'object');

-- Only a new booking carries a preview.
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_preview_only_for_create"
  CHECK ("preview" IS NULL OR "kind" = 'create');

-- A proposal expires after it is made (30 minutes in the service, AI_DESIGN §5).
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_expires_after_created"
  CHECK ("expires_at" > "created_at");
