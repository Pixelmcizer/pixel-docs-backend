import { randomUUID } from 'crypto';
import {
  BeforeInsert,
  BeforeUpdate,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import type { Document } from './Document';
import type { User } from './User';

@Entity('DocumentComment')
export class DocumentComment {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Index()
  @Column({ type: 'text' })
  documentId!: string;

  @Index()
  @Column({ type: 'text' })
  authorId!: string;

  @Index()
  @Column({ type: 'text', nullable: true })
  parentId!: string | null;

  @Column({ type: 'text', nullable: true })
  anchorId!: string | null;

  @Column({ type: 'text' })
  content!: string;

  @Column({ type: 'timestamp', nullable: true })
  resolvedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  resolvedById!: string | null;

  @DeleteDateColumn({ type: 'timestamp', nullable: true })
  deletedAt!: Date | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;

  @Column({ type: 'timestamp' })
  updatedAt!: Date;

  @ManyToOne('Document', (doc: Document) => doc.comments, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'documentId' })
  document!: Document;

  @ManyToOne('User', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'authorId' })
  author!: User;

  @ManyToOne('DocumentComment', { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'parentId' })
  parent!: DocumentComment | null;

  @ManyToOne('User', { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'resolvedById' })
  resolvedBy!: User | null;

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
