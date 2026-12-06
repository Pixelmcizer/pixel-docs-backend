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
  OneToMany,
  PrimaryColumn,
} from 'typeorm';
import { DocumentShareAccess } from './document.enum';
import type { DocumentComment } from './DocumentComment';
import type { DocumentMember } from './DocumentMember';
import type { User } from './User';

@Entity('Document')
export class Document {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column({ type: 'text', default: 'Untitled document' })
  name!: string;

  @Column({ type: 'bytea', nullable: true })
  yjsState!: Buffer | null;

  @Column({ type: 'text', nullable: true })
  previewText!: string | null;

  @Index()
  @Column({ type: 'text' })
  ownerId!: string;

  @Column({ type: 'text', nullable: true })
  lastEditedById!: string | null;

  @Column({
    type: 'enum',
    enum: DocumentShareAccess,
    default: DocumentShareAccess.PRIVATE,
  })
  shareAccess!: DocumentShareAccess;

  @DeleteDateColumn({ type: 'timestamp', nullable: true })
  deletedAt!: Date | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;

  @Column({ type: 'timestamp' })
  updatedAt!: Date;

  @ManyToOne('User', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ownerId' })
  owner!: User;

  @ManyToOne('User', { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'lastEditedById' })
  lastEditedBy!: User | null;

  @OneToMany('DocumentMember', (member: DocumentMember) => member.document)
  members!: DocumentMember[];

  @OneToMany('DocumentComment', (comment: DocumentComment) => comment.document)
  comments!: DocumentComment[];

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
