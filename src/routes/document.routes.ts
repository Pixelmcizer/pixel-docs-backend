import { Router } from 'express';
import {
  addComment,
  create,
  getById,
  getComments,
  inviteMember,
  list,
  remove,
  update,
} from '../controllers/document.controller';
import { requireAuth } from '../middleware/auth.middleware';
import { rateLimitUserApi } from '../middleware/rate-limit.middleware';

const router = Router();

router.use(requireAuth, rateLimitUserApi);

router.get('/', list);
router.post('/', create);
router.get('/:id', getById);
router.patch('/:id', update);
router.delete('/:id', remove);

router.get('/:id/comments', getComments);
router.post('/:id/comments', addComment);
router.post('/:id/invite', inviteMember);

export default router;
