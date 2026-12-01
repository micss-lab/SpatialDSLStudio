-- CreateTable
CREATE TABLE "project_workspaces" (
    "projectId" TEXT NOT NULL,
    "checkpointId" TEXT NOT NULL,

    CONSTRAINT "project_workspaces_pkey" PRIMARY KEY ("projectId")
);

-- AddForeignKey
ALTER TABLE "project_workspaces" ADD CONSTRAINT "project_workspaces_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "studio_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_workspaces" ADD CONSTRAINT "project_workspaces_projectId_checkpointId_fkey" FOREIGN KEY ("projectId", "checkpointId") REFERENCES "project_checkpoints"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
