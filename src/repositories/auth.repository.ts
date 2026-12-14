import { randomUUID } from 'crypto';
import { IsNull, MoreThan, type EntityManager } from 'typeorm';
import { AppDataSource } from '../data-source';
import { Session } from '../entities/Session';
import { TokenType } from '../entities/token-type.enum';
import type { User } from '../entities/User';
import { VerificationToken } from '../entities/VerificationToken';
import {
  markUserVerified,
  updateUserPasswordAndVerify,
} from './user.repository';

export function createSession(
  input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  },
  manager: EntityManager = AppDataSource.manager,
): Promise<Session> {
  const repo = manager.getRepository(Session);
  return repo.save(
    repo.create({
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
    }),
  );
}

export function findSessionWithUserByTokenHash(
  tokenHash: string,
): Promise<Session | null> {
  return AppDataSource.getRepository(Session).findOne({
    where: { tokenHash },
    relations: { user: true },
  });
}

export async function rotateSession(input: {
  currentSessionId: string;
  userId: string;
  nextTokenHash: string;
  nextExpiresAt: Date;
}): Promise<void> {
  await AppDataSource.transaction(async (manager) => {
    await manager.update(
      Session,
      { id: input.currentSessionId },
      { revokedAt: new Date() },
    );
    await createSession(
      {
        userId: input.userId,
        tokenHash: input.nextTokenHash,
        expiresAt: input.nextExpiresAt,
      },
      manager,
    );
  });
}

export async function revokeSessionByTokenHash(
  tokenHash: string,
): Promise<void> {
  await AppDataSource.getRepository(Session).update(
    {
      tokenHash,
      revokedAt: IsNull(),
    },
    { revokedAt: new Date() },
  );
}

export async function revokeActiveSessionsForUser(
  userId: string,
  manager: EntityManager = AppDataSource.manager,
): Promise<void> {
  await manager
    .getRepository(Session)
    .update({ userId, revokedAt: IsNull() }, { revokedAt: new Date() });
}

export async function upsertVerificationToken(input: {
  userId: string;
  tokenHash: string;
  type: TokenType;
  expiresAt: Date;
  createdAt?: Date;
}): Promise<void> {
  const createdAt = input.createdAt ?? new Date();
  await AppDataSource.createQueryBuilder()
    .insert()
    .into(VerificationToken)
    .values({
      id: randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      type: input.type,
      expiresAt: input.expiresAt,
      createdAt,
    })
    .orUpdate(['tokenHash', 'expiresAt', 'createdAt'], ['userId', 'type'])
    .execute();
}

export function findValidVerificationToken(input: {
  userId: string;
  type: TokenType;
  tokenHash: string;
}): Promise<VerificationToken | null> {
  return AppDataSource.getRepository(VerificationToken).findOne({
    where: {
      userId: input.userId,
      type: input.type,
      tokenHash: input.tokenHash,
      expiresAt: MoreThan(new Date()),
    },
  });
}

export async function deleteVerificationTokens(
  userId: string,
  type: TokenType,
  manager: EntityManager = AppDataSource.manager,
): Promise<void> {
  await manager.getRepository(VerificationToken).delete({
    userId,
    type,
  });
}

export function completeEmailVerification(user: User): Promise<User> {
  return AppDataSource.transaction(async (manager) => {
    const savedUser = await markUserVerified(user, manager);
    await deleteVerificationTokens(user.id, TokenType.EMAIL_VERIFY, manager);
    return savedUser;
  });
}

export async function completePasswordReset(
  userId: string,
  passwordHash: string,
): Promise<void> {
  await AppDataSource.transaction(async (manager) => {
    await updateUserPasswordAndVerify(userId, passwordHash, manager);
    await deleteVerificationTokens(userId, TokenType.PASSWORD_RESET, manager);
    await revokeActiveSessionsForUser(userId, manager);
  });
}
