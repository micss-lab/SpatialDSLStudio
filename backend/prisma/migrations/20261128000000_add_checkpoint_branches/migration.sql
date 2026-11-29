-- CreateTable
CREATE TABLE "project_checkpoint_branches" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "baseCheckpointId" TEXT NOT NULL,
    "headCheckpointId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_checkpoint_branches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "project_checkpoint_branches_projectId_baseCheckpointId_idx" ON "project_checkpoint_branches"("projectId", "baseCheckpointId");

-- CreateIndex
CREATE INDEX "project_checkpoint_branches_projectId_headCheckpointId_idx" ON "project_checkpoint_branches"("projectId", "headCheckpointId");

-- CreateIndex
CREATE UNIQUE INDEX "project_checkpoint_branches_projectId_name_key" ON "project_checkpoint_branches"("projectId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "project_checkpoints_projectId_id_key" ON "project_checkpoints"("projectId", "id");

-- AddForeignKey
ALTER TABLE "project_checkpoint_branches" ADD CONSTRAINT "project_checkpoint_branches_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "studio_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_checkpoint_branches" ADD CONSTRAINT "project_checkpoint_branches_projectId_baseCheckpointId_fkey" FOREIGN KEY ("projectId", "baseCheckpointId") REFERENCES "project_checkpoints"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_checkpoint_branches" ADD CONSTRAINT "project_checkpoint_branches_projectId_headCheckpointId_fkey" FOREIGN KEY ("projectId", "headCheckpointId") REFERENCES "project_checkpoints"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_checkpoint_branches" ADD CONSTRAINT "project_checkpoint_branches_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
