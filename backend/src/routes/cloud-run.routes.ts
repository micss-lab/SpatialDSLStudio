import { NextFunction, Request, Response, Router } from 'express';
import { AuthenticatedRequest, requireProjectCapability } from '../middleware';
import { cloudRunService } from '../services';

const asyncHandler = (fn: (req: any, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res)).catch(next);
};

/** The user's own accounts at cloud services. An answer never holds the token. */
export const cloudAccountRouter = Router();

cloudAccountRouter.get('/:provider', asyncHandler(async (req: AuthenticatedRequest, res) => {
  res.json({ success: true, data: await cloudRunService.account(req.user!.userId, req.params.provider) });
}));

cloudAccountRouter.put('/:provider', asyncHandler(async (req: AuthenticatedRequest, res) => {
  res.json({ success: true, data: await cloudRunService.connect(req.user!.userId, req.params.provider, req.body?.token) });
}));

cloudAccountRouter.delete('/:provider', asyncHandler(async (req: AuthenticatedRequest, res) => {
  await cloudRunService.disconnect(req.user!.userId, req.params.provider);
  res.json({ success: true, data: { connected: false } });
}));

/** The runs of a project. */
const router = Router({ mergeParams: true });

router.get('/', requireProjectCapability('project.read'), asyncHandler(async (req: AuthenticatedRequest, res) => {
  res.json({ success: true, data: await cloudRunService.list(req.projectContext!.projectId) });
}));

router.post('/recordings', requireProjectCapability('model.update'), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const report = await cloudRunService.importRecording(req.projectContext!.projectId, req.user!.userId, req.body || {});
  res.status(201).json({ success: true, data: report });
}));

router.post('/:provider', requireProjectCapability('codegen.execute'), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const run = await cloudRunService.start(req.projectContext!.projectId, req.user!.userId, req.params.provider, req.body || {});
  res.status(201).json({ success: true, data: run });
}));

router.post('/:runId/stop', requireProjectCapability('codegen.execute'), asyncHandler(async (req: AuthenticatedRequest, res) => {
  res.json({ success: true, data: await cloudRunService.stop(req.projectContext!.projectId, req.user!.userId, req.params.runId) });
}));

export default router;
