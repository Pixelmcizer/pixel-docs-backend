import 'reflect-metadata';
import dotenv from 'dotenv';
import path from 'path';
import { DataSource } from 'typeorm';
import { Document } from './entities/Document';
import { DocumentComment } from './entities/DocumentComment';
import { DocumentMember } from './entities/DocumentMember';
import { Session } from './entities/Session';
import { User } from './entities/User';
import { VerificationToken } from './entities/VerificationToken';

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const databaseUrl = process.env.DATABASE_URL || '';
const isLocalDb =
  databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1');
const useSsl =
  process.env.DB_SSL === 'true' ||
  (process.env.DB_SSL !== 'false' && Boolean(databaseUrl) && !isLocalDb);

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: databaseUrl,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
  synchronize: process.env.DB_SYNCHRONIZE === 'true',
  logging:
    process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  entities: [
    User,
    Session,
    VerificationToken,
    Document,
    DocumentMember,
    DocumentComment,
  ],
  migrations: [path.join(__dirname, 'migrations', '*{.ts,.js}')],
});
