import { IsNull } from 'typeorm';
import { AppDataSource } from '../data-source';
import { Document } from '../entities/Document';
import { DocumentComment } from '../entities/DocumentComment';
import { DocumentMember } from '../entities/DocumentMember';
import { DocumentRole, DocumentShareAccess } from '../entities/document.enum';
import { User } from '../entities/User';
import { HttpError } from '../utils/http-error';

export type DocumentListFilter = 'all' | 'owned' | 'shared';

export interface UserSummaryDto {
  id: string;
  name: string | null;
  email: string;
}

export interface DocumentMemberDto {
  id: string;
  userId: string;
  role: DocumentRole;
  isPinned: boolean;
  user: UserSummaryDto;
}

export interface DocumentSummaryDto {
  id: string;
  name: string;
  previewText: string | null;
  shareAccess: DocumentShareAccess;
  role: DocumentRole;
  isPinned: boolean;
  owner: UserSummaryDto;
  lastEditedBy: UserSummaryDto | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentDetailDto extends DocumentSummaryDto {
  yjsState: string | null;
  members: DocumentMemberDto[];
}

export interface DocumentCommentDto {
  id: string;
  documentId: string;
  parentId: string | null;
  anchorId: string | null;
  content: string;
  author: UserSummaryDto;
  resolvedAt: Date | null;
  resolvedBy: UserSummaryDto | null;
  createdAt: Date;
  updatedAt: Date;
}

function toUserSummary(user: User): UserSummaryDto {
  return {
    id: user.id,
    name: user.name ?? null,
    email: user.email,
  };
}

function parseYjsState(raw: unknown): Buffer | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') {
    throw new HttpError(400, 'yjsState must be a base64 string or null');
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return Buffer.from(trimmed, 'base64');
}

function normalizeName(raw: unknown, fallback = 'Untitled document'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, 200);
}

async function resolveDocumentAccess(
  documentId: string,
  userId: string,
): Promise<{
  doc: Document;
  member: DocumentMember | null;
  role: DocumentRole;
}> {
  const docRepo = AppDataSource.getRepository(Document);
  const memberRepo = AppDataSource.getRepository(DocumentMember);

  const doc = await docRepo.findOne({
    where: { id: documentId, deletedAt: IsNull() },
    relations: { owner: true, lastEditedBy: true },
  });

  if (!doc) {
    throw new HttpError(404, 'Document not found');
  }

  const member = await memberRepo.findOne({
    where: { documentId, userId },
  });

  if (member) {
    return { doc, member, role: member.role };
  }

  if (doc.shareAccess === DocumentShareAccess.LINK_EDIT) {
    return { doc, member: null, role: DocumentRole.EDITOR };
  }

  if (doc.shareAccess === DocumentShareAccess.LINK_VIEW) {
    return { doc, member: null, role: DocumentRole.VIEWER };
  }

  throw new HttpError(403, 'You do not have access to this document');
}

export async function listDocuments(input: {
  userId: string;
  filter?: string;
  search?: string;
}): Promise<DocumentSummaryDto[]> {
  const filter: DocumentListFilter =
    input.filter === 'owned' || input.filter === 'shared'
      ? input.filter
      : 'all';
  const search = typeof input.search === 'string' ? input.search.trim() : '';

  const qb = AppDataSource.getRepository(DocumentMember)
    .createQueryBuilder('member')
    .innerJoinAndSelect('member.document', 'doc')
    .innerJoinAndSelect('doc.owner', 'owner')
    .leftJoinAndSelect('doc.lastEditedBy', 'lastEditedBy')
    .where('member.userId = :userId', { userId: input.userId })
    .andWhere('doc.deletedAt IS NULL');

  if (filter === 'owned') {
    qb.andWhere('member.role = :ownerRole', { ownerRole: DocumentRole.OWNER });
  } else if (filter === 'shared') {
    qb.andWhere('member.role != :ownerRole', { ownerRole: DocumentRole.OWNER });
  }

  if (search) {
    qb.andWhere(
      '(doc.name ILIKE :search OR COALESCE(doc.previewText, \'\') ILIKE :search)',
      { search: `%${search}%` },
    );
  }

  qb.orderBy('member.isPinned', 'DESC').addOrderBy('doc.updatedAt', 'DESC');

  const memberships = await qb.getMany();

  return memberships.map((m) => ({
    id: m.document.id,
    name: m.document.name,
    previewText: m.document.previewText ?? null,
    shareAccess: m.document.shareAccess,
    role: m.role,
    isPinned: m.isPinned,
    owner: toUserSummary(m.document.owner),
    lastEditedBy: m.document.lastEditedBy
      ? toUserSummary(m.document.lastEditedBy)
      : null,
    createdAt: m.document.createdAt,
    updatedAt: m.document.updatedAt,
  }));
}

export async function createDocument(input: {
  userId: string;
  name?: unknown;
  yjsState?: unknown;
  previewText?: unknown;
  shareAccess?: unknown;
}): Promise<DocumentDetailDto> {
  const name = normalizeName(input.name);
  const yjsState =
    input.yjsState !== undefined ? parseYjsState(input.yjsState) : null;
  const previewText =
    typeof input.previewText === 'string'
      ? input.previewText.trim().slice(0, 500) || null
      : null;

  const shareAccess =
    input.shareAccess === DocumentShareAccess.LINK_VIEW ||
    input.shareAccess === DocumentShareAccess.LINK_EDIT
      ? input.shareAccess
      : DocumentShareAccess.PRIVATE;

  const createdId = await AppDataSource.transaction(async (manager) => {
    const docRepo = manager.getRepository(Document);
    const memberRepo = manager.getRepository(DocumentMember);

    const doc = docRepo.create({
      name,
      yjsState,
      previewText,
      ownerId: input.userId,
      lastEditedById: input.userId,
      shareAccess,
    });
    await docRepo.save(doc);

    const ownerMember = memberRepo.create({
      documentId: doc.id,
      userId: input.userId,
      role: DocumentRole.OWNER,
      isPinned: false,
    });
    await memberRepo.save(ownerMember);

    return doc.id;
  });

  return getDocumentById({ documentId: createdId, userId: input.userId });
}

export async function getDocumentById(input: {
  documentId: string;
  userId: string;
}): Promise<DocumentDetailDto> {
  const { doc, member, role } = await resolveDocumentAccess(
    input.documentId,
    input.userId,
  );

  const members = await AppDataSource.getRepository(DocumentMember).find({
    where: { documentId: doc.id },
    relations: { user: true },
    order: { createdAt: 'ASC' },
  });

  return {
    id: doc.id,
    name: doc.name,
    previewText: doc.previewText ?? null,
    shareAccess: doc.shareAccess,
    role,
    isPinned: member?.isPinned ?? false,
    owner: toUserSummary(doc.owner),
    lastEditedBy: doc.lastEditedBy ? toUserSummary(doc.lastEditedBy) : null,
    yjsState: doc.yjsState ? doc.yjsState.toString('base64') : null,
    members: members.map((m) => ({
      id: m.id,
      userId: m.userId,
      role: m.role,
      isPinned: m.isPinned,
      user: toUserSummary(m.user),
    })),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function updateDocument(input: {
  documentId: string;
  userId: string;
  name?: unknown;
  yjsState?: unknown;
  previewText?: unknown;
  shareAccess?: unknown;
  isPinned?: unknown;
}): Promise<DocumentDetailDto> {
  const { doc, member, role } = await resolveDocumentAccess(
    input.documentId,
    input.userId,
  );

  const hasContentUpdates =
    input.name !== undefined ||
    input.yjsState !== undefined ||
    input.previewText !== undefined;

  if (hasContentUpdates && role === DocumentRole.VIEWER) {
    throw new HttpError(403, 'Viewers cannot edit this document');
  }

  if (input.shareAccess !== undefined && role !== DocumentRole.OWNER) {
    throw new HttpError(403, 'Only the document owner can change sharing settings');
  }

  if (input.name !== undefined) {
    if (typeof input.name !== 'string' || !input.name.trim()) {
      throw new HttpError(400, 'Document name cannot be empty');
    }
    doc.name = input.name.trim().slice(0, 200);
  }

  if (input.yjsState !== undefined) {
    doc.yjsState = parseYjsState(input.yjsState);
  }

  if (input.previewText !== undefined) {
    doc.previewText =
      typeof input.previewText === 'string'
        ? input.previewText.trim().slice(0, 500) || null
        : null;
  }

  if (input.shareAccess !== undefined) {
    if (
      input.shareAccess !== DocumentShareAccess.PRIVATE &&
      input.shareAccess !== DocumentShareAccess.LINK_VIEW &&
      input.shareAccess !== DocumentShareAccess.LINK_EDIT
    ) {
      throw new HttpError(400, 'Invalid shareAccess value');
    }
    doc.shareAccess = input.shareAccess;
  }

  if (hasContentUpdates) {
    doc.lastEditedById = input.userId;
  }

  await AppDataSource.getRepository(Document).save(doc);

  if (typeof input.isPinned === 'boolean' && member) {
    member.isPinned = input.isPinned;
    await AppDataSource.getRepository(DocumentMember).save(member);
  }

  return getDocumentById({ documentId: doc.id, userId: input.userId });
}

export async function deleteDocument(input: {
  documentId: string;
  userId: string;
}): Promise<void> {
  const { doc, role } = await resolveDocumentAccess(
    input.documentId,
    input.userId,
  );

  if (role !== DocumentRole.OWNER) {
    throw new HttpError(403, 'Only the document owner can delete this document');
  }

  await AppDataSource.getRepository(Document).softDelete({ id: doc.id });
}

export async function listComments(input: {
  documentId: string;
  userId: string;
}): Promise<DocumentCommentDto[]> {
  await resolveDocumentAccess(input.documentId, input.userId);

  const comments = await AppDataSource.getRepository(DocumentComment).find({
    where: { documentId: input.documentId, deletedAt: IsNull() },
    relations: { author: true, resolvedBy: true },
    order: { createdAt: 'ASC' },
  });

  return comments.map((c) => ({
    id: c.id,
    documentId: c.documentId,
    parentId: c.parentId ?? null,
    anchorId: c.anchorId ?? null,
    content: c.content,
    author: toUserSummary(c.author),
    resolvedAt: c.resolvedAt ?? null,
    resolvedBy: c.resolvedBy ? toUserSummary(c.resolvedBy) : null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  }));
}

export async function createComment(input: {
  documentId: string;
  userId: string;
  content: unknown;
  parentId?: unknown;
  anchorId?: unknown;
}): Promise<DocumentCommentDto> {
  await resolveDocumentAccess(input.documentId, input.userId);

  if (typeof input.content !== 'string' || !input.content.trim()) {
    throw new HttpError(400, 'Comment content is required');
  }

  const commentRepo = AppDataSource.getRepository(DocumentComment);
  const parentId =
    typeof input.parentId === 'string' && input.parentId.trim()
      ? input.parentId.trim()
      : null;

  if (parentId) {
    const parent = await commentRepo.findOne({
      where: { id: parentId, documentId: input.documentId, deletedAt: IsNull() },
    });
    if (!parent) {
      throw new HttpError(404, 'Parent comment not found');
    }
  }

  const comment = commentRepo.create({
    documentId: input.documentId,
    authorId: input.userId,
    parentId,
    anchorId:
      typeof input.anchorId === 'string' && input.anchorId.trim()
        ? input.anchorId.trim()
        : null,
    content: input.content.trim(),
  });
  await commentRepo.save(comment);

  const saved = await commentRepo.findOneOrFail({
    where: { id: comment.id },
    relations: { author: true, resolvedBy: true },
  });

  return {
    id: saved.id,
    documentId: saved.documentId,
    parentId: saved.parentId ?? null,
    anchorId: saved.anchorId ?? null,
    content: saved.content,
    author: toUserSummary(saved.author),
    resolvedAt: saved.resolvedAt ?? null,
    resolvedBy: saved.resolvedBy ? toUserSummary(saved.resolvedBy) : null,
    createdAt: saved.createdAt,
    updatedAt: saved.updatedAt,
  };
}
