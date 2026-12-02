-- CreateTable
CREATE TABLE "ar_shares" (
    "id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "glb_file_id" TEXT,
    "usdz_file_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ar_shares_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ar_shares_token_hash_key" ON "ar_shares"("token_hash");

-- CreateIndex
CREATE INDEX "ar_shares_expires_at_idx" ON "ar_shares"("expires_at");

-- AddForeignKey
ALTER TABLE "ar_shares" ADD CONSTRAINT "ar_shares_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "studio_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_shares" ADD CONSTRAINT "ar_shares_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_shares" ADD CONSTRAINT "ar_shares_glb_file_id_fkey" FOREIGN KEY ("glb_file_id") REFERENCES "stored_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_shares" ADD CONSTRAINT "ar_shares_usdz_file_id_fkey" FOREIGN KEY ("usdz_file_id") REFERENCES "stored_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

