-- A metamodel can import built-in library metamodels by name and version.
ALTER TABLE "metamodels" ADD COLUMN "imports" JSONB NOT NULL DEFAULT '[]';
