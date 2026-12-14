import { IsNull, type EntityManager } from 'typeorm';
import { AppDataSource } from '../data-source';
import { Document } from '../entities/Document';
import { DocumentComment } from '../entities/DocumentComment';
import { DocumentMember } from '../entities/DocumentMember';
import { DocumentRole, DocumentShareAccess } from '../entities/document.enum';

export type DocumentListFilter = 'all' | 'owned' | 'shared';

export function findActiveDocumentById(
  documentId: string,
  manager: EntityManager = AppDataSource.manager,
): Promise<Document | null> {
  return manager.getRepository(Document).findOne({
    where: { id: documentId, deletedAt: IsNull() },
    relations: { owner: true, lastEditedBy: true },
  });
}

export function findDocumentMember(
  documentId: string,
  userId: string,
  manager: EntityManager = AppDataSource.manager,
): Promise<DocumentMember | null> {
  return manager.getRepository(DocumentMember).findOne({
    where: { documentId, userId },
  });
}

export function listDocumentMembershipsForUser(input: {
  userId: string;
  filter: DocumentListFilter;
  search: string;
}): Promise<DocumentMember[]> {
  const qb = AppDataSource.getRepository(DocumentMember)
    .createQueryBuilder('member')
    .innerJoinAndSelect('member.document', 'doc')
    .innerJoinAndSelect('doc.owner', 'owner')
    .leftJoinAndSelect('doc.lastEditedBy', 'lastEditedBy')
    .where('member.userId = :userId', { userId: input.userId })
    .andWhere('doc.deletedAt IS NULL');

  if (input.filter === 'owned') {
    qb.andWhere('member.role = :ownerRole', { ownerRole: DocumentRole.OWNER });
  } else if (input.filter === 'shared') {
    qb.andWhere('member.role != :ownerRole', { ownerRole: DocumentRole.OWNER });
  }

  if (input.search) {
    qb.andWhere(
      "(doc.name ILIKE :search OR COALESCE(doc.previewText, '') ILIKE :search)",
      { search: `%${input.search}%` },
    );
  }

  qb.orderBy('member.isPinned', 'DESC').addOrderBy('doc.updatedAt', 'DESC');
  return qb.getMany();
}

export function createDocumentWithOwner(input: {
  name: string;
  yjsState: Buffer | null;
  previewText: string | null;
  ownerId: string;
  shareAccess: DocumentShareAccess;
}): Promise<string> {
  return AppDataSource.transaction(async (manager) => {
    const docRepo = manager.getRepository(Document);
    const memberRepo = manager.getRepository(DocumentMember);

    const doc = docRepo.create({
      name: input.name,
      yjsState: input.yjsState,
      previewText: input.previewText,
      ownerId: input.ownerId,
      lastEditedById: input.ownerId,
      shareAccess: input.shareAccess,
    });
    await docRepo.save(doc);

    const ownerMember = memberRepo.create({
      documentId: doc.id,
      userId: input.ownerId,
      role: DocumentRole.OWNER,
      isPinned: false,
    });
    await memberRepo.save(ownerMember);

    return doc.id;
  });
}

export function listDocumentMembers(
  documentId: string,
): Promise<DocumentMember[]> {
  return AppDataSource.getRepository(DocumentMember).find({
    where: { documentId },
    relations: { user: true },
    order: { createdAt: 'ASC' },
  });
}

export function saveDocument(
  doc: Document,
  manager: EntityManager = AppDataSource.manager,
): Promise<Document> {
  return manager.getRepository(Document).save(doc);
}

export function saveDocumentMember(
  member: DocumentMember,
  manager: EntityManager = AppDataSource.manager,
): Promise<DocumentMember> {
  return manager.getRepository(DocumentMember).save(member);
}

export async function upsertDocumentMember(input: {
  documentId: string;
  userId: string;
  role: Exclude<DocumentRole, DocumentRole.OWNER>;
}): Promise<DocumentMember> {
  const memberRepo = AppDataSource.getRepository(DocumentMember);
  let member = await memberRepo.findOne({
    where: { documentId: input.documentId, userId: input.userId },
  });

  if (member) {
    member.role = input.role;
  } else {
    member = memberRepo.create({
      documentId: input.documentId,
      userId: input.userId,
      role: input.role,
    });
  }

  return memberRepo.save(member);
}

export async function softDeleteDocumentById(documentId: string): Promise<void> {
  await AppDataSource.getRepository(Document).softDelete({ id: documentId });
}

export function listDocumentComments(
  documentId: string,
): Promise<DocumentComment[]> {
  return AppDataSource.getRepository(DocumentComment).find({
    where: { documentId, deletedAt: IsNull() },
    relations: { author: true, resolvedBy: true },
    order: { createdAt: 'ASC' },
  });
}

export function findActiveDocumentCommentById(
  commentId: string,
  documentId: string,
): Promise<DocumentComment | null> {
  return AppDataSource.getRepository(DocumentComment).findOne({
    where: {
      id: commentId,
      documentId,
      deletedAt: IsNull(),
    },
  });
}

export async function createDocumentComment(input: {
  documentId: string;
  authorId: string;
  parentId: string | null;
  anchorId: string | null;
  content: string;
}): Promise<DocumentComment> {
  const commentRepo = AppDataSource.getRepository(DocumentComment);
  const comment = commentRepo.create({
    documentId: input.documentId,
    authorId: input.authorId,
    parentId: input.parentId,
    anchorId: input.anchorId,
    content: input.content,
  });
  await commentRepo.save(comment);

  return commentRepo.findOneOrFail({
    where: { id: comment.id },
    relations: { author: true, resolvedBy: true },
  });
}
