import { ProjectCheckpoint } from '../../models/lifecycle.types';

export const checkpointLabel = ({ sequence, tag }: Pick<ProjectCheckpoint, 'sequence' | 'tag'>) => (
  tag ? `#${sequence} · ${tag}` : `Checkpoint #${sequence}`
);
