import fs from 'fs';
import path from 'path';
import { mockReset } from 'jest-mock-extended';
import { Metamodel, Model } from '../../../../shared/types';
import { prismaMock } from '../helpers/prisma.mock';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';
import { modelValidationEngine } from '../../services/pipeline/model-validation.engine';
import { testExecutionEngine } from '../../services/pipeline/test-execution.engine';
import { transformationEngine } from '../../services/pipeline/transformation.engine';
import { evaluateSpatialRules } from '../../../../shared/spatial-rules';
import { withImports } from '../../../../shared/libraries';

// Example files are read at run time rather than imported: the backend build
// compiles src/ (tests included) in an image without frontend/ or examples/.
const readRepoJson = (relativePath: string): unknown => JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../..', relativePath), 'utf8')
);

const projectId = 'project-uuid-1';

const metamodel: Metamodel = {
  id: 'metamodel-uuid-1',
  name: 'Robot DSL',
  eClass: '',
  uri: 'urn:robot',
  prefix: 'robot',
  conformsTo: 'package-uuid-1',
  classes: [
    {
      id: 'robot-class',
      name: 'Robot',
      eClass: '',
      abstract: false,
      placement: '3d',
      superTypes: [],
      attributes: [
        { id: 'name-attribute', name: 'name', eClass: '', type: 'string', required: true, many: false },
        { id: 'status-attribute', name: 'status', eClass: '', type: 'string', required: false, many: false },
      ],
      references: [{
        id: 'target-reference',
        name: 'target',
        eClass: '',
        target: 'station-class',
        containment: false,
        cardinality: { lowerBound: 0, upperBound: 1 },
      }],
    },
    {
      id: 'station-class',
      name: 'Station',
      eClass: '',
      abstract: false,
      placement: '3d',
      superTypes: [],
      attributes: [],
      references: [],
    },
  ],
};

const model = (): Model => ({
  id: 'model-uuid-1',
  name: 'Robot Fleet',
  metamodelId: metamodel.id,
  conformsTo: metamodel.id,
  elements: [
    {
      id: 'robot-1',
      modelElementId: 'robot-class',
      style: { name: 'Alpha', status: 'idle' },
      references: { target: 'station-1' },
      placement: { position: { x: 1000, y: 2000, z: 3000 } },
    },
    {
      id: 'station-1',
      modelElementId: 'station-class',
      style: {},
      references: {},
    },
  ],
  connections: [],
});

beforeEach(() => {
  mockReset(prismaMock);
});

describe('headless pipeline engines', () => {
  it('validates metamodel conformance, attribute types, references, and spatial data', () => {
    expect(modelValidationEngine.validate(model(), metamodel)).toEqual({ valid: true, issues: [] });

    const invalid = model();
    invalid.elements[0].style.name = 42;
    invalid.elements[0].references.target = 'missing-station';
    invalid.elements[0].placement = { position: { x: 0, y: 0, z: Number.NaN } };
    const result = modelValidationEngine.validate(invalid, metamodel);

    expect(result.valid).toBe(false);
    expect(result.issues.map(issue => issue.message)).toEqual(expect.arrayContaining([
      'Robot.name has an invalid value',
      'Robot.target targets missing element missing-station',
      'elements[robot-1].placement.position.z must be a finite number',
    ]));
  });

  it('reports metamodel spatial rules with the same issues as the shared evaluator', () => {
    const withRules: Metamodel = {
      ...metamodel,
      spatialRules: [{
        id: 'robots-apart',
        name: 'Robots apart',
        kind: 'noOverlap',
        sourceClassId: 'robot-class',
        targetClassId: 'robot-class',
        severity: 'error',
      }, {
        id: 'robot-spacing',
        name: 'Robot spacing',
        kind: 'minClearance',
        sourceClassId: 'robot-class',
        targetClassId: 'robot-class',
        distanceMm: 500,
        mode: 'plan',
        severity: 'warning',
      }],
    };
    const fleet = model();
    fleet.elements[0].placement = {
      position: { x: 0, y: 0, z: 0 },
      size: { extentXMm: 2000, extentYMm: 500, extentZMm: 1000 },
    };
    fleet.elements.push({
      id: 'robot-2',
      modelElementId: 'robot-class',
      style: { name: 'Beta' },
      references: {},
      placement: {
        position: { x: 0, y: 800, z: 0 },
        size: { extentXMm: 2000, extentYMm: 500, extentZMm: 1000 },
        rotationZ: 90,
      },
    });

    const result = modelValidationEngine.validate(fleet, withRules);

    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(evaluateSpatialRules(withRules, fleet));
    expect(result.issues).toEqual([
      expect.objectContaining({
        severity: 'error',
        message: 'Robots apart: Alpha overlaps Beta.',
        elementId: 'robot-1',
        relatedElementIds: ['robot-2'],
        constraintId: 'robots-apart',
      }),
      expect.objectContaining({
        severity: 'warning',
        message: 'Robot spacing: Alpha is 0 mm from Beta; at least 500 mm is required.',
        constraintId: 'robot-spacing',
      }),
    ]);

    const beta = fleet.elements.find(element => element.id === 'robot-2')!;
    beta.placement!.rotationZ = 0;
    beta.placement!.position = { x: 0, y: 1000, z: 0 };
    expect(modelValidationEngine.validate(fleet, withRules)).toEqual({ valid: true, issues: [] });
  });

  it('generates deterministic files with model/spatial context and helper support', async () => {
    const templates = [{
      id: 'template-1',
      name: 'Robots JSON',
      language: 'json' as const,
      targetMetamodelId: metamodel.id,
      outputPattern: '{{snakeCase model.name}}.json',
      templateContent: 'count={{countByClassName "Robot"}};z={{#each Robot}}{{#if @first}}{{meters Z}}{{/if}}{{/each}}',
    }];

    const first = await codeGenerationEngine.generate(model(), metamodel, templates);
    const second = await codeGenerationEngine.generate(model(), metamodel, templates);

    expect(first).toEqual(second);
    expect(first[0]).toEqual(expect.objectContaining({
      filename: 'robot_fleet.json',
      content: 'count=1;z=3',
    }));
    expect(first[0].contentHash).toMatch(/^sha256:/);
  });

  it('gives placement fields only to placed classes and warns when a template reads them on another class', async () => {
    const mixed: Metamodel = {
      ...metamodel,
      classes: metamodel.classes.map(cls => (cls.id === 'station-class'
        ? { ...cls, placement: 'none' as const }
        : { ...cls, placement: '2d' as const })),
    };
    const fleet = model();
    fleet.elements[1].placement = { position: { x: 5, y: 6, z: 7 } };
    const template = (templateContent: string) => [{
      id: 'template-1',
      name: 'Places',
      language: 'json' as const,
      targetMetamodelId: metamodel.id,
      outputPattern: 'places.txt',
      templateContent,
    }];

    const flat = await codeGenerationEngine.generateRun(fleet, mixed, template('{{#each Robot}}{{X}},{{Y}},{{Z}},{{Height}}{{/each}}'));
    expect(flat.files[0].content).toBe('1000,2000,0,0');
    expect(flat.warnings).toEqual([]);

    const unplaced = await codeGenerationEngine.generateRun(fleet, mixed, template('{{#each Station}}[{{X}}|{{json this}}]{{/each}}'));
    expect(unplaced.files[0].content).not.toMatch(/placement|"X"/);
    expect(unplaced.files[0].content.startsWith('[|')).toBe(true);
    expect(unplaced.warnings).toEqual([
      'Template Places reads X of Station elements. Station has placement None, so these values are empty.',
    ]);
  });

  it('validates and generates the Smart Home example with room names and elevations', async () => {
    const homeMetamodel = withImports(readRepoJson('frontend/src/examples/data/smart-home-metamodel.json') as Metamodel);
    const homeModel = readRepoJson('frontend/src/examples/data/smart-home-model.json') as Model;
    const homeProject = readRepoJson('examples/codegen-projects/smart-home-device-configuration-project.json') as {
      templates: Parameters<typeof codeGenerationEngine.generate>[2];
    };
    expect(modelValidationEngine.validate(homeModel, homeMetamodel)).toEqual({ valid: true, issues: [] });

    const [file] = await codeGenerationEngine.generate(
      homeModel,
      homeMetamodel,
      homeProject.templates
    );
    const output = JSON.parse(file.content);
    expect(file.filename).toBe('device-configuration.json');
    expect(output.devices).toHaveLength(14);
    output.devices.forEach((device: any) => {
      const element = homeModel.elements.find(candidate => candidate.style.deviceId === device.deviceId)!;
      expect(device.z).toBeCloseTo(element.placement!.position!.z / 1000, 9);
      expect(device.room).toBe(homeModel.elements.find(candidate => (
        candidate.id === element.references.room
      ))!.style.name);
    });
    expect(output.devices.find((device: any) => device.deviceId === 'SD-LIV')).toEqual({
      deviceId: 'SD-LIV', type: 'SmokeDetector', room: 'Living room', x: -2, y: 3.5, z: 2.6, yaw: 0,
    });

    // Names with quotes, backslashes, or newlines still give valid JSON.
    const awkwardModel = JSON.parse(JSON.stringify(homeModel)) as Model;
    const named = (name: string) => awkwardModel.elements.find(candidate => candidate.style.name === name)!;
    named('SD-LIV').style.deviceId = 'SD "LIV" \\ 1\nB';
    named('Living room').style.name = 'Living "room"';
    const [awkwardFile] = await codeGenerationEngine.generate(awkwardModel, homeMetamodel, homeProject.templates);
    expect(JSON.parse(awkwardFile.content).devices.find((device: any) => device.deviceId === 'SD "LIV" \\ 1\nB'))
      .toEqual(expect.objectContaining({ room: 'Living "room"' }));
  });

  it('rejects generated path traversal', async () => {
    await expect(codeGenerationEngine.generate(model(), metamodel, [{
      id: 'template-1',
      name: 'Unsafe',
      language: 'plaintext',
      targetMetamodelId: metamodel.id,
      outputPattern: '../../secrets.txt',
      templateContent: 'no',
    }])).rejects.toThrow('Generated output path is unsafe');
  });

  it('runs persisted attribute tests with expected-validity semantics', async () => {
    prismaMock.testCase.findMany.mockResolvedValue([{
      id: 'test-1',
      name: 'Robot.name test',
      type: 'attribute',
      targetMetaClassId: 'robot-class',
      targetMetaClassName: 'Robot',
      targetProperty: 'name',
      testValues: [
        { id: 'value-1', value: 'A', expected: true },
        { id: 'value-2', value: 42, expected: false },
      ],
      modelId: model().id,
      projectId,
    }] as any);

    const output = await testExecutionEngine.run(projectId, model(), metamodel);

    expect(output).toEqual(expect.objectContaining({ total: 1, passed: 1, failed: 0 }));
    expect(prismaMock.testCase.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'test-1' },
      data: expect.objectContaining({ status: 'passed', errorMessage: null }),
    }));
  });

  it('applies the deterministic literal LHS/RHS transformation subset', async () => {
    prismaMock.transformationRule.findFirst.mockResolvedValue({
      id: 'rule-uuid-1',
      name: 'Activate robot',
      enabled: true,
      priority: 0,
      conditions: [],
      lhs: {
        id: 'lhs-1', name: 'LHS', type: 'LHS',
        elements: [{
          id: 'robot-pattern', name: 'Robot', type: 'robot-class',
          attributes: { status: 'idle' }, references: {},
        }],
      },
      rhs: {
        id: 'rhs-1', name: 'RHS', type: 'RHS',
        elements: [{
          id: 'robot-pattern', name: 'Robot', type: 'robot-class',
          attributes: { status: 'active' }, references: {},
        }],
      },
      nacs: [],
      projectId,
    } as any);

    const output = await transformationEngine.apply(projectId, model(), metamodel, 'rule-uuid-1', 3);

    expect(output.appliedIterations).toBe(1);
    expect(output.model.elements.find((element: any) => element.id === 'robot-1').style.status).toBe('active');
    expect(prismaMock.model.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'model-uuid-1' },
    }));
  });
});
