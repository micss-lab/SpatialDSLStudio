-- CreateTable
CREATE TABLE "project_checkpoint_parents" (
    "projectId" TEXT NOT NULL,
    "checkpointId" TEXT NOT NULL,
    "parentCheckpointId" TEXT NOT NULL,

    CONSTRAINT "project_checkpoint_parents_pkey" PRIMARY KEY ("projectId","checkpointId","parentCheckpointId")
);

-- CreateIndex
CREATE INDEX "project_checkpoint_parents_projectId_parentCheckpointId_idx" ON "project_checkpoint_parents"("projectId", "parentCheckpointId");

-- AddForeignKey
ALTER TABLE "project_checkpoint_parents" ADD CONSTRAINT "project_checkpoint_parents_projectId_checkpointId_fkey" FOREIGN KEY ("projectId", "checkpointId") REFERENCES "project_checkpoints"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_checkpoint_parents" ADD CONSTRAINT "project_checkpoint_parents_projectId_parentCheckpointId_fkey" FOREIGN KEY ("projectId", "parentCheckpointId") REFERENCES "project_checkpoints"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Legacy branches record their starting point and current head.
INSERT INTO "project_checkpoint_parents" ("projectId", "checkpointId", "parentCheckpointId")
SELECT branch."projectId", branch."headCheckpointId", branch."baseCheckpointId"
FROM "project_checkpoint_branches" branch
JOIN "project_checkpoints" head ON head."id" = branch."headCheckpointId"
JOIN "project_checkpoints" base ON base."id" = branch."baseCheckpointId"
WHERE base."sequence" < head."sequence"
ON CONFLICT DO NOTHING;
