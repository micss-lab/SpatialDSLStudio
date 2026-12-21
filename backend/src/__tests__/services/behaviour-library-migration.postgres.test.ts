import fs from 'fs';
import path from 'path';
import prisma from '../../config/database';
import { behaviourFindings } from '../../../../shared/behaviour/behaviour-analysis';
import { BEHAVIOUR_LIBRARY, behaviourElements, behaviourLanguage, ownerBehaviours } from '../../../../shared/behaviour/behaviour-net';
import { getLibrary, withImports } from '../../../../shared/libraries';
import { MetaClass, Metamodel, ModelElement } from '../../../../shared/types';

// The regular Jest configuration maps database imports to a mock. This suite
// uses the migrated PostgreSQL test database explicitly supplied by CI.
jest.mock('../../config/database', () => {
  const { PrismaClient } = jest.requireActual('@prisma/client');
  return { __esModule: true, default: new PrismaClient({ datasourceUrl: process.env.LIFECYCLE_TEST_DATABASE_URL }) };
});

const describeWithDatabase = process.env.LIFECYCLE_TEST_DATABASE_URL ? describe : describe.skip;

const repoRoot = path.resolve(__dirname, '../../../..');

// Prisma sends one statement at a time. No line inside a statement of this file ends with a semicolon.
const migrationStatements = fs.readFileSync(
  path.join(repoRoot, 'backend/prisma/migrations/20261222000000_move_warehouse_behaviour_onto_library/migration.sql'),
  'utf8'
)
  .split('\n')
  .filter(line => !line.trimStart().startsWith('--'))
  .join('\n')
  .split(/;\s*$/m)
  .map(statement => statement.trim())
  .filter(statement => statement.length > 0);

const library = getLibrary(BEHAVIOUR_LIBRARY, 1)!;
const libraryClass = (name: string) => library.classes.find(metaClass => metaClass.name === name)!;
const libraryFeature = (className: string, name: string) => {
  const metaClass = libraryClass(className);
  return [...metaClass.attributes, ...metaClass.references].find(feature => feature.name === name)!.id;
};

const attribute = (owner: string, name: string, type: string) => ({
  id: `${owner}-${name}`, name, eClass: 'EAttribute', type, required: false, many: false,
});
const reference = (owner: string, name: string, target: string, containment = false) => ({
  id: `${owner}-${name}`, name, eClass: 'EReference', target, containment,
  cardinality: { lowerBound: 0, upperBound: containment ? '*' : 1 }, allowSelfReference: false, attributes: [],
});
const check = (owner: string, name: string, expression = 'true') => ({
  id: `${owner}-check-${name}`, name, contextClassName: owner, contextClassId: owner, expression, type: 'javascript', severity: 'error',
});
const metaClass = (name: string, extra: Partial<Record<'attributes' | 'references' | 'constraints', unknown[]>> = {}) => ({
  id: name, name, eClass: 'EClass', abstract: false, superTypes: [], attributes: [attribute(name, 'name', 'string')],
  references: [], ...extra,
}) as unknown as MetaClass;

/** A Smart Warehouse metamodel as the starter of PR #93 stored it, with its own behaviour classes. */
const oldMetamodel = (id: string, projectId: string): Metamodel & { projectId: string } => ({
  id, projectId, name: 'Smart Warehouse', eClass: 'EPackage', uri: `urn:${id}`, prefix: 'sw', conformsTo: 'ecore',
  enums: [],
  classes: [
    metaClass('WarehouseSystem', { references: [
      reference('WarehouseSystem', 'robots', 'MobileRobot', true),
      reference('WarehouseSystem', 'stateMachines', 'StateMachine', true),
      reference('WarehouseSystem', 'petriNets', 'PetriNet', true),
    ] }),
    metaClass('MobileRobot', {
      references: [reference('MobileRobot', 'stateMachine', 'StateMachine'), reference('MobileRobot', 'petriNet', 'PetriNet')],
      constraints: [check('MobileRobot', 'One behaviour', '!(self.stateMachine && self.petriNet)'), check('MobileRobot', 'Has a name')],
    }),
    metaClass('Conveyor'),
    metaClass('OutputLocation'),
    metaClass('ChargingStation'),
    metaClass('PathwayArea'),
    metaClass('StateMachine', {
      attributes: [attribute('StateMachine', 'name', 'string'), attribute('StateMachine', 'DefaultForMobileRobots', 'boolean')],
      references: [reference('StateMachine', 'states', 'State', true), reference('StateMachine', 'transitions', 'StateTransition', true)],
      constraints: [check('StateMachine', 'One initial state'), check('StateMachine', 'One default behaviour')],
    }),
    metaClass('State', { attributes: [attribute('State', 'name', 'string'), attribute('State', 'Initial', 'boolean')] }),
    metaClass('StateTransition', {
      attributes: ['name', 'Guard', 'Action'].map(name => attribute('StateTransition', name, 'string')),
      references: [
        reference('StateTransition', 'source', 'State'), reference('StateTransition', 'target', 'State'),
        reference('StateTransition', 'pickup', 'Conveyor'), reference('StateTransition', 'dropoff', 'OutputLocation'),
        reference('StateTransition', 'charger', 'ChargingStation'),
      ],
      constraints: [check('StateTransition', 'Guard and action words'), check('StateTransition', 'Destination fits the action')],
    }),
    metaClass('PetriNet', {
      attributes: [attribute('PetriNet', 'name', 'string'), attribute('PetriNet', 'DefaultForMobileRobots', 'boolean')],
      references: [
        reference('PetriNet', 'places', 'Place', true), reference('PetriNet', 'transitions', 'NetTransition', true),
        reference('PetriNet', 'arcs', 'Arc', true),
      ],
      constraints: [check('PetriNet', 'One start place'), check('PetriNet', 'One default behaviour')],
    }),
    metaClass('Place', {
      attributes: [
        attribute('Place', 'name', 'string'), attribute('Place', 'Initial', 'boolean'),
        attribute('Place', 'InitialTokens', 'number'), attribute('Place', 'Capacity', 'number'),
      ],
      references: [reference('Place', 'charger', 'ChargingStation'), reference('Place', 'walkway', 'PathwayArea')],
      constraints: [check('Place', 'Tokens and capacity')],
    }),
    metaClass('NetTransition', {
      attributes: ['name', 'Guard', 'Action'].map(name => attribute('NetTransition', name, 'string')),
      references: [
        reference('NetTransition', 'pickup', 'Conveyor'), reference('NetTransition', 'dropoff', 'OutputLocation'),
        reference('NetTransition', 'charger', 'ChargingStation'),
      ],
      constraints: [
        check('NetTransition', 'Guard and action words'), check('NetTransition', 'Input and output arcs'),
        check('NetTransition', 'Destination fits the action'),
      ],
    }),
    metaClass('Arc', {
      attributes: [attribute('Arc', 'name', 'string'), attribute('Arc', 'Weight', 'number')],
      references: [
        reference('Arc', 'fromPlace', 'Place'), reference('Arc', 'toTransition', 'NetTransition'),
        reference('Arc', 'fromTransition', 'NetTransition'), reference('Arc', 'toPlace', 'Place'),
      ],
      constraints: [check('Arc', 'Place and transition')],
    }),
  ],
});

const element = (id: string, classId: string, style: Record<string, unknown> = {}, references: Record<string, unknown> = {}) => (
  { id, modelElementId: classId, style: { name: id, ...style }, references } as ModelElement
);

/** Two robots that follow the state machine (one by its own link, one by default) and one that follows the Petri net. */
const oldElements: ModelElement[] = [
  element('system', 'WarehouseSystem', {}, { robots: ['robot-1', 'robot-2', 'robot-3'], stateMachines: ['cycle'], petriNets: ['net'] }),
  element('robot-1', 'MobileRobot', {}, { stateMachine: 'cycle', petriNet: '' }),
  element('robot-2', 'MobileRobot', {}, {}),
  element('robot-3', 'MobileRobot', {}, { petriNet: 'net' }),
  element('conveyor', 'Conveyor'),
  element('output', 'OutputLocation'),
  element('charger', 'ChargingStation'),
  element('cycle', 'StateMachine', { DefaultForMobileRobots: true }, { states: ['to-pickup', 'to-dropoff'], transitions: ['picked', 'dropped'] }),
  element('to-pickup', 'State', { Initial: true }),
  element('to-dropoff', 'State', { Initial: false }),
  element('picked', 'StateTransition', { Guard: 'Arrived', Action: 'Pick, GoToDropoff' }, { source: 'to-pickup', target: 'to-dropoff', dropoff: 'output' }),
  element('dropped', 'StateTransition', { Guard: 'Arrived', Action: 'Drop, GoToPickup' }, { source: 'to-dropoff', target: 'to-pickup', pickup: 'conveyor' }),
  element('net', 'PetriNet', { DefaultForMobileRobots: false }, { places: ['idle', 'free-charger'], transitions: ['charge'], arcs: ['a1', 'a2', 'a3'] }),
  element('idle', 'Place', { Initial: true, InitialTokens: 0 }),
  element('free-charger', 'Place', { Initial: false, InitialTokens: 1, Capacity: 1 }, { charger: 'charger' }),
  element('charge', 'NetTransition', { Guard: 'BatteryLow', Action: 'GoToCharger, Charge' }, { charger: 'charger' }),
  element('a1', 'Arc', { Weight: 1 }, { fromPlace: 'idle', toTransition: 'charge' }),
  element('a2', 'Arc', { Weight: 1 }, { fromPlace: 'free-charger', toTransition: 'charge' }),
  element('a3', 'Arc', { Weight: 2 }, { fromTransition: 'charge', toPlace: 'idle' }),
];

const oldViewpoint = {
  representationDescriptions: [{
    id: 'behaviour-diagram',
    nodeMappings: [{ id: 'state-node', domainClassId: 'State', labelFeatureId: 'State-name' }],
    edgeMappings: [{ id: 'transition-edge', domainClassId: 'StateTransition', sourceFeatureId: 'StateTransition-source' }],
  }],
  sharedConcreteSyntax: { styles: { State: { shape: 'rounded' }, Conveyor: { shape: 'box' } } },
};

const oldTemplate = [
  'new Transition({{#if links.pickup}}new Link({{javaString links.pickup.id}}, {{javaString links.pickup.name}}){{else}}null{{/if}})',
  'uses {{link}} when {{#if link}}set{{/if}}',
].join('\n');

interface Project {
  metamodel: Metamodel & { projectId: string };
  elements: ModelElement[];
}

interface Stored {
  metamodels: Map<string, { classes: MetaClass[]; enums: Metamodel['enums']; imports: Metamodel['imports'] }>;
  models: Map<string, ModelElement[]>;
  viewpoints: Map<string, typeof oldViewpoint>;
  diagrams: Map<string, unknown[]>;
  templates: Map<string, Array<{ name: string; templateContent: string }>>;
}

describeWithDatabase('Behaviour library migration on PostgreSQL', () => {
  afterAll(() => prisma.$disconnect());

  // The migration runs on temporary tables with the same names, which shadow
  // the real tables in this session, so no stored row changes.
  const runMigration = async (projects: Project[], before?: Stored): Promise<Stored> => prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe(`CREATE TEMP TABLE metamodels (
      id TEXT PRIMARY KEY, "projectId" TEXT, classes JSONB NOT NULL, enums JSONB NOT NULL, imports JSONB NOT NULL DEFAULT '[]'
    ) ON COMMIT DROP`);
    await tx.$executeRawUnsafe(`CREATE TEMP TABLE models (id TEXT PRIMARY KEY, "conformsToId" TEXT NOT NULL, elements JSONB NOT NULL) ON COMMIT DROP`);
    await tx.$executeRawUnsafe(`CREATE TEMP TABLE viewpoints (
      id TEXT PRIMARY KEY, "metamodelId" TEXT NOT NULL, "representationDescriptions" JSONB NOT NULL, "sharedConcreteSyntax" JSONB
    ) ON COMMIT DROP`);
    await tx.$executeRawUnsafe(`CREATE TEMP TABLE diagrams (id TEXT PRIMARY KEY, "modelId" TEXT NOT NULL, elements JSONB NOT NULL) ON COMMIT DROP`);
    await tx.$executeRawUnsafe(`CREATE TEMP TABLE code_generation_projects (
      id TEXT PRIMARY KEY, "targetMetamodelId" TEXT NOT NULL, templates JSONB NOT NULL
    ) ON COMMIT DROP`);
    for (const { metamodel, elements } of projects) {
      const id = metamodel.id;
      const stored = before?.metamodels.get(id);
      await tx.$executeRaw`INSERT INTO metamodels (id, "projectId", classes, enums, imports) VALUES (${id}, ${metamodel.projectId},
        ${JSON.stringify(stored?.classes ?? metamodel.classes)}::jsonb, ${JSON.stringify(stored?.enums ?? metamodel.enums)}::jsonb,
        ${JSON.stringify(stored?.imports ?? [])}::jsonb)`;
      await tx.$executeRaw`INSERT INTO models (id, "conformsToId", elements)
        VALUES (${`${id}-model`}, ${id}, ${JSON.stringify(before?.models.get(`${id}-model`) ?? elements)}::jsonb)`;
      await tx.$executeRaw`INSERT INTO viewpoints (id, "metamodelId", "representationDescriptions", "sharedConcreteSyntax")
        VALUES (${`${id}-viewpoint`}, ${id},
          ${JSON.stringify((before?.viewpoints.get(`${id}-viewpoint`) ?? oldViewpoint).representationDescriptions)}::jsonb,
          ${JSON.stringify((before?.viewpoints.get(`${id}-viewpoint`) ?? oldViewpoint).sharedConcreteSyntax)}::jsonb)`;
      await tx.$executeRaw`INSERT INTO diagrams (id, "modelId", elements) VALUES (${`${id}-view`}, ${`${id}-model`},
        ${JSON.stringify(before?.diagrams.get(`${id}-view`) ?? [{ id: 'node-1', type: 'node', modelElementId: 'State', style: { linkedModelElementId: 'to-pickup' } }])}::jsonb)`;
      await tx.$executeRaw`INSERT INTO code_generation_projects (id, "targetMetamodelId", templates) VALUES (${`${id}-vc`}, ${id},
        ${JSON.stringify(before?.templates.get(`${id}-vc`) ?? [{ name: 'Behaviours.java', templateContent: oldTemplate }, { name: 'empty' }])}::jsonb)`;
    }
    for (const statement of migrationStatements) {
      await tx.$executeRawUnsafe(statement);
    }
    const rows = async <T>(sql: string) => tx.$queryRawUnsafe<Array<{ id: string } & T>>(sql);
    return {
      metamodels: new Map((await rows<{ classes: MetaClass[]; enums: Metamodel['enums']; imports: Metamodel['imports'] }>(
        'SELECT id, classes, enums, imports FROM metamodels'
      )).map(({ id, ...row }) => [id, row])),
      models: new Map((await rows<{ elements: ModelElement[] }>('SELECT id, elements FROM models')).map(row => [row.id, row.elements])),
      viewpoints: new Map((await rows<typeof oldViewpoint>('SELECT id, "representationDescriptions", "sharedConcreteSyntax" FROM viewpoints'))
        .map(({ id, ...row }) => [id, row])),
      diagrams: new Map((await rows<{ elements: unknown[] }>('SELECT id, elements FROM diagrams')).map(row => [row.id, row.elements])),
      templates: new Map((await rows<{ templates: Array<{ name: string; templateContent: string }> }>(
        'SELECT id, templates FROM code_generation_projects'
      )).map(row => [row.id, row.templates])),
    };
  });

  const edited = oldMetamodel('edited', 'project-edited');
  edited.classes.find(candidate => candidate.name === 'State')!.attributes.push(attribute('State', 'Colour', 'string') as never);
  const projects: Project[] = [
    { metamodel: oldMetamodel('starter', 'project-starter'), elements: oldElements },
    { metamodel: edited, elements: oldElements },
  ];
  let migrated: Stored;

  beforeAll(async () => {
    migrated = await runMigration(projects);
  });

  it('puts the Smart Warehouse metamodel on the Behaviour library', () => {
    const { classes, enums, imports } = migrated.metamodels.get('starter')!;
    const byName = (name: string) => classes.find(candidate => candidate.name === name)!;

    expect(classes.map(candidate => candidate.name)).toEqual([
      'WarehouseSystem', 'MobileRobot', 'Conveyor', 'OutputLocation', 'ChargingStation', 'PathwayArea',
      'RobotTransition', 'WarehousePlace', 'RobotNetTransition',
    ]);
    expect(byName('WarehouseSystem').references.map(({ name, target }) => [name, target])).toEqual([
      ['robots', 'MobileRobot'], ['stateMachines', libraryClass('StateMachine').id], ['petriNets', libraryClass('PetriNet').id],
    ]);
    expect(byName('MobileRobot')).toMatchObject({ superTypes: [libraryClass('BehaviourOwner').id], references: [] });
    expect(byName('MobileRobot').constraints!.map(({ name }) => name)).toEqual(['Has a name']);
    expect(byName('RobotTransition')).toMatchObject({ id: 'StateTransition', superTypes: [libraryClass('Transition').id], attributes: [] });
    expect(byName('RobotTransition').references.map(({ name, target }) => [name, target])).toEqual([
      ['pickup', 'Conveyor'], ['dropoff', 'OutputLocation'], ['charger', 'ChargingStation'],
    ]);
    expect(byName('RobotTransition').constraints).toEqual([
      expect.objectContaining({ name: 'Destination fits the action', contextClassName: 'RobotTransition' }),
    ]);
    expect(byName('RobotNetTransition')).toMatchObject({ id: 'NetTransition', superTypes: [libraryClass('NetTransition').id] });
    expect(byName('RobotNetTransition').constraints!.map(({ name }) => name)).toEqual(['Destination fits the action']);
    expect(byName('WarehousePlace')).toMatchObject({ id: 'Place', superTypes: [libraryClass('Place').id], attributes: [] });
    expect(byName('WarehousePlace').constraints).toEqual([expect.objectContaining({
      id: 'Place-check-Tokens and capacity', name: 'One charger or walkway', expression: '!(self.charger && self.walkway)',
    })]);
    expect(enums!.map(({ name, literals }) => [name, literals.map(literal => literal.name)])).toEqual([
      ['WarehouseGuards', ['Arrived', 'BatteryLow', 'BatteryFull', 'HasProduct', 'NoProduct']],
      ['WarehouseActions', ['GoToPickup', 'GoToDropoff', 'GoToCharger', 'Pick', 'Drop', 'Charge', 'Wait', 'GiveWay']],
    ]);
    expect(imports).toEqual([{
      library: BEHAVIOUR_LIBRARY, version: 1, settings: { guardWords: enums![0].id, actionWords: enums![1].id },
    }]);
  });

  it('gives the behaviour code the same robots, nets and links as before, without findings', () => {
    const { classes, enums, imports } = migrated.metamodels.get('starter')!;
    const language = behaviourLanguage(withImports({ classes, enums, imports } as Metamodel));
    const elements = behaviourElements(migrated.models.get('starter-model')!, language);
    const { nets, netIdByOwner } = ownerBehaviours(elements);

    expect(netIdByOwner).toEqual({ 'robot-1': 'cycle', 'robot-2': 'cycle', 'robot-3': 'net' });
    expect(nets.map(net => net.transitions)).toEqual([
      [
        { id: 'picked', name: 'picked', guard: 'Arrived', actions: ['Pick', 'GoToDropoff'], params: { dropoff: 'output' } },
        { id: 'dropped', name: 'dropped', guard: 'Arrived', actions: ['Drop', 'GoToPickup'], params: { pickup: 'conveyor' } },
      ],
      [{ id: 'charge', name: 'charge', guard: 'BatteryLow', actions: ['GoToCharger', 'Charge'], params: { charger: 'charger' } }],
    ]);
    expect(nets[1].places).toEqual([
      { id: 'idle', name: 'idle', robotStart: true, initialTokens: 0, capacity: null },
      { id: 'free-charger', name: 'free-charger', robotStart: false, initialTokens: 1, capacity: 1, params: { charger: 'charger' } },
    ]);
    expect(behaviourFindings(elements, language).filter(finding => finding.location.startsWith('behaviourWords'))).toEqual([]);
    expect(behaviourFindings(elements, language).filter(finding => finding.location.startsWith('behaviourStructure'))).toEqual([]);
  });

  it('moves the robot links and default flags of the model to the library features', () => {
    const elements = new Map(migrated.models.get('starter-model')!.map(item => [item.id, item]));

    expect(elements.get('robot-1')!.references).toEqual({ behaviour: 'cycle' });
    expect(elements.get('robot-2')!.references).toEqual({});
    expect(elements.get('robot-3')!.references).toEqual({ behaviour: 'net' });
    expect(elements.get('cycle')).toMatchObject({ modelElementId: libraryClass('StateMachine').id, style: { name: 'cycle', Default: true } });
    expect(elements.get('net')!.style).toEqual({ name: 'net', Default: false });
    expect(elements.get('a3')!.modelElementId).toBe(libraryClass('Arc').id);
    expect(elements.get('picked')!.modelElementId).toBe('StateTransition');
  });

  it('points viewpoints, views and Visual Components templates at the library', () => {
    expect(migrated.viewpoints.get('starter-viewpoint')).toEqual({
      representationDescriptions: [{
        id: 'behaviour-diagram',
        nodeMappings: [{ id: 'state-node', domainClassId: libraryClass('State').id, labelFeatureId: libraryFeature('State', 'name') }],
        edgeMappings: [{ id: 'transition-edge', domainClassId: 'StateTransition', sourceFeatureId: libraryFeature('Transition', 'source') }],
      }],
      sharedConcreteSyntax: { styles: { [libraryClass('State').id]: { shape: 'rounded' }, Conveyor: { shape: 'box' } } },
    });
    expect(migrated.diagrams.get('starter-view')).toEqual([
      { id: 'node-1', type: 'node', modelElementId: libraryClass('State').id, style: { linkedModelElementId: 'to-pickup' } },
    ]);
    expect(migrated.templates.get('starter-vc')).toEqual([
      {
        name: 'Behaviours.java',
        templateContent: [
          'new Transition({{#if params.pickup}}new Link({{javaString params.pickup.id}}, {{javaString params.pickup.name}}){{else}}null{{/if}})',
          'uses {{link}} when {{#if link}}set{{/if}}',
        ].join('\n'),
      },
      { name: 'empty' },
    ]);
  });

  it('leaves a project unchanged if its behaviour classes differ from the starter', () => {
    expect(migrated.metamodels.get('edited')).toEqual({ classes: edited.classes, enums: [], imports: [] });
    expect(migrated.models.get('edited-model')).toEqual(oldElements);
    expect(migrated.viewpoints.get('edited-viewpoint')).toEqual(oldViewpoint);
    expect(migrated.templates.get('edited-vc')![0].templateContent).toBe(oldTemplate);
  });

  it('changes nothing when it runs a second time', async () => {
    expect(await runMigration(projects, migrated)).toEqual(migrated);
  });
});
