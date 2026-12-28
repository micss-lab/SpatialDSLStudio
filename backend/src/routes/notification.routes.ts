import { NextFunction, Request, Response, Router } from 'express';
import { AuthenticatedRequest } from '../middleware';
import { notificationService } from '../services';

const asyncHandler = (fn: (req: any, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res)).catch(next);
};

const router = Router();

router.get('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  res.json({ success: true, data: await notificationService.list(req.user!.userId) });
}));

router.post('/read', asyncHandler(async (req: AuthenticatedRequest, res) => {
  await notificationService.markAllRead(req.user!.userId);
  res.json({ success: true, data: null });
}));

export default router;
