import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.middleware';
import {
  createComment,
  createDocument,
  deleteDocument,
  getDocumentById,
  listComments,
  listDocuments,
  sendInviteMemberMail,
  updateDocument,
} from '../services/document.service';
import { HttpError } from '../utils/http-error';
import { logger } from '../utils/logger';

function handleControllerError(
  res: Response,
  context: string,
  fallbackMessage: string,
  error: unknown,
): void {
  if (error instanceof HttpError) {
    if (error.statusCode >= 500) {
      res.locals.errorLogged = true;
      logger.error(context, error);
    }
    res.status(error.statusCode).json({
      message: error.message,
      ...error.extras,
    });
    return;
  }

  res.locals.errorLogged = true;
  logger.error(context, error);
  res.status(500).json({ message: fallbackMessage });
}

function getParamId(req: AuthenticatedRequest): string {
  const id = req.params.id;
  if (typeof id !== 'string' || !id.trim()) {
    throw new HttpError(400, 'Document ID is required');
  }
  return id;
}

export async function list(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const docs = await listDocuments({
      userId: req.user.id,
      filter:
        typeof req.query.filter === 'string' ? req.query.filter : undefined,
      search:
        typeof req.query.search === 'string' ? req.query.search : undefined,
    });

    res.json({ documents: docs });
  } catch (error) {
    handleControllerError(
      res,
      'List documents error',
      'Failed to list documents',
      error,
    );
  }
}

export async function create(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const document = await createDocument({
      userId: req.user.id,
      name: req.body?.name,
      yjsState: req.body?.yjsState,
      previewText: req.body?.previewText,
      shareAccess: req.body?.shareAccess,
    });

    res.status(201).json({ document });
  } catch (error) {
    handleControllerError(
      res,
      'Create document error',
      'Failed to create document',
      error,
    );
  }
}

export async function getById(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const document = await getDocumentById({
      documentId: getParamId(req),
      userId: req.user.id,
    });

    res.json({ document });
  } catch (error) {
    handleControllerError(
      res,
      'Get document error',
      'Failed to fetch document',
      error,
    );
  }
}

export async function update(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const document = await updateDocument({
      documentId: getParamId(req),
      userId: req.user.id,
      name: req.body?.name,
      yjsState: req.body?.yjsState,
      previewText: req.body?.previewText,
      shareAccess: req.body?.shareAccess,
      isPinned: req.body?.isPinned,
    });

    res.json({ document });
  } catch (error) {
    handleControllerError(
      res,
      'Update document error',
      'Failed to update document',
      error,
    );
  }
}

export async function remove(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    await deleteDocument({
      documentId: getParamId(req),
      userId: req.user.id,
    });

    res.json({ message: 'Document deleted' });
  } catch (error) {
    handleControllerError(
      res,
      'Delete document error',
      'Failed to delete document',
      error,
    );
  }
}

export async function getComments(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const comments = await listComments({
      documentId: getParamId(req),
      userId: req.user.id,
    });

    res.json({ comments });
  } catch (error) {
    handleControllerError(
      res,
      'List comments error',
      'Failed to load comments',
      error,
    );
  }
}

export async function addComment(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const comment = await createComment({
      documentId: getParamId(req),
      userId: req.user.id,
      content: req.body?.content,
      parentId: req.body?.parentId,
      anchorId: req.body?.anchorId,
    });

    res.status(201).json({ comment });
  } catch (error) {
    handleControllerError(
      res,
      'Create comment error',
      'Failed to add comment',
      error,
    );
  }
}

export async function inviteMember(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const member = await sendInviteMemberMail({
      documentId: getParamId(req),
      userId: req.user.id,
      emailID: req.body?.emailID ?? req.body?.email,
      role: req.body?.role,
    });

    res.status(200).json({ member });
  } catch (error) {
    handleControllerError(
      res,
      'Invite member error',
      'Failed to invite member',
      error,
    );
  }
}
