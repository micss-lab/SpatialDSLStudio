import { prismaMock } from '../helpers/prisma.mock';
import { mockDeep, mockReset } from 'jest-mock-extended';
import { PrismaClient } from '@prisma/client';


// Mock sharing service
const sharingServiceMock = {
  checkAccess: jest.fn(),
  isAdmin: jest.fn(),
  deleteResourceShares: jest.fn(),
};
jest.mock('../../services/sharing.service', () => ({
  sharingService: sharingServiceMock,
}));

beforeEach(() => {
  mockReset(prismaMock);
  jest.clearAllMocks();
});

import { metamodelService } from '../../services/metamodel.service';
import { ApiError } from '../../middleware/errorHandler';

const mockMetamodelRow = {
  id: 'mm-uuid-1',
  name: 'TestMetamodel',
  description: null,
  uri: 'http://example.com/mm',
  prefix: 'tm',
  eClass: 'pkg-uuid-1',
  classes: [],
  enums: [],
  constraints: [],
  spatialRules: [],
  imports: [],
  conformsToId: 'pkg-uuid-1',
  userId: 'user-uuid-1',
  projectId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('MetamodelService', () => {
  describe('getAll', () => {
    it('returns owned and shared metamodels', async () => {
      prismaMock.metamodel.findMany.mockResolvedValueOnce([mockMetamodelRow]);
      prismaMock.sharedResource.findMany.mockResolvedValue([]);

      const result = await metamodelService.getAll('user-uuid-1');

      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('TestMetamodel');
      expect(result[0].isOwner).toBe(true);
    });

    it('returns empty array when no metamodels exist', async () => {
      prismaMock.metamodel.findMany.mockResolvedValue([]);
      prismaMock.sharedResource.findMany.mockResolvedValue([]);

      const result = await metamodelService.getAll('user-uuid-1');

      expect(result).toHaveLength(0);
    });

    it('includes shared metamodels', async () => {
      prismaMock.metamodel.findMany
        .mockResolvedValueOnce([]) // owned
        .mockResolvedValueOnce([{ ...mockMetamodelRow, userId: 'other-user' }]); // shared
      prismaMock.sharedResource.findMany.mockResolvedValue([
        {
          id: 'share-1',
          resourceType: 'METAMODEL',
          resourceId: 'mm-uuid-1',
          permission: 'VIEWER',
          ownerId: 'other-user',
          sharedWithId: 'user-uuid-1',
          createdAt: new Date(),
          updatedAt: new Date(),
          owner: { email: 'other@example.com' },
        } as any,
      ]);

      const result = await metamodelService.getAll('user-uuid-1');

      expect(result).toHaveLength(1);
      expect(result[0].isOwner).toBe(false);
    });

    it('returns every metamodel platform-wide for an ADMIN', async () => {
      sharingServiceMock.isAdmin.mockResolvedValue(true);
      prismaMock.metamodel.findMany.mockResolvedValue([
        { ...mockMetamodelRow, userId: 'admin-uuid', user: { email: 'admin@example.com' } },
        { ...mockMetamodelRow, id: 'mm-uuid-2', userId: 'other-user', user: { email: 'other@example.com' } },
      ] as any);

      const result = await metamodelService.getAll('admin-uuid');

      expect(result).toHaveLength(2);
      const own = result.find(m => m.id === 'mm-uuid-1');
      const others = result.find(m => m.id === 'mm-uuid-2');
      expect(own?.isOwner).toBe(true);
      expect(others?.isOwner).toBe(false);
      expect(others?.permission).toBe('EDITOR');
      expect(others?.ownerEmail).toBe('other@example.com');
    });
  });

  describe('getById', () => {
    it('returns metamodel when found and accessible', async () => {
      prismaMock.metamodel.findFirst.mockResolvedValue(mockMetamodelRow);
      sharingServiceMock.checkAccess.mockResolvedValue({
        hasAccess: true,
        isOwner: true,
      });

      const result = await metamodelService.getById('mm-uuid-1', 'user-uuid-1');

      expect(result).not.toBeNull();
      expect(result!.id).toBe('mm-uuid-1');
    });

    it('returns null when metamodel not found', async () => {
      prismaMock.metamodel.findFirst.mockResolvedValue(null);

      const result = await metamodelService.getById('nonexistent', 'user-uuid-1');

      expect(result).toBeNull();
    });

    it('returns null when user has no access', async () => {
      prismaMock.metamodel.findFirst.mockResolvedValue(mockMetamodelRow);
      sharingServiceMock.checkAccess.mockResolvedValue({
        hasAccess: false,
        isOwner: false,
      });

      const result = await metamodelService.getById('mm-uuid-1', 'other-user');

      expect(result).toBeNull();
    });
  });

  describe('create', () => {
    it('creates a metamodel for DSL_DESIGNER', async () => {
      prismaMock.ePackage.findFirst.mockResolvedValue({
        id: 'pkg-uuid-1',
        name: 'Ecore',
        nsURI: 'http://ecore',
        nsPrefix: 'ecore',
        classes: [],
        userId: 'user-uuid-1',
        projectId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      prismaMock.metamodel.create.mockResolvedValue(mockMetamodelRow);

      const result = await metamodelService.create(
        {
          id: 'mm-uuid-1',
          name: 'TestMetamodel',
          uri: 'http://example.com/mm',
          prefix: 'tm',
          conformsTo: 'pkg-uuid-1',
          classes: [],
          constraints: [],
        },
        'user-uuid-1',
        'DSL_DESIGNER'
      );

      expect(result.name).toBe('TestMetamodel');
      expect(prismaMock.metamodel.create).toHaveBeenCalled();
    });

    it('rejects an inconsistent metaclass vertical-placement policy', async () => {
      prismaMock.ePackage.findFirst.mockResolvedValue({
        id: 'pkg-uuid-1',
        name: 'Ecore',
        nsURI: 'http://ecore',
        nsPrefix: 'ecore',
        classes: [],
        userId: 'user-uuid-1',
        projectId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await expect(metamodelService.create(
        {
          id: 'mm-uuid-1',
          name: 'TestMetamodel',
          uri: 'http://example.com/mm',
          prefix: 'tm',
          conformsTo: 'pkg-uuid-1',
          classes: [{
            id: 'drone',
            name: 'Drone',
            abstract: false,
            superTypes: [],
            attributes: [],
            references: [],
            concreteSyntax: {
              three_d: {
                verticalPlacement: { mode: 'adjustable', stepMm: 0 },
              },
            },
          } as any],
          constraints: [],
        },
        'user-uuid-1',
        'DSL_DESIGNER'
      )).rejects.toThrow('stepMm must be greater than 0');

      expect(prismaMock.metamodel.create).not.toHaveBeenCalled();
    });

    it('persists valid spatial rules and returns them', async () => {
      prismaMock.ePackage.findFirst.mockResolvedValue({
        id: 'pkg-uuid-1', name: 'Ecore', nsURI: 'http://ecore', nsPrefix: 'ecore', classes: [],
        userId: 'user-uuid-1', projectId: null, createdAt: new Date(), updatedAt: new Date(),
      });
      const classes = [{ id: 'rack', name: 'Rack', eClass: '', abstract: false, placement: '3d' as const, superTypes: [], attributes: [], references: [] }];
      const spatialRules = [{
        id: 'rule-1', name: 'Racks apart', kind: 'minClearance' as const, sourceClassId: 'rack',
        targetClassId: 'rack', distanceMm: 1500, severity: 'error' as const,
      }];
      prismaMock.metamodel.create.mockResolvedValue({ ...mockMetamodelRow, classes, spatialRules } as any);

      const result = await metamodelService.create(
        { id: 'mm-uuid-1', name: 'TestMetamodel', uri: 'http://example.com/mm', prefix: 'tm', conformsTo: 'pkg-uuid-1', classes, spatialRules },
        'user-uuid-1',
        'DSL_DESIGNER'
      );

      expect(prismaMock.metamodel.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ spatialRules }),
      });
      expect(result.spatialRules).toEqual(spatialRules);
    });

    it('rejects spatial rules that miss a distance or reference unknown classes', async () => {
      prismaMock.ePackage.findFirst.mockResolvedValue({
        id: 'pkg-uuid-1', name: 'Ecore', nsURI: 'http://ecore', nsPrefix: 'ecore', classes: [],
        userId: 'user-uuid-1', projectId: null, createdAt: new Date(), updatedAt: new Date(),
      });
      const classes = [{ id: 'rack', name: 'Rack', eClass: '', abstract: false, placement: '3d' as const, superTypes: [], attributes: [], references: [] }];
      const base = { id: 'mm-uuid-1', name: 'TestMetamodel', uri: 'http://example.com/mm', prefix: 'tm', conformsTo: 'pkg-uuid-1', classes };

      await expect(metamodelService.create({
        ...base,
        spatialRules: [{ id: 'rule-1', name: 'Gap', kind: 'minClearance', sourceClassId: 'rack', targetClassId: 'rack', severity: 'error' }],
      }, 'user-uuid-1', 'DSL_DESIGNER')).rejects.toThrow('spatialRules[0].distanceMm is required for minClearance');
      await expect(metamodelService.create({
        ...base,
        spatialRules: [{ id: 'rule-1', name: 'Apart', kind: 'noOverlap', sourceClassId: 'rack', targetClassId: 'ghost', severity: 'error' }],
      }, 'user-uuid-1', 'DSL_DESIGNER')).rejects.toThrow('spatialRules[0].targetClassId references unknown metaclass ghost');
      expect(prismaMock.metamodel.create).not.toHaveBeenCalled();
    });

    it('throws 403 for MODELER role', async () => {
      await expect(
        metamodelService.create(
          {
            id: 'mm-uuid-1',
            name: 'TestMetamodel',
            uri: 'http://example.com/mm',
            prefix: 'tm',
            conformsTo: 'pkg-uuid-1',
            classes: [],
            constraints: [],
          },
          'user-uuid-1',
          'MODELER'
        )
      ).rejects.toThrow(ApiError);
    });

    it('throws 403 for VIEWER role', async () => {
      await expect(
        metamodelService.create(
          {
            id: 'mm-uuid-1',
            name: 'TestMetamodel',
            uri: 'http://example.com/mm',
            prefix: 'tm',
            conformsTo: 'pkg-uuid-1',
            classes: [],
            constraints: [],
          },
          'user-uuid-1',
          'VIEWER'
        )
      ).rejects.toThrow(ApiError);
    });

    it('throws 400 when referenced ePackage not found', async () => {
      prismaMock.ePackage.findFirst.mockResolvedValue(null);

      await expect(
        metamodelService.create(
          {
            id: 'mm-uuid-1',
            name: 'TestMetamodel',
            uri: 'http://example.com/mm',
            prefix: 'tm',
            conformsTo: 'nonexistent-pkg',
            classes: [],
            constraints: [],
          },
          'user-uuid-1',
          'DSL_DESIGNER'
        )
      ).rejects.toThrow(ApiError);
    });
  });

  describe('update', () => {
    it('updates metamodel when owner', async () => {
      sharingServiceMock.checkAccess.mockResolvedValue({
        hasAccess: true,
        isOwner: true,
      });
      prismaMock.metamodel.update.mockResolvedValue({
        ...mockMetamodelRow,
        name: 'Updated Metamodel',
      });

      const result = await metamodelService.update(
        'mm-uuid-1',
        { name: 'Updated Metamodel' },
        'user-uuid-1',
        'DSL_DESIGNER'
      );

      expect(result.name).toBe('Updated Metamodel');
    });

    it('validates updated spatial rules against the stored classes', async () => {
      sharingServiceMock.checkAccess.mockResolvedValue({ hasAccess: true, isOwner: true });
      prismaMock.metamodel.findUnique.mockResolvedValue({
        ...mockMetamodelRow,
        classes: [{ id: 'rack', name: 'Rack', abstract: false, placement: '3d', superTypes: [], attributes: [], references: [] }],
      } as any);
      const spatialRules = [{
        id: 'rule-1', name: 'Racks apart', kind: 'noOverlap' as const, sourceClassId: 'rack',
        targetClassId: 'rack', severity: 'error' as const,
      }];
      prismaMock.metamodel.update.mockResolvedValue({ ...mockMetamodelRow, spatialRules } as any);

      const result = await metamodelService.update('mm-uuid-1', { spatialRules }, 'user-uuid-1', 'DSL_DESIGNER');
      expect(prismaMock.metamodel.update).toHaveBeenCalledWith({
        where: { id: 'mm-uuid-1' },
        data: { spatialRules },
      });
      expect(result.spatialRules).toEqual(spatialRules);

      await expect(metamodelService.update('mm-uuid-1', {
        spatialRules: [{ ...spatialRules[0], sourceClassId: 'conveyor' }],
      }, 'user-uuid-1', 'DSL_DESIGNER')).rejects.toThrow('spatialRules[0].sourceClassId references unknown metaclass conveyor');
    });

    it('rejects a classes-only update that would leave a stored spatial rule dangling', async () => {
      sharingServiceMock.checkAccess.mockResolvedValue({ hasAccess: true, isOwner: true });
      const rack = { id: 'rack', name: 'Rack', eClass: 'EClass', abstract: false, placement: '3d' as const, superTypes: [], attributes: [], references: [] };
      const zone = { ...rack, id: 'zone', name: 'Zone' };
      prismaMock.metamodel.findUnique.mockResolvedValue({
        ...mockMetamodelRow,
        classes: [rack, zone],
        spatialRules: [{
          id: 'rule-1', name: 'Racks in zones', kind: 'within', sourceClassId: 'rack', targetClassId: 'zone', severity: 'error',
        }],
      } as any);

      await expect(metamodelService.update('mm-uuid-1', { classes: [rack] }, 'user-uuid-1', 'DSL_DESIGNER'))
        .rejects.toThrow('spatialRules[0].targetClassId references unknown metaclass zone');
      expect(prismaMock.metamodel.update).not.toHaveBeenCalled();

      prismaMock.metamodel.update.mockResolvedValue({ ...mockMetamodelRow, classes: [rack, zone] } as any);
      await metamodelService.update('mm-uuid-1', { classes: [rack, zone] }, 'user-uuid-1', 'DSL_DESIGNER');
      expect(prismaMock.metamodel.update).toHaveBeenCalledWith({
        where: { id: 'mm-uuid-1' },
        data: { classes: [rack, zone] },
      });
    });

    it('rejects a metamodel update whose default elevation is outside its bounds', async () => {
      sharingServiceMock.checkAccess.mockResolvedValue({
        hasAccess: true,
        isOwner: true,
      });

      await expect(metamodelService.update(
        'mm-uuid-1',
        {
          classes: [{
            id: 'drone',
            name: 'Drone',
            abstract: false,
            superTypes: [],
            attributes: [],
            references: [],
            concreteSyntax: {
              three_d: {
                verticalPlacement: {
                  mode: 'adjustable',
                  defaultBaseZMm: 12000,
                  minBaseZMm: 0,
                  maxBaseZMm: 10000,
                },
              },
            },
          } as any],
        },
        'user-uuid-1',
        'DSL_DESIGNER'
      )).rejects.toThrow('defaultBaseZMm must be less than or equal to');

      expect(prismaMock.metamodel.update).not.toHaveBeenCalled();
    });

    it('throws 404 when metamodel not accessible', async () => {
      sharingServiceMock.checkAccess.mockResolvedValue({
        hasAccess: false,
        isOwner: false,
      });

      await expect(
        metamodelService.update('mm-uuid-1', { name: 'Updated' }, 'other-user', 'DSL_DESIGNER')
      ).rejects.toThrow(ApiError);
    });

    it('throws 403 when VIEWER role tries to edit', async () => {
      sharingServiceMock.checkAccess.mockResolvedValue({
        hasAccess: true,
        isOwner: true,
      });

      await expect(
        metamodelService.update('mm-uuid-1', { name: 'Updated' }, 'user-uuid-1', 'VIEWER')
      ).rejects.toThrow(ApiError);
    });
  });

  describe('delete', () => {
    it('deletes metamodel when owner with no dependencies', async () => {
      prismaMock.metamodel.findFirst.mockResolvedValue(mockMetamodelRow);
      prismaMock.model.count.mockResolvedValue(0);
      prismaMock.codeGenerationProject.count.mockResolvedValue(0);
      sharingServiceMock.deleteResourceShares.mockResolvedValue(undefined);
      prismaMock.metamodel.delete.mockResolvedValue(mockMetamodelRow);

      await expect(metamodelService.delete('mm-uuid-1', 'user-uuid-1', 'DSL_DESIGNER')).resolves.toBeUndefined();
      expect(prismaMock.metamodel.findFirst).toHaveBeenCalledWith({
        where: { id: 'mm-uuid-1', userId: 'user-uuid-1' },
      });
    });

    it('lets an admin delete a metamodel they do not own', async () => {
      prismaMock.metamodel.findFirst.mockResolvedValue(mockMetamodelRow);
      prismaMock.model.count.mockResolvedValue(0);
      prismaMock.codeGenerationProject.count.mockResolvedValue(0);
      sharingServiceMock.deleteResourceShares.mockResolvedValue(undefined);
      prismaMock.metamodel.delete.mockResolvedValue(mockMetamodelRow);

      await expect(metamodelService.delete('mm-uuid-1', 'admin-user', 'ADMIN')).resolves.toBeUndefined();
      expect(prismaMock.metamodel.findFirst).toHaveBeenCalledWith({
        where: { id: 'mm-uuid-1' },
      });
    });

    it('throws 404 when metamodel not found or not owner', async () => {
      prismaMock.metamodel.findFirst.mockResolvedValue(null);

      await expect(metamodelService.delete('mm-uuid-1', 'other-user', 'DSL_DESIGNER')).rejects.toThrow(ApiError);
    });

    it('throws 400 when models depend on the metamodel', async () => {
      prismaMock.metamodel.findFirst.mockResolvedValue(mockMetamodelRow);
      prismaMock.model.count.mockResolvedValue(2);

      await expect(metamodelService.delete('mm-uuid-1', 'user-uuid-1', 'DSL_DESIGNER')).rejects.toThrow(ApiError);
    });

    it('throws 400 when codegen projects depend on the metamodel', async () => {
      prismaMock.metamodel.findFirst.mockResolvedValue(mockMetamodelRow);
      prismaMock.model.count.mockResolvedValue(0);
      prismaMock.codeGenerationProject.count.mockResolvedValue(1);

      await expect(metamodelService.delete('mm-uuid-1', 'user-uuid-1', 'DSL_DESIGNER')).rejects.toThrow(ApiError);
    });
  });

  describe('addClass', () => {
    it('adds a class to the metamodel', async () => {
      sharingServiceMock.checkAccess.mockResolvedValue({
        hasAccess: true,
        isOwner: true,
      });
      prismaMock.metamodel.findFirst.mockResolvedValue(mockMetamodelRow);
      prismaMock.metamodel.update.mockResolvedValue({
        ...mockMetamodelRow,
        classes: [{ id: 'cls-1', name: 'NewClass', abstract: false, superTypes: [], attributes: [], references: [] }],
      });

      const newClass = {
        id: 'cls-1',
        name: 'NewClass',
        abstract: false,
        superTypes: [],
        attributes: [],
        references: [],
      };

      const result = await metamodelService.addClass('mm-uuid-1', newClass as any, 'user-uuid-1', 'DSL_DESIGNER');

      expect(prismaMock.metamodel.update).toHaveBeenCalled();
    });

    it('throws 400 when class with same ID already exists', async () => {
      sharingServiceMock.checkAccess.mockResolvedValue({
        hasAccess: true,
        isOwner: true,
      });
      prismaMock.metamodel.findFirst.mockResolvedValue({
        ...mockMetamodelRow,
        classes: [{ id: 'cls-1', name: 'ExistingClass' }],
      });

      await expect(
        metamodelService.addClass(
          'mm-uuid-1',
          { id: 'cls-1', name: 'DuplicateClass' } as any,
          'user-uuid-1',
          'DSL_DESIGNER'
        )
      ).rejects.toThrow(ApiError);
    });

    it('throws 403 when MODELER tries to add class', async () => {
      await expect(
        metamodelService.addClass(
          'mm-uuid-1',
          { id: 'cls-1', name: 'NewClass' } as any,
          'user-uuid-1',
          'MODELER'
        )
      ).rejects.toThrow(ApiError);
    });
  });

  describe('updateClass', () => {
    const rack = { id: 'rack', name: 'Rack', eClass: 'EClass', abstract: false, placement: '3d', superTypes: [], attributes: [], references: [] };

    beforeEach(() => {
      sharingServiceMock.checkAccess.mockResolvedValue({ hasAccess: true, isOwner: true });
      prismaMock.metamodel.findFirst.mockResolvedValue({
        ...mockMetamodelRow,
        classes: [rack],
        spatialRules: [{ id: 'rule-1', name: 'Racks apart', kind: 'noOverlap', sourceClassId: 'rack', targetClassId: 'rack', severity: 'error' }],
      } as any);
    });

    it('stores a valid placement', async () => {
      prismaMock.metamodel.update.mockResolvedValue({ ...mockMetamodelRow, classes: [{ ...rack, placement: '2d' }] } as any);

      await metamodelService.updateClass('mm-uuid-1', 'rack', { placement: '2d' }, 'user-uuid-1', 'DSL_DESIGNER');

      expect(prismaMock.metamodel.update).toHaveBeenCalledWith(expect.objectContaining({
        data: { classes: [{ ...rack, placement: '2d' }] },
      }));
    });

    it('rejects an unknown placement and placement None on a class that a spatial rule names', async () => {
      await expect(metamodelService.updateClass('mm-uuid-1', 'rack', { placement: 'flat' as any }, 'user-uuid-1', 'DSL_DESIGNER'))
        .rejects.toThrow('class.placement must be none, 2d or 3d');
      await expect(metamodelService.updateClass('mm-uuid-1', 'rack', { placement: 'none' }, 'user-uuid-1', 'DSL_DESIGNER'))
        .rejects.toThrow('spatialRules[0].sourceClassId references metaclass Rack, which has placement None');
      expect(prismaMock.metamodel.update).not.toHaveBeenCalled();
    });
  });

  describe('deleteClass', () => {
    it('removes a class from the metamodel', async () => {
      sharingServiceMock.checkAccess.mockResolvedValue({
        hasAccess: true,
        isOwner: true,
      });
      const keptRule = { id: 'rule-2', name: 'Kept', kind: 'noOverlap', sourceClassId: 'cls-2', targetClassId: 'cls-2', severity: 'error' };
      prismaMock.metamodel.findFirst.mockResolvedValue({
        ...mockMetamodelRow,
        classes: [{ id: 'cls-1', name: 'ClassToDelete' }, { id: 'cls-2', name: 'Kept' }],
        spatialRules: [
          { id: 'rule-1', name: 'Dropped', kind: 'noOverlap', sourceClassId: 'cls-1', targetClassId: 'cls-2', severity: 'error' },
          keptRule,
        ],
      });
      prismaMock.metamodel.update.mockResolvedValue({
        ...mockMetamodelRow,
        classes: [{ id: 'cls-2', name: 'Kept' }],
        spatialRules: [keptRule],
      });

      const result = await metamodelService.deleteClass('mm-uuid-1', 'cls-1', 'user-uuid-1', 'DSL_DESIGNER');

      expect(prismaMock.metamodel.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { classes: [{ id: 'cls-2', name: 'Kept' }], spatialRules: [keptRule] },
        })
      );
      expect(result.spatialRules).toEqual([keptRule]);
    });
  });

  describe('library imports', () => {
    const BEHAVIOUR = { library: 'spatialdsl.behaviour', version: 1 };
    const OWNER_ID = 'b0000000-0000-4000-8000-000000000001';
    const STATE_ID = 'b0000000-0000-4000-8000-000000000004';
    const robot = { id: 'robot', name: 'Robot', eClass: 'EClass', abstract: false, superTypes: [OWNER_ID], attributes: [], references: [] };
    const importingRow = { ...mockMetamodelRow, classes: [robot], imports: [BEHAVIOUR] };
    const libraryCopy = (id: string) => ({
      id, name: 'Copy', eClass: 'EClass', abstract: false, superTypes: [], attributes: [], references: [], importedFrom: BEHAVIOUR,
    });

    beforeEach(() => {
      sharingServiceMock.checkAccess.mockResolvedValue({ hasAccess: true, isOwner: true });
      prismaMock.ePackage.findFirst.mockResolvedValue({ id: 'pkg-uuid-1' } as any);
    });

    it('stores only the own classes and the imports, and returns the merged metamodel', async () => {
      prismaMock.metamodel.create.mockResolvedValue(importingRow as any);

      const result = await metamodelService.create({
        name: 'Fleet', uri: 'urn:fleet', prefix: 'fleet', conformsTo: 'pkg-uuid-1',
        classes: [robot, libraryCopy(STATE_ID), libraryCopy('stray-copy')] as any,
        imports: [{ ...BEHAVIOUR, extra: 'dropped' } as any],
      }, 'user-uuid-1', 'DSL_DESIGNER');

      expect(prismaMock.metamodel.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ classes: [robot], enums: [], imports: [BEHAVIOUR] }),
      });
      expect(result.imports).toEqual([BEHAVIOUR]);
      expect(result.classes[0]).toEqual(robot);
      expect(result.classes.slice(1).map(metaClass => metaClass.name)).toEqual([
        'BehaviourOwner', 'Behaviour', 'StateMachine', 'State', 'Transition', 'PetriNet', 'Place', 'NetTransition', 'Arc',
      ]);
    });

    it('rejects an import of a library that Studio does not have', async () => {
      await expect(metamodelService.create({
        name: 'Fleet', uri: 'urn:fleet', prefix: 'fleet', conformsTo: 'pkg-uuid-1',
        imports: [{ library: 'spatialdsl.behaviour', version: 7 }],
      }, 'user-uuid-1', 'DSL_DESIGNER')).rejects.toThrow(
        'imports[0] names library spatialdsl.behaviour version 7, which Studio does not have'
      );
      expect(prismaMock.metamodel.create).not.toHaveBeenCalled();
    });

    it('strips library copies from an update with the stored imports', async () => {
      prismaMock.metamodel.findUnique.mockResolvedValue(importingRow as any);
      prismaMock.metamodel.update.mockResolvedValue(importingRow as any);

      await metamodelService.update('mm-uuid-1', {
        classes: [{ ...robot, name: 'Rover' }, { ...libraryCopy(STATE_ID), importedFrom: undefined }] as any,
      }, 'user-uuid-1', 'DSL_DESIGNER');

      expect(prismaMock.metamodel.update).toHaveBeenCalledWith({
        where: { id: 'mm-uuid-1' },
        data: { classes: [{ ...robot, name: 'Rover' }] },
      });
    });

    it('validates spatial rules against the classes of the imported library too', async () => {
      prismaMock.metamodel.findUnique.mockResolvedValue({ ...importingRow, imports: [] } as any);

      await expect(metamodelService.update('mm-uuid-1', {
        spatialRules: [{ id: 'r', name: 'Apart', kind: 'noOverlap', sourceClassId: STATE_ID, targetClassId: STATE_ID, severity: 'error' }],
      }, 'user-uuid-1', 'DSL_DESIGNER')).rejects.toThrow(`references unknown metaclass ${STATE_ID}`);

      prismaMock.metamodel.findUnique.mockResolvedValue(importingRow as any);
      await expect(metamodelService.update('mm-uuid-1', {
        spatialRules: [{ id: 'r', name: 'Apart', kind: 'noOverlap', sourceClassId: STATE_ID, targetClassId: STATE_ID, severity: 'error' }],
      }, 'user-uuid-1', 'DSL_DESIGNER')).rejects.toThrow('which has placement None');
    });

    it('refuses to drop an import that own classes or models still use', async () => {
      prismaMock.metamodel.findUnique.mockResolvedValue(importingRow as any);
      prismaMock.model.findMany.mockResolvedValue([] as any);

      await expect(metamodelService.update('mm-uuid-1', { imports: [] }, 'user-uuid-1', 'DSL_DESIGNER')).rejects.toThrow(
        'The metamodel cannot stop importing Behaviour v1, because it is in use: Robot extends BehaviourOwner'
      );

      const plainRobot = { ...robot, superTypes: [] };
      prismaMock.model.findMany.mockResolvedValue([{ name: 'Yard', elements: [{ id: 'e', modelElementId: STATE_ID }] }] as any);
      await expect(metamodelService.update('mm-uuid-1', { classes: [plainRobot], imports: [] }, 'user-uuid-1', 'DSL_DESIGNER'))
        .rejects.toThrow('because it is in use: The model Yard has 1 element(s) of State');
      expect(prismaMock.model.findMany).toHaveBeenCalledWith({ where: { conformsToId: 'mm-uuid-1' }, select: { name: true, elements: true } });
      expect(prismaMock.metamodel.update).not.toHaveBeenCalled();

      prismaMock.model.findMany.mockResolvedValue([] as any);
      prismaMock.metamodel.update.mockResolvedValue({ ...importingRow, classes: [plainRobot], imports: [] } as any);
      await metamodelService.update('mm-uuid-1', { classes: [plainRobot], imports: [] }, 'user-uuid-1', 'DSL_DESIGNER');
      expect(prismaMock.metamodel.update).toHaveBeenCalledWith({
        where: { id: 'mm-uuid-1' },
        data: { classes: [plainRobot], imports: [] },
      });
    });

    it('refuses changes to an imported class through the class operations', async () => {
      prismaMock.metamodel.findFirst.mockResolvedValue(importingRow as any);
      const readOnly = `Class ${STATE_ID} comes from library spatialdsl.behaviour version 1, which is read-only`;

      await expect(metamodelService.updateClass('mm-uuid-1', STATE_ID, { name: 'Mode' }, 'user-uuid-1', 'DSL_DESIGNER'))
        .rejects.toThrow(readOnly);
      await expect(metamodelService.deleteClass('mm-uuid-1', STATE_ID, 'user-uuid-1', 'DSL_DESIGNER'))
        .rejects.toThrow(readOnly);
      await expect(metamodelService.addConstraint('mm-uuid-1', { id: 'c' } as any, STATE_ID, 'user-uuid-1', 'DSL_DESIGNER'))
        .rejects.toThrow(readOnly);
      await expect(metamodelService.addClass('mm-uuid-1', libraryCopy(STATE_ID) as any, 'user-uuid-1', 'DSL_DESIGNER'))
        .rejects.toThrow(readOnly);
      await expect(metamodelService.addClass('mm-uuid-1', libraryCopy('new-id') as any, 'user-uuid-1', 'DSL_DESIGNER'))
        .rejects.toThrow('A class from a library cannot be added; import the library instead');
      expect(prismaMock.metamodel.update).not.toHaveBeenCalled();
    });
  });
});
