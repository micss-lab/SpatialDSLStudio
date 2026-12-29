import { NextFunction, Request, Response, Router } from 'express';
import { ApiError } from '../middleware';
import { modelLibraryService } from '../services';

const router = Router();

router.get('/*', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const relativePath = (req.params as Record<string, string>)[0] || '';
    if (relativePath.endsWith('/')) {
      res.json({ files: await modelLibraryService.list(relativePath) });
      return;
    }
    const file = await modelLibraryService.read(relativePath);
    if (!file) throw new ApiError(404, `The 3D model library has no ${relativePath}`);
    res.set('Cache-Control', 'private, max-age=3600');
    res.type(file.mediaType).send(Buffer.from(file.data));
  } catch (error) {
    next(error);
  }
});

export default router;
