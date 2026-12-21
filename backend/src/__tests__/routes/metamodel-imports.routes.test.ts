import { prismaMock } from '../helpers/prisma.mock';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { projectService } from '../../services/project.service';

jest.mock('../../services/sharing.service', () => ({
  sharingService: {
    checkAccess: jest.fn(async () => ({ hasAccess: true, isOwner: true, permission: 'EDIT' })),
    isAdmin: jest.fn(async () => false),
    deleteResourceShares: jest.fn(),
  },
}));
jest.mock('../../services/lifecycle/project-checkpoint.service', () => ({
  projectCheckpointService: {
    create: jest.fn(async () => ({ id: 'checkpoint-1', contentHash: 'sha256:checkpoint' })),
  },
}));

import metamodelRouter from '../../routes/metamodel.routes';
import modelRouter from '../../routes/model.routes';
import pipelineRouter from '../../routes/pipeline.routes';
import { errorHandler } from '../../middleware/errorHandler';

const JWT_SECRET = process.env.JWT_SECRET!;
const userId = 'user-uuid-1';
const projectId = 'ba1c2d3e-4f56-4789-8abc-def012345678';
const packageId = 'c0ffee00-0000-4000-8000-000000000001';
const metamodelId = 'c0ffee00-0000-4000-8000-000000000002';
const modelId = 'c0ffee00-0000-4000-8000-000000000003';
const token = jwt.sign({ userId, email: 'designer@example.com', role: 'DSL_DESIGNER' }, JWT_SECRET, { expiresIn: '1h' });

const BEHAVIOUR = { library: 'spatialdsl.behaviour', version: 1 };
const LIBRARY_ID = (n: number) => `b0000000-0000-4000-8000-00000000000${n}`;
const OWNER_ID = LIBRARY_ID(1);
const STATE_MACHINE_ID = LIBRARY_ID(3);
const STATE_ID = LIBRARY_ID(4);
const TRANSITION_ID = LIBRARY_ID(5);
const LIBRARY_CLASS_NAMES = ['BehaviourOwner', 'Behaviour', 'StateMachine', 'State', 'Transition', 'PetriNet', 'Place', 'NetTransition', 'Arc'];

const robot = {
  id: 'robot', name: 'Robot', eClass: 'EClass', abstract: false, superTypes: [OWNER_ID],
  attributes: [{ id: 'robot-name', name: 'name', eClass: 'EAttribute', type: 'string', required: true, many: false }],
  references: [],
};

// Rows as Postgres keeps them: the services read back what they wrote.
type Row = Record<string, any>;
const tables: Record<'metamodel' | 'model', Map<string, Row>> = { metamodel: new Map(), model: new Map() };
const columnDefaults: Record<'metamodel' | 'model', Row> = {
  metamodel: { description: null, eClass: null, enums: [], constraints: [], spatialRules: [], imports: [] },
  model: { description: null, connections: [] },
};
const matches = (row: Row, where: Row = {}) => Object.entries(where).every(([key, value]) => row[key] === value);
const picked = (row: Row, select?: Row) => structuredClone(
  select ? Object.fromEntries(Object.keys(select).filter(key => select[key]).map(key => [key, row[key]])) : row
);

beforeEach(() => {
  (['metamodel', 'model'] as const).forEach(table => {
    const rows = tables[table];
    rows.clear();
    const delegate: any = prismaMock[table];
    delegate.create.mockImplementation(async ({ data }: any) => {
      const row = { ...columnDefaults[table], ...structuredClone(data), id: data.id || randomUUID(), createdAt: new Date(), updatedAt: new Date() };
      rows.set(row.id, row);
      return picked(row);
    });
    const find = async ({ where, select }: any) => {
      const row = [...rows.values()].find(candidate => matches(candidate, where));
      return row ? picked(row, select) : null;
    };
    delegate.findFirst.mockImplementation(find);
    delegate.findUnique.mockImplementation(find);
    delegate.update.mockImplementation(async ({ where, data }: any) => {
      const row = rows.get(where.id)!;
      Object.assign(row, structuredClone(data), { updatedAt: new Date() });
      return picked(row);
    });
  });
  prismaMock.user.findUnique.mockResolvedValue({ role: 'DSL_DESIGNER' } as any);
  prismaMock.ePackage.findFirst.mockResolvedValue({ id: packageId, projectId } as any);
  prismaMock.pipelineRun.create.mockResolvedValue({ id: 'run-1', createdAt: new Date() } as any);
  prismaMock.pipelineRun.update.mockResolvedValue({} as any);
});

const app = express();
app.use(express.json());
app.use((req: any, _res: any, next: any) => {
  req.user = jwt.verify(token, JWT_SECRET);
  req.projectContext = {
    projectId, role: 'OWNER', capabilities: projectService.getCapabilities('OWNER'),
    isOwner: true, isPlatformAdmin: false, status: 'ACTIVE',
  };
  next();
});
app.use('/api/projects/:projectId/metamodels', metamodelRouter);
app.use('/api/projects/:projectId/models', modelRouter);
app.use('/api/projects/:projectId/pipelines', pipelineRouter);
app.use(errorHandler);

const api = (method: 'get' | 'post' | 'put', path: string) => (
  request(app)[method](`/api/projects/${projectId}${path}`).set('Authorization', `Bearer ${token}`)
);

describe('a metamodel that imports the Behaviour library', () => {
  it('is stored with its own classes, read back merged, and validates a model that uses both', async () => {
    const created = await api('post', '/metamodels').send({
      id: metamodelId, name: 'Fleet DSL', uri: 'urn:fleet', prefix: 'fleet', conformsTo: packageId,
      classes: [robot], imports: [BEHAVIOUR],
    });
    expect(created.status).toBe(201);
    expect(tables.metamodel.get(metamodelId)).toMatchObject({ classes: [robot], imports: [BEHAVIOUR] });

    const read = await api('get', `/metamodels/${metamodelId}`);
    expect(read.status).toBe(200);
    expect(read.body.data.imports).toEqual([BEHAVIOUR]);
    expect(read.body.data.classes.map((metaClass: any) => metaClass.name)).toEqual(['Robot', ...LIBRARY_CLASS_NAMES]);
    expect(read.body.data.classes[0]).toEqual(robot);
    expect(read.body.data.classes.slice(1).every((metaClass: any) => (
      metaClass.importedFrom.library === BEHAVIOUR.library && metaClass.importedFrom.version === BEHAVIOUR.version
    ))).toBe(true);

    // The client sends back every class it shows, library copies included.
    const speed = { id: 'robot-speed', name: 'speed', eClass: 'EAttribute', type: 'number', required: false, many: false };
    const editedRobot = { ...robot, attributes: [...robot.attributes, speed] };
    const updated = await api('put', `/metamodels/${metamodelId}`).send({
      name: 'Fleet DSL 2',
      classes: [editedRobot, ...read.body.data.classes.slice(1)],
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.classes.map((metaClass: any) => metaClass.name)).toEqual(['Robot', ...LIBRARY_CLASS_NAMES]);
    expect(updated.body.data.classes[0]).toEqual(editedRobot);
    const stored = tables.metamodel.get(metamodelId)!;
    expect(stored.name).toBe('Fleet DSL 2');
    expect(stored.classes).toEqual([editedRobot]);
    expect(stored.imports).toEqual([BEHAVIOUR]);

    const readOnly = await api('put', `/metamodels/${metamodelId}/classes/${STATE_ID}`).send({ name: 'Mode' });
    expect(readOnly.status).toBe(400);
    expect(readOnly.body.error).toContain('comes from library spatialdsl.behaviour version 1, which is read-only');

    const model = await api('post', '/models').send({
      id: modelId, name: 'Fleet', metamodelId, conformsTo: metamodelId,
      elements: [
        { id: 'r1', modelElementId: 'robot', style: { name: 'R1', speed: 1.5 }, references: { behaviour: 'patrol' } },
        {
          id: 'patrol', modelElementId: STATE_MACHINE_ID, style: { name: 'Patrol', Default: true },
          references: { states: ['idle', 'busy'], transitions: ['go', 'back'] },
        },
        { id: 'idle', modelElementId: STATE_ID, style: { name: 'Idle', Initial: true }, references: {} },
        { id: 'busy', modelElementId: STATE_ID, style: { name: 'Busy', Initial: false }, references: {} },
        { id: 'go', modelElementId: TRANSITION_ID, style: { name: 'Go', Guard: '', Action: '' }, references: { source: 'idle', target: 'busy' } },
        { id: 'back', modelElementId: TRANSITION_ID, style: { name: 'Back', Guard: '', Action: '' }, references: { source: 'busy', target: 'idle' } },
      ],
    });
    expect(model.status).toBe(201);

    const run = await api('post', '/pipelines/runs').send({
      name: 'Validate fleet', steps: [{ id: 'validate', kind: 'validate-model', modelId }],
    });
    expect(run.status).toBe(201);
    const issues: any[] = run.body.data.results[0].output.issues;
    // The behaviour analysis still looks for the Smart Warehouse class names, such as StateTransition.
    expect(issues.filter(issue => !issue.location.startsWith('behaviourAnalysis'))).toEqual([]);

    tables.model.get(modelId)!.elements[0].references.behaviour = 'idle';
    const wrong = await api('post', '/pipelines/runs').send({
      name: 'Validate fleet', steps: [{ id: 'validate', kind: 'validate-model', modelId }],
    });
    expect(wrong.body.data.status).toBe('FAILED');
    expect(wrong.body.data.results[0].output.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ elementId: 'r1', message: `Robot.behaviour targets incompatible metaclass ${STATE_ID}` }),
    ]));
  });

  it('refuses an import of a library version that Studio does not have', async () => {
    const res = await api('post', '/metamodels').send({
      id: metamodelId, name: 'Fleet DSL', uri: 'urn:fleet', prefix: 'fleet', conformsTo: packageId,
      classes: [robot], imports: [{ library: 'spatialdsl.behaviour', version: 2 }],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('imports[0] names library spatialdsl.behaviour version 2, which Studio does not have');
    expect(tables.metamodel.size).toBe(0);
  });
});
