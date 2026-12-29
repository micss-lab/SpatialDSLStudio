-- AlterTable
ALTER TABLE "code_generation_projects" ADD COLUMN "files" JSONB NOT NULL DEFAULT '[]';
