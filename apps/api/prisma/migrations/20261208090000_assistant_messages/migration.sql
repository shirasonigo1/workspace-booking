-- CreateEnum
CREATE TYPE "message_role" AS ENUM ('user', 'assistant', 'tool');

-- CreateTable
CREATE TABLE "assistant_messages" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "message_role" NOT NULL,
    "content" JSONB NOT NULL,
    "tool_name" TEXT,
    "model" TEXT,
    "prompt_version" TEXT,
    "outcome" TEXT,
    "tokens_in" INTEGER,
    "tokens_out" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistant_messages_org_id_conversation_id_created_at_idx" ON "assistant_messages"("org_id", "conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "assistant_messages_org_id_user_id_role_created_at_idx" ON "assistant_messages"("org_id", "user_id", "role", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_messages_org_id_id_key" ON "assistant_messages"("org_id", "id");

-- AddForeignKey
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_org_id_user_id_fkey" FOREIGN KEY ("org_id", "user_id") REFERENCES "users"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_org_id_conversation_id_user_id_fkey" FOREIGN KEY ("org_id", "conversation_id", "user_id") REFERENCES "assistant_conversations"("org_id", "id", "user_id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- Hand-written (not expressible in Prisma) ---------------------------------------------------

-- Content is always a JSON object: { text } for the user, { blocks } for the assistant.
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_content_is_object"
  CHECK (jsonb_typeof("content") = 'object');

-- Only an assistant row records a model call: model, prompt version, outcome and tokens.
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_model_fields_only_for_assistant"
  CHECK ("role" = 'assistant' OR ("model" IS NULL AND "prompt_version" IS NULL
    AND "outcome" IS NULL AND "tokens_in" IS NULL AND "tokens_out" IS NULL));

ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_tokens_non_negative"
  CHECK (COALESCE("tokens_in", 0) >= 0 AND COALESCE("tokens_out", 0) >= 0);

-- A tool row names its tool; no other row does.
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_tool_name_only_for_tool"
  CHECK (("role" = 'tool') = ("tool_name" IS NOT NULL));
