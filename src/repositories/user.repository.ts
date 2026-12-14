import { IsNull, type EntityManager } from 'typeorm';
import { AppDataSource } from '../data-source';
import { User } from '../entities/User';

export function findUserByEmail(
  email: string,
  manager: EntityManager = AppDataSource.manager,
): Promise<User | null> {
  return manager.getRepository(User).findOne({
    where: { email },
  });
}

export function findActiveUserByEmail(
  email: string,
  manager: EntityManager = AppDataSource.manager,
): Promise<User | null> {
  return manager.getRepository(User).findOne({
    where: { email, deletedAt: IsNull() },
  });
}

export function findActiveUserById(
  id: string,
  manager: EntityManager = AppDataSource.manager,
): Promise<User | null> {
  return manager.getRepository(User).findOne({
    where: { id, deletedAt: IsNull() },
  });
}

export function createOrRestoreUser(
  input: {
    existing?: User | null;
    email: string;
    passwordHash: string;
    name: string | null;
  },
  manager: EntityManager = AppDataSource.manager,
): Promise<User> {
  const repo = manager.getRepository(User);
  if (input.existing) {
    input.existing.password = input.passwordHash;
    input.existing.name = input.name || input.existing.name;
    input.existing.isVerified = false;
    input.existing.deletedAt = null;
    return repo.save(input.existing);
  }

  return repo.save(
    repo.create({
      email: input.email,
      password: input.passwordHash,
      name: input.name || null,
      isVerified: false,
    }),
  );
}

export function markUserVerified(
  user: User,
  manager: EntityManager = AppDataSource.manager,
): Promise<User> {
  user.isVerified = true;
  return manager.getRepository(User).save(user);
}

export async function updateUserPasswordAndVerify(
  userId: string,
  passwordHash: string,
  manager: EntityManager = AppDataSource.manager,
): Promise<void> {
  await manager.getRepository(User).update(
    { id: userId },
    { password: passwordHash, isVerified: true, updatedAt: new Date() },
  );
}
