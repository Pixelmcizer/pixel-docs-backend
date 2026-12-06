import { randomUUID } from 'crypto';
import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import { TokenType } from './token-type.enum';
import type { User } from './User';

@Entity('VerificationToken')
@Unique(['userId', 'type'])
export class VerificationToken {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column({ type: 'text' })
  userId!: string;

  @Column({ type: 'text' })
  tokenHash!: string;

  @Column({
    type: 'enum',
    enum: TokenType,
    enumName: 'TokenType',
  })
  type!: TokenType;

  @Column({ type: 'timestamp' })
  expiresAt!: Date;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;

  @ManyToOne('User', (user: User) => user.verificationTokens, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'userId' })
  user!: User;

  @BeforeInsert()
  private setId(): void {
    if (!this.id) {
      this.id = randomUUID();
    }
  }
}
