import type { Document } from '../entities/Document';
import type { DocumentMember } from '../entities/DocumentMember';
import { DocumentRole, DocumentShareAccess } from '../entities/document.enum';
import type { User } from '../entities/User';
import {
  createDocumentComment,
  createDocumentWithOwner,
  findActiveDocumentById,
  findActiveDocumentCommentById,
  findDocumentMember,
  listDocumentComments,
  listDocumentMembers,
  listDocumentMembershipsForUser,
  saveDocument,
  saveDocumentMember,
  softDeleteDocumentById,
  upsertDocumentMember,
  type DocumentListFilter,
} from '../repositories/document.repository';
import { findActiveUserByEmail } from '../repositories/user.repository';
import { HttpError } from '../utils/http-error';
import { sendDocumentInviteEmail } from '../utils/mailer';

export type { DocumentListFilter };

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
  const doc = await findActiveDocumentById(documentId);
  if (!doc) {
    throw new HttpError(404, 'Document not found');
  }

  const member = await findDocumentMember(documentId, userId);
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

  const memberships = await listDocumentMembershipsForUser({
    userId: input.userId,
    filter,
    search,
  });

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

  const createdId = await createDocumentWithOwner({
    name,
    yjsState,
    previewText,
    ownerId: input.userId,
    shareAccess,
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

  const members = await listDocumentMembers(doc.id);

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
    throw new HttpError(
      403,
      'Only the document owner can change sharing settings',
    );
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

  await saveDocument(doc);

  if (typeof input.isPinned === 'boolean' && member) {
    member.isPinned = input.isPinned;
    await saveDocumentMember(member);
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
    throw new HttpError(
      403,
      'Only the document owner can delete this document',
    );
  }

  await softDeleteDocumentById(doc.id);
}

export async function listComments(input: {
  documentId: string;
  userId: string;
}): Promise<DocumentCommentDto[]> {
  await resolveDocumentAccess(input.documentId, input.userId);

  const comments = await listDocumentComments(input.documentId);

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

  const parentId =
    typeof input.parentId === 'string' && input.parentId.trim()
      ? input.parentId.trim()
      : null;

  if (parentId) {
    const parent = await findActiveDocumentCommentById(
      parentId,
      input.documentId,
    );
    if (!parent) {
      throw new HttpError(404, 'Parent comment not found');
    }
  }

  const saved = await createDocumentComment({
    documentId: input.documentId,
    authorId: input.userId,
    parentId,
    anchorId:
      typeof input.anchorId === 'string' && input.anchorId.trim()
        ? input.anchorId.trim()
        : null,
    content: input.content.trim(),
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

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendInviteMemberMail(input: {
  documentId: string;
  userId: string;
  emailID: unknown;
  role: unknown;
}): Promise<DocumentMemberDto> {
  const { doc, role: callerRole } = await resolveDocumentAccess(
    input.documentId,
    input.userId,
  );

  if (callerRole !== DocumentRole.OWNER) {
    throw new HttpError(403, 'Only the document owner can invite members');
  }

  if (
    input.role !== DocumentRole.EDITOR &&
    input.role !== DocumentRole.VIEWER
  ) {
    throw new HttpError(400, 'Role must be EDITOR or VIEWER');
  }

  const email =
    typeof input.emailID === 'string' ? input.emailID.trim().toLowerCase() : '';
  if (!email || !EMAIL_PATTERN.test(email)) {
    throw new HttpError(400, 'Valid emailID is required');
  }

  const targetUser = await findActiveUserByEmail(email);
  if (!targetUser) {
    throw new HttpError(404, 'No user found with that email');
  }

  if (targetUser.id === doc.ownerId) {
    throw new HttpError(400, 'Document owner already has full access');
  }

  const member = await upsertDocumentMember({
    documentId: doc.id,
    userId: targetUser.id,
    role: input.role,
  });

  const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(
    /\/$/,
    '',
  );

  await sendDocumentInviteEmail({
    to: targetUser.email,
    inviterName: doc.owner.name || doc.owner.email,
    documentName: doc.name,
    role: input.role,
    documentUrl: `${clientUrl}/doc/${doc.id}`,
  });

  return {
    id: member.id,
    userId: member.userId,
    role: member.role,
    isPinned: member.isPinned,
    user: toUserSummary(targetUser),
  };
}
