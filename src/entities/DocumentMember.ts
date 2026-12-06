import { randomUUID } from 'crypto';
import {
  BeforeInsert,
  BeforeUpdate,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import { DocumentRole } from './document.enum';
import type { Document } from './Document';
import type { User } from './User';

@Entity('DocumentMember')
@Unique('UQ_DocumentMember_documentId_userId', ['documentId', 'userId'])
export class DocumentMember {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Index()
  @Column({ type: 'text' })
  documentId!: string;

  @Index()
  @Column({ type: 'text' })
  userId!: string;

  @Column({
    type: 'enum',
    enum: DocumentRole,
    default: DocumentRole.VIEWER,
  })
  role!: DocumentRole;

  @Column({ type: 'boolean', default: false })
  isPinned!: boolean;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;

  @Column({ type: 'timestamp' })
  updatedAt!: Date;

  @ManyToOne('Document', (doc: Document) => doc.members, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'documentId' })
  document!: Document;

  @ManyToOne('User', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: User;

  @BeforeInsert()
  private setDefaultsOnInsert(): void {
    if (!this.id) {
      this.id = randomUUID();
    }
    const now = new Date();
    if (!this.createdAt) {
      this.createdAt = now;
    }
    this.updatedAt = now;
  }

  @BeforeUpdate()
  private setUpdatedAt(): void {
    this.updatedAt = new Date();
  }
}
