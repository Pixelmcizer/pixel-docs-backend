import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateDocumentTables1765000000000 implements MigrationInterface {
  name = 'CreateDocumentTables1765000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'Document_shareaccess_enum') THEN
          CREATE TYPE "Document_shareaccess_enum" AS ENUM ('PRIVATE', 'LINK_VIEW', 'LINK_EDIT');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DocumentMember_role_enum') THEN
          CREATE TYPE "DocumentMember_role_enum" AS ENUM ('OWNER', 'EDITOR', 'VIEWER');
        END IF;
      END
      $$;
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "Document" (
        "id" text PRIMARY KEY,
        "name" text NOT NULL DEFAULT 'Untitled document',
        "yjsState" bytea,
        "previewText" text,
        "ownerId" text NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
        "lastEditedById" text REFERENCES "User"("id") ON DELETE SET NULL,
        "shareAccess" "Document_shareaccess_enum" NOT NULL DEFAULT 'PRIVATE',
        "deletedAt" timestamp,
        "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_Document_ownerId" ON "Document" ("ownerId")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "DocumentMember" (
        "id" text PRIMARY KEY,
        "documentId" text NOT NULL REFERENCES "Document"("id") ON DELETE CASCADE,
        "userId" text NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
        "role" "DocumentMember_role_enum" NOT NULL DEFAULT 'VIEWER',
        "isPinned" boolean NOT NULL DEFAULT false,
        "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "UQ_DocumentMember_documentId_userId" UNIQUE ("documentId", "userId")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_DocumentMember_documentId" ON "DocumentMember" ("documentId")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_DocumentMember_userId" ON "DocumentMember" ("userId")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "DocumentComment" (
        "id" text PRIMARY KEY,
        "documentId" text NOT NULL REFERENCES "Document"("id") ON DELETE CASCADE,
        "authorId" text NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
        "parentId" text REFERENCES "DocumentComment"("id") ON DELETE CASCADE,
        "anchorId" text,
        "content" text NOT NULL,
        "resolvedAt" timestamp,
        "resolvedById" text REFERENCES "User"("id") ON DELETE SET NULL,
        "deletedAt" timestamp,
        "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_DocumentComment_documentId" ON "DocumentComment" ("documentId")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_DocumentComment_authorId" ON "DocumentComment" ("authorId")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_DocumentComment_parentId" ON "DocumentComment" ("parentId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "DocumentComment"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "DocumentMember"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "Document"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "DocumentMember_role_enum"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "Document_shareaccess_enum"`);
  }
}
