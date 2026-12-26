import fs from 'fs';
import path from 'path';
import { mockReset } from 'jest-mock-extended';
import { Metamodel } from '../../../../shared/types';
import { prismaMock } from '../helpers/prisma.mock';
import { metamodelEvolutionService } from '../../services/lifecycle/metamodel-evolution.service';
import { projectCheckpointService } from '../../services/lifecycle/project-checkpoint.service';
import { withImports } from '../../../../shared/libraries';

const projectId = 'project-uuid-1';
const metamodelId = 'metamodel-uuid-1';
const userId = 'user-uuid-1';

const currentMetamodel: Metamodel = {
  id: metamodelId,
  name: 'Warehouse DSL',
  description: 'Warehouse language',
  eClass: '',
  uri: 'urn:warehouse',
  prefix: 'wh',
  conformsTo: 'package-uuid-1',
  classes: [{
    id: 'robot-class',
    name: 'Robot',
    description: '',
    eClass: '',
    abstract: false,
    superTypes: [],
    attributes: [{
      id: 'speed-attribute',
      name: 'speed',
      description: '',
      eClass: '',
      type: 'number',
      required: false,
      many: false,
    }],
    references: [],
  }],
  enums: [],
  constraints: [],
};

const metamodelRow = {
  id: metamodelId,
  projectId,
  name: currentMetamodel.name,
  description: currentMetamodel.description,
  eClass: null,
  uri: currentMetamodel.uri,
  prefix: currentMetamodel.prefix,
  conformsToId: currentMetamodel.conformsTo,
  classes: currentMetamodel.classes,
  enums: [],
  constraints: [],
  userId,
  createdAt: new Date('2026-07-20T00:00:00.000Z'),
  updatedAt: new Date('2026-07-23T00:00:00.000Z'),
};

const modelRow = {
  id: 'model-uuid-1',
  projectId,
  name: 'Warehouse A',
  conformsToId: metamodelId,
  metamodelId,
  elements: [{
    id: 'robot-1',
    modelElementId: 'robot-class',
    style: { speed: 12 },
    references: {},
  }],
  connections: [],
  userId,
  createdAt: new Date('2026-07-20T00:00:00.000Z'),
  updatedAt: new Date('2026-07-23T00:00:00.000Z'),
};

const renamedMetamodel = (): Metamodel => ({
  ...currentMetamodel,
  classes: currentMetamodel.classes.map(metaClass => ({
    ...metaClass,
    attributes: metaClass.attributes.map(attribute => ({
      ...attribute,
      name: 'maximumSpeed',
    })),
  })),
});

const mockContext = (): void => {
  prismaMock.metamodel.findFirst.mockResolvedValue(metamodelRow as any);
  prismaMock.model.findMany.mockResolvedValue([modelRow] as any);
  prismaMock.diagram.findMany.mockResolvedValue([]);
  prismaMock.viewpoint.findMany.mockResolvedValue([]);
  prismaMock.transformationRule.findMany.mockResolvedValue([]);
  prismaMock.codeGenerationProject.findMany.mockResolvedValue([]);
  prismaMock.testCase.findMany.mockResolvedValue([]);
};

beforeEach(() => {
  mockReset(prismaMock);
  jest.restoreAllMocks();
  mockContext();
});

describe('MetamodelEvolutionService', () => {
  it('classifies stable-ID feature renames and type changes as breaking', () => {
    const next = renamedMetamodel();
    next.classes[0].attributes[0].type = 'string';

    expect(metamodelEvolutionService.compare(currentMetamodel, next)).toEqual([
      expect.objectContaining({
        kind: 'attribute-renamed',
        classId: 'robot-class',
        featureId: 'speed-attribute',
        breaking: true,
      }),
      expect.objectContaining({
        kind: 'attribute-type-changed',
        classId: 'robot-class',
        featureId: 'speed-attribute',
        breaking: true,
      }),
    ]);
  });

  it('requires an explicit rename rule when instances contain old attribute values', async () => {
    const withoutRule = await metamodelEvolutionService.preview(
      projectId,
      metamodelId,
      renamedMetamodel()
    );
    expect(withoutRule.blockers).toContain(
      'Attribute speed has instance values; add a rename-attribute rule to maximumSpeed'
    );

    const withRule = await metamodelEvolutionService.preview(
      projectId,
      metamodelId,
      renamedMetamodel(),
      [{
        kind: 'rename-attribute',
        classId: 'robot-class',
        featureId: 'speed-attribute',
        fromName: 'speed',
        toName: 'maximumSpeed',
      }]
    );
    expect(withRule.blockers).toEqual([]);
    expect(withRule.impacts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        artifact: { type: 'model', id: 'model-uuid-1' },
        affectedElementIds: ['robot-1'],
      }),
    ]));
  });

  it('blocks class deletion unless instance deletion is explicitly authorized', async () => {
    const next = { ...currentMetamodel, classes: [] };
    const blocked = await metamodelEvolutionService.preview(projectId, metamodelId, next);
    expect(blocked.blockers).toContain(
      'Class Robot has 1 instance(s); add a remove-class rule with deleteInstances=true'
    );

    const allowed = await metamodelEvolutionService.preview(projectId, metamodelId, next, [{
      kind: 'remove-class',
      classId: 'robot-class',
      deleteInstances: true,
    }]);
    expect(allowed.blockers).toEqual([]);
  });

  it('blocks removing a class that a spatial rule still references', async () => {
    const stationClass = { ...currentMetamodel.classes[0], id: 'station-class', name: 'Station', attributes: [] };
    const rule = {
      id: 'rule-1',
      name: 'Robots near stations',
      kind: 'maxDistance' as const,
      sourceClassId: 'robot-class',
      targetClassId: 'station-class',
      distanceMm: 5000,
      severity: 'error' as const,
    };
    prismaMock.metamodel.findFirst.mockResolvedValue({
      ...metamodelRow,
      classes: [...currentMetamodel.classes, stationClass],
      spatialRules: [rule],
    } as any);

    const report = await metamodelEvolutionService.preview(projectId, metamodelId, {
      ...currentMetamodel,
      spatialRules: [rule],
    });

    expect(report.changes).toEqual([expect.objectContaining({ kind: 'class-removed', classId: 'station-class', breaking: true })]);
    expect(report.blockers).toContain(
      'Spatial rule Robots near stations references removed class Station; update or delete the rule before applying this evolution'
    );

    const withoutRule = await metamodelEvolutionService.preview(projectId, metamodelId, currentMetamodel);
    expect(withoutRule.blockers).toEqual([]);
  });

  it('blocks a spatial rule on a class with placement None and rejects an unknown placement', async () => {
    const rule = {
      id: 'rule-1', name: 'Robots apart', kind: 'noOverlap' as const,
      sourceClassId: 'robot-class', targetClassId: 'robot-class', severity: 'error' as const,
    };
    const withPlacement = (placement: unknown): Metamodel => ({
      ...currentMetamodel,
      classes: currentMetamodel.classes.map(metaClass => ({ ...metaClass, placement: placement as any })),
      spatialRules: [rule],
    });

    expect((await metamodelEvolutionService.preview(projectId, metamodelId, withPlacement('3d'))).blockers).toEqual([]);
    expect((await metamodelEvolutionService.preview(projectId, metamodelId, withPlacement('none'))).blockers).toContain(
      'Spatial rule Robots apart references class Robot, which has placement None; give the class placement 2D or 3D, or update the rule'
    );
    await expect(metamodelEvolutionService.preview(projectId, metamodelId, withPlacement('flat')))
      .rejects.toThrow('classes[0].placement must be none, 2d or 3d');
  });

  it('blocks an evolution whose spatial rules are not valid rules', async () => {
    const report = await metamodelEvolutionService.preview(projectId, metamodelId, {
      ...currentMetamodel,
      spatialRules: [
        { id: 'rule-1', name: 'Gap', kind: 'minClearance', sourceClassId: 'robot-class', targetClassId: 'robot-class', severity: 'error' },
        { id: 'rule-1', name: 'Apart', kind: 'noOverlap', sourceClassId: 'robot-class', targetClassId: 'robot-class', severity: 'error' },
      ] as any,
    });

    expect(report.blockers).toEqual(expect.arrayContaining([
      'spatialRules[0].distanceMm is required for minClearance',
      expect.stringContaining('duplicate'),
    ]));
  });

  it('keeps the fingerprint of rule-free metamodels and changes it when rules change', async () => {
    const plain = await metamodelEvolutionService.preview(projectId, metamodelId, currentMetamodel);
    const emptyRules = await metamodelEvolutionService.preview(projectId, metamodelId, { ...currentMetamodel, spatialRules: [] });
    const withRule = await metamodelEvolutionService.preview(projectId, metamodelId, {
      ...currentMetamodel,
      spatialRules: [{
        id: 'rule-1', name: 'Robots apart', kind: 'noOverlap', sourceClassId: 'robot-class',
        targetClassId: 'robot-class', severity: 'error',
      }],
    });

    expect(emptyRules.targetHash).toBe(plain.targetHash);
    expect(plain.sourceHash).toBe(plain.targetHash);
    expect(withRule.targetHash).not.toBe(plain.targetHash);
  });

  it('evolves a metamodel that imports a library without letting it change the library classes', async () => {
    const imports = [{ library: 'spatialdsl.behaviour', version: 1 }];
    const robot = { ...currentMetamodel.classes[0], superTypes: ['b0000000-0000-4000-8000-000000000001'] };
    prismaMock.metamodel.findFirst.mockResolvedValue({ ...metamodelRow, classes: [robot], imports } as any);
    const current = await metamodelEvolutionService.preview(projectId, metamodelId, {
      ...currentMetamodel, classes: [robot], imports,
    });
    expect(current.changes).toEqual([]);
    expect(current.sourceHash).toBe(current.targetHash);

    const loaded = withImports({ ...currentMetamodel, classes: [robot], imports });
    const editedCopy = {
      ...loaded,
      classes: loaded.classes.map(metaClass => (metaClass.name === 'State' ? { ...metaClass, abstract: true, name: 'Mode' } : metaClass)),
    };
    const preview = await metamodelEvolutionService.preview(projectId, metamodelId, editedCopy);
    expect(preview.changes).toEqual([]);

    await expect(metamodelEvolutionService.preview(projectId, metamodelId, { ...loaded, imports: [] }))
      .rejects.toThrow('Robot has unknown supertype b0000000-0000-4000-8000-000000000001');

    await expect(metamodelEvolutionService.preview(projectId, metamodelId, {
      ...loaded, imports: [{ library: 'spatialdsl.behaviour', version: 5 }],
    })).rejects.toThrow('nextMetamodel.imports[0] names library spatialdsl.behaviour version 5, which Studio does not have');

    jest.spyOn(projectCheckpointService, 'create').mockResolvedValue({
      id: 'checkpoint-uuid-1', projectId, sequence: 1, contentHash: 'sha256:checkpoint', createdById: userId,
      createdAt: '2026-12-21T12:00:00.000Z',
    });
    (prismaMock.$transaction as any).mockImplementation(async (operation: Function) => operation(prismaMock));
    (prismaMock.metamodelMigration.create as any).mockResolvedValue({
      id: 'migration-uuid-1', projectId, metamodelId, sourceCheckpointId: 'checkpoint-uuid-1',
      sourceHash: preview.sourceHash, targetHash: preview.targetHash, status: 'APPLIED', changeSet: [],
      impactReport: preview, migrationReport: {}, createdById: userId,
      createdAt: new Date('2026-12-21T12:00:00.000Z'), appliedAt: new Date('2026-12-21T12:00:01.000Z'),
    });
    await metamodelEvolutionService.apply(projectId, metamodelId, {
      nextMetamodel: editedCopy, expectedSourceHash: preview.sourceHash, rules: [],
    }, userId);

    expect(prismaMock.metamodel.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: metamodelId },
      data: expect.objectContaining({ classes: [robot], enums: [], imports }),
    }));
  });

  it('rejects a stale expected source hash before creating a recovery checkpoint', async () => {
    const checkpointSpy = jest.spyOn(projectCheckpointService, 'create');

    await expect(metamodelEvolutionService.apply(
      projectId,
      metamodelId,
      {
        nextMetamodel: renamedMetamodel(),
        expectedSourceHash: 'sha256:stale',
        rules: [],
      },
      userId
    )).rejects.toThrow('Metamodel changed after the preview');
    expect(checkpointSpy).not.toHaveBeenCalled();
  });

  it.each([false, true])('checkpoints and transactionally migrates attribute values (inherited: %s)', async inherited => {
    const next = renamedMetamodel();
    if (inherited) {
      const subclass = { ...currentMetamodel.classes[0], id: 'mobile-robot', name: 'MobileRobot', superTypes: ['robot-class'], attributes: [] };
      next.classes.push(subclass);
      prismaMock.metamodel.findFirst.mockResolvedValue({ ...metamodelRow, classes: [...currentMetamodel.classes, subclass] } as any);
      prismaMock.model.findMany.mockResolvedValue([{ ...modelRow,
        elements: [{ ...modelRow.elements[0], modelElementId: subclass.id }],
      }] as any);
    }
    const rules = [{
      kind: 'rename-attribute' as const,
      classId: 'robot-class',
      featureId: 'speed-attribute',
      fromName: 'speed',
      toName: 'maximumSpeed',
    }];
    const preview = await metamodelEvolutionService.preview(
      projectId,
      metamodelId,
      next,
      rules
    );
    jest.spyOn(projectCheckpointService, 'create').mockResolvedValue({
      id: 'checkpoint-uuid-1',
      projectId,
      sequence: 1,
      tag: 'before-speed-rename',
      contentHash: 'sha256:checkpoint',
      createdById: userId,
      createdAt: '2026-07-23T12:00:00.000Z',
    });
    (prismaMock.$transaction as any).mockImplementation(async (operation: Function) => operation(prismaMock));
    (prismaMock.metamodelMigration.create as any).mockResolvedValue({
      id: 'migration-uuid-1',
      projectId,
      metamodelId,
      sourceCheckpointId: 'checkpoint-uuid-1',
      sourceHash: preview.sourceHash,
      targetHash: preview.targetHash,
      status: 'APPLIED',
      changeSet: preview.changes,
      impactReport: preview,
      migrationReport: {},
      createdById: userId,
      createdAt: new Date('2026-07-23T12:00:00.000Z'),
      appliedAt: new Date('2026-07-23T12:00:01.000Z'),
    });

    const result = await metamodelEvolutionService.apply(
      projectId,
      metamodelId,
      {
        nextMetamodel: next,
        expectedSourceHash: preview.sourceHash,
        rules,
        checkpointTag: 'before-speed-rename',
      },
      userId
    );

    expect(result.status).toBe('APPLIED');
    expect(result.sourceCheckpointId).toBe('checkpoint-uuid-1');
    expect(result.migratedModels).toEqual([{
      modelId: 'model-uuid-1',
      changedElements: 1,
      deletedElements: 0,
    }]);
    expect(prismaMock.model.update).toHaveBeenCalledWith({
      where: { id: 'model-uuid-1' },
      data: {
        elements: [expect.objectContaining({ style: { maximumSpeed: 12 } })],
        connections: [],
      },
    });
    expect(prismaMock.metamodel.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: metamodelId },
      data: expect.objectContaining({ classes: next.classes }),
    }));
  });

  it('rejects an apply if a concurrent model edit would make the rename overwrite a value', async () => {
    const next = renamedMetamodel();
    const rules = [{ kind: 'rename-attribute' as const, classId: 'robot-class', featureId: 'speed-attribute', fromName: 'speed', toName: 'maximumSpeed' }];
    const preview = await metamodelEvolutionService.preview(projectId, metamodelId, next, rules);
    prismaMock.model.findMany
      .mockResolvedValueOnce([modelRow] as any)
      .mockResolvedValueOnce([{ ...modelRow, elements: [{ ...modelRow.elements[0], style: { speed: 12, maximumSpeed: 30 } }] }] as any);
    jest.spyOn(projectCheckpointService, 'create').mockResolvedValue({ id: 'checkpoint-1' } as any);
    (prismaMock.$transaction as any).mockImplementation(async (operation: Function) => operation(prismaMock));
    prismaMock.metamodelMigration.create.mockResolvedValue({ id: 'failed-migration' } as any);

    await expect(metamodelEvolutionService.apply(projectId, metamodelId, {
      nextMetamodel: next, expectedSourceHash: preview.sourceHash, rules,
    }, userId)).rejects.toThrow('would overwrite existing instance values');
    expect(prismaMock.model.update).not.toHaveBeenCalled();
    expect(prismaMock.metamodel.update).not.toHaveBeenCalled();
  });

  it('blocks deleting a class while surviving elements still reference its instances', async () => {
    const host = { ...currentMetamodel.classes[0], id: 'host', name: 'Host', attributes: [], references: [{
      id: 'peer', name: 'peer', eClass: '', target: 'host', containment: false, cardinality: { lowerBound: 0, upperBound: 1 },
    }] };
    prismaMock.metamodel.findFirst.mockResolvedValue({ ...metamodelRow, classes: [host, { ...currentMetamodel.classes[0], superTypes: ['host'] }] } as any);
    prismaMock.model.findMany.mockResolvedValue([{ ...modelRow, elements: [modelRow.elements[0], {
      id: 'server', modelElementId: 'host', style: {}, references: { peer: 'robot-1' },
    }] }] as any);

    const report = await metamodelEvolutionService.preview(projectId, metamodelId, { ...currentMetamodel, classes: [host] }, [
      { kind: 'remove-class', classId: 'robot-class', deleteInstances: true },
    ]);
    expect(report.blockers).toEqual([expect.stringContaining('links surviving elements to instances of removed classes')]);
  });

  it('blocks a rename only for a generator that reads the name from the model', async () => {
    const root = path.resolve(__dirname, '../../../..');
    const controller = JSON.parse(fs.readFileSync(path.join(root, 'frontend/src/examples/data/behaviour-controller-project.json'), 'utf8'));
    const blockersFor = async (names: { class?: string; attribute?: string }, templates: Array<Record<string, unknown>>) => {
      const named = (className: string, attribute: string): Metamodel => ({
        ...currentMetamodel,
        classes: currentMetamodel.classes.map(metaClass => ({
          ...metaClass, name: className, attributes: metaClass.attributes.map(item => ({ ...item, name: attribute })),
        })),
      });
      const before = named(names.class || 'Pump', names.attribute || 'Speed');
      const next = named(names.class ? `${names.class}X` : 'Pump', names.attribute ? `${names.attribute}X` : 'Speed');
      prismaMock.metamodel.findFirst.mockResolvedValue({ ...metamodelRow, classes: before.classes } as any);
      prismaMock.model.findMany.mockResolvedValue([]);
      prismaMock.codeGenerationProject.findMany.mockResolvedValue([{ id: 'g', name: 'Mine', templates }] as any);
      return (await metamodelEvolutionService.preview(projectId, metamodelId, next)).blockers;
    };
    const blocked = ['Generator Mine must be updated before applying this breaking evolution'];
    const text = (templateContent: string, outputPattern = 'out.txt') => [{ templateContent, outputPattern }];

    for (const names of [{ class: 'Device' }, { class: 'Controller' }, { attribute: 'name' }, { attribute: 'state' }, { attribute: 'time' }]) {
      expect(await blockersFor(names, controller.templates)).toEqual([]);
    }
    expect(await blockersFor({ class: 'Device' }, text('Device {{! Device }}{{{{raw}}}}{{Device}}{{{{/raw}}}} {{DeviceList}} {{model.Device}}'))).toEqual([]);
    expect(await blockersFor({ attribute: 'Speed' }, text('{{settings.Speed}} {{#each behaviourCode.nets}}{{Speed}}{{/each}}'))).toEqual([]);

    for (const use of [
      '{{#each elementsByClassName.Device}}{{/each}}', '{{#each Device}}{{/each}}', '{{countByClassName "Device"}}',
      '{{#each elements}}{{#if (eq metaClassName "Device")}}x{{/if}}{{/each}}', '{{#each broken}}{{Device}}',
    ]) expect(await blockersFor({ class: 'Device' }, text(use))).toEqual(blocked);
    for (const use of [
      '{{#each elements}}{{name}}{{/each}}', '{{#each elementsByClassName.Pump}}{{#each tasks}}{{../name}}{{/each}}{{/each}}', '{{Pump.[0].style.name}}',
      '{{#each behaviourCode.nets}}{{#each transitions}}{{params.name.id}}{{/each}}{{/each}}', '{{#each behaviourCode.nets}}{{#each @root.elements}}{{name}}{{/each}}{{/each}}',
    ]) expect(await blockersFor({ attribute: 'name' }, text(use))).toEqual(blocked);
    expect(await blockersFor({ attribute: 'name' }, text('', '{{Pump.name}}.txt'))).toEqual(blocked);
    const setting = (mainClass: string) => [{ templateContent: '{{settings.mainClass}}', outputPattern: 'out.txt', settings: { mainClass } }];
    expect(await blockersFor({ class: 'Device' }, setting('Device'))).toEqual(blocked);
    expect(await blockersFor({ class: 'Device' }, setting('DeviceList'))).toEqual([]);
  });
});

