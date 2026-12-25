-- CreateTable
CREATE TABLE "list_shares" (
    "task_id" BIGINT NOT NULL,
    "token" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "list_shares_pkey" PRIMARY KEY ("task_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "list_shares_token_key" ON "list_shares"("token");

-- AddForeignKey
ALTER TABLE "list_shares" ADD CONSTRAINT "list_shares_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
