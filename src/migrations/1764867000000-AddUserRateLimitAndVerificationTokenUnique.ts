import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserRateLimitAndVerificationTokenUnique1764867000000
  implements MigrationInterface
{
  name = 'AddUserRateLimitAndVerificationTokenUnique1764867000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "User"
        ADD COLUMN IF NOT EXISTS "apiRateLimitTokens" double precision NOT NULL DEFAULT 60,
        ADD COLUMN IF NOT EXISTS "apiRateLimitUpdatedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
        ADD COLUMN IF NOT EXISTS "otpRateLimitTokens" double precision NOT NULL DEFAULT 3,
        ADD COLUMN IF NOT EXISTS "otpRateLimitUpdatedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
    `);

    // Remove any duplicate (userId, type) rows before adding the unique constraint, keeping the newest.
    await queryRunner.query(`
      DELETE FROM "VerificationToken" a
      USING "VerificationToken" b
      WHERE a."userId" = b."userId"
        AND a."type" = b."type"
        AND (
          a."createdAt" < b."createdAt"
          OR (a."createdAt" = b."createdAt" AND a."id" < b."id")
        )
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'UQ_VerificationToken_userId_type'
        ) THEN
          ALTER TABLE "VerificationToken"
            ADD CONSTRAINT "UQ_VerificationToken_userId_type" UNIQUE ("userId", "type");
        END IF;
      END
      $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "VerificationToken"
        DROP CONSTRAINT IF EXISTS "UQ_VerificationToken_userId_type"
    `);

    await queryRunner.query(`
      ALTER TABLE "User"
        DROP COLUMN IF EXISTS "otpRateLimitUpdatedAt",
        DROP COLUMN IF EXISTS "otpRateLimitTokens",
        DROP COLUMN IF EXISTS "apiRateLimitUpdatedAt",
        DROP COLUMN IF EXISTS "apiRateLimitTokens"
    `);
  }
}
