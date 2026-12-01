import { Router, Response, NextFunction } from 'express';
import { body, param, query } from 'express-validator';
import {
  AuthenticatedRequest,
  requireProjectCapability,
  validate,
} from '../middleware';
import { projectCheckpointBranchService, projectCheckpointService } from '../services';

const router = Router({ mergeParams: true });
const asyncHandler = (fn: Function) => (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => Promise.resolve(fn(req, res, next)).catch(next);

router.get('/graph', requireProjectCapability('project.read'), asyncHandler(async (
  req: AuthenticatedRequest,
  res: Response
) => {
  const manifest = await projectCheckpointService.buildManifest(req.projectContext!.projectId);
  res.json({ success: true, data: manifest });
}));

router.get('/checkpoints', requireProjectCapability('project.read'), asyncHandler(async (
  req: AuthenticatedRequest,
  res: Response
) => {
  const checkpoints = await projectCheckpointService.list(req.projectContext!.projectId);
  res.json({ success: true, data: checkpoints });
}));

router.post(
  '/checkpoints',
  requireProjectCapability('checkpoint.create'),
  validate([
    body('tag').optional().isString().trim().isLength({ min: 1, max: 100 }),
    body('message').optional().isString().trim().isLength({ max: 1000 }),
  ]),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const checkpoint = await projectCheckpointService.create(
      req.projectContext!.projectId,
      req.user!.userId,
      req.body
    );
    res.status(201).json({ success: true, data: checkpoint });
  })
);

const mergeInputRules = [
  body('baseCheckpointId').isString().bail().isUUID(),
  body('sourceCheckpointId').isString().bail().isUUID(),
  body('targetCheckpointId').isString().bail().isUUID(),
  body('resolutions').optional().isObject(),
  body('resolutions.artifacts').optional().isArray(),
  body('resolutions.artifacts.*.type').isString(),
  body('resolutions.artifacts.*.id').isString().notEmpty(),
  body('resolutions.artifacts.*.keep').isIn(['source', 'target']),
  body('resolutions.project').optional().isArray(),
  body('resolutions.project.*.field').isIn(['name', 'description']),
  body('resolutions.project.*.keep').isIn(['source', 'target']),
];

router.post(
  '/checkpoints/merge-preview',
  requireProjectCapability('project.read'),
  validate(mergeInputRules),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { baseCheckpointId, sourceCheckpointId, targetCheckpointId, resolutions } = req.body;
    const preview = await projectCheckpointService.previewMerge(
      req.projectContext!.projectId, baseCheckpointId, sourceCheckpointId, targetCheckpointId, resolutions
    );
    res.json({ success: true, data: preview });
  })
);

router.get(
  '/checkpoints/:checkpointId',
  requireProjectCapability('project.read'),
  validate([param('checkpointId').isUUID(), query('against').optional().isString()]),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const checkpoint = await projectCheckpointService.get(
      req.projectContext!.projectId,
      req.params.checkpointId
    );
    res.json({ success: true, data: checkpoint });
  })
);

router.get(
  '/checkpoints/:checkpointId/diff',
  requireProjectCapability('project.read'),
  validate([param('checkpointId').isUUID(), query('against').optional().isString()]),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const diff = await projectCheckpointService.diff(
      req.projectContext!.projectId,
      req.params.checkpointId,
      typeof req.query.against === 'string' ? req.query.against : undefined
    );
    res.json({ success: true, data: diff });
  })
);

router.get(
  '/checkpoints/:checkpointId/restore-preview',
  requireProjectCapability('checkpoint.restore'),
  validate([param('checkpointId').isUUID()]),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const preview = await projectCheckpointService.previewRestore(
      req.projectContext!.projectId, req.params.checkpointId
    );
    res.json({ success: true, data: preview });
  })
);

router.post(
  '/checkpoints/:checkpointId/fork',
  requireProjectCapability('checkpoint.fork'),
  validate([
    param('checkpointId').isUUID(),
    body('name').isString().trim().notEmpty(),
    body('confirmContentHash').isString().matches(/^sha256:[a-f0-9]{64}$/),
  ]),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const fork = await projectCheckpointService.fork(
      req.projectContext!.projectId,
      req.params.checkpointId,
      req.body.name,
      req.body.confirmContentHash,
      req.user!.userId
    );
    res.status(201).json({ success: true, data: fork });
  })
);

router.post(
  '/checkpoints/:checkpointId/restore-with-recovery',
  requireProjectCapability('checkpoint.restore'),
  validate([
    param('checkpointId').isUUID(),
    body('confirmContentHash').isString().matches(/^sha256:[a-f0-9]{64}$/),
    body('expectedCurrentHash').isString().matches(/^sha256:[a-f0-9]{64}$/),
  ]),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const result = await projectCheckpointService.restoreWithRecovery(
      req.projectContext!.projectId,
      req.params.checkpointId,
      req.body.confirmContentHash,
      req.body.expectedCurrentHash,
      req.user!.userId
    );
    res.json({ success: true, data: result });
  })
);

router.post(
  '/checkpoints/:checkpointId/restore',
  requireProjectCapability('checkpoint.restore'),
  validate([
    param('checkpointId').isUUID(),
    body('confirmContentHash').isString().notEmpty(),
  ]),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const manifest = await projectCheckpointService.restore(
      req.projectContext!.projectId,
      req.params.checkpointId,
      req.body.confirmContentHash
    );
    res.json({ success: true, data: manifest });
  })
);

router.get('/branches', requireProjectCapability('project.read'), asyncHandler(async (
  req: AuthenticatedRequest,
  res: Response
) => {
  const branches = await projectCheckpointBranchService.list(req.projectContext!.projectId);
  res.json({ success: true, data: branches });
}));

router.post(
  '/branches',
  requireProjectCapability('checkpoint.create'),
  validate([
    body('name').isString().trim().isLength({ min: 1, max: 100 }),
    body('baseCheckpointId').isUUID(),
  ]),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const branch = await projectCheckpointBranchService.create(
      req.projectContext!.projectId, req.body.baseCheckpointId, req.body.name, req.user!.userId
    );
    res.status(201).json({ success: true, data: branch });
  })
);

router.post(
  '/branches/:branchId/checkpoints',
  requireProjectCapability('checkpoint.create'),
  validate([
    param('branchId').isUUID(),
    body('expectedRevision').isInt({ min: 1, max: 2147483647 }).toInt(),
    body('message').optional().isString().trim().isLength({ max: 1000 }),
  ]),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const branch = await projectCheckpointBranchService.save(
      req.projectContext!.projectId, req.params.branchId, req.body.expectedRevision, req.user!.userId, req.body.message
    );
    res.status(201).json({ success: true, data: branch });
  })
);

router.post(
  '/branches/:branchId/merge',
  requireProjectCapability('checkpoint.create'),
  validate([
    param('branchId').isUUID(),
    body('sourceBranchId').isString().isUUID(),
    ...mergeInputRules,
    body('confirmContentHash').isString().matches(/^sha256:[a-f0-9]{64}$/),
  ]),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const branch = await projectCheckpointBranchService.applyMerge(
      req.projectContext!.projectId, req.params.branchId, req.body, req.user!.userId
    );
    res.status(201).json({ success: true, data: branch });
  })
);

export default router;
