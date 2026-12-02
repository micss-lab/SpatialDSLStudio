import { NextFunction, Request, Response, Router } from 'express';
import { AuthenticatedRequest, requireProjectCapability } from '../middleware';
import { arShareService } from '../services';
import { ArShareFormat } from '../services/ar-share.service';

const asyncHandler = (fn: (req: any, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res)).catch(next);
};

/** Public: a phone opens a shared scene with the link's token, without signing in. */
const router = Router();

router.get('/:token', asyncHandler(async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await arShareService.describe(req.params.token) });
}));

(['glb', 'usdz'] as ArShareFormat[]).forEach(format => {
  router.get(`/:token/scene.${format}`, asyncHandler(async (req: Request, res: Response) => {
    const file = await arShareService.readFile(req.params.token, format);
    res.set('Cache-Control', 'no-store');
    res.set('Content-Disposition', `inline; filename="${file.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
    res.type(file.mediaType).send(file.data);
  }));
});

/** Project members who can generate code create links for scenes they generated. */
export const projectArShareRouter = Router({ mergeParams: true });

projectArShareRouter.post('/', requireProjectCapability('codegen.execute'), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const share = await arShareService.create(req.params.projectId, req.user!.userId, req.body || {});
  res.status(201).json({ success: true, data: share });
}));

export default router;
