import prisma from '../config/database';
import { ApiError } from '../middleware';
import { 
  Metamodel, 
  MetaClass, 
  Constraint,
  SpatialRule,
  CreateMetamodelRequest,
  UpdateMetamodelRequest,
  UserRole,
  ResourceWithPermission,
  MetamodelImport
} from '../../../shared/types';
import { sharingService } from './sharing.service';
import { canPerformOperation } from '../middleware/permissions';
import { validateConcreteSyntaxVerticalPlacement } from '../../../shared/spatial';
import { spatialRuleClassIds, validateSpatialRules } from '../../../shared/spatial-rules';
import { validateMetaClassPlacement } from '../../../shared/placement';
import { importedLibraryOf, importsOf, libraryLabel, libraryUsages, validateImports, withImports, withoutImports } from '../../../shared/libraries';
import { metamodelFromRow } from './metamodel-row';

// Extended metamodel type with permission info
export interface MetamodelWithPermission extends Metamodel, ResourceWithPermission {}

class MetamodelService {
  private assertValidClass(metaClass: unknown, path: string): void {
    if (!metaClass || typeof metaClass !== 'object' || Array.isArray(metaClass)) return;
    const { concreteSyntax, placement } = metaClass as Record<string, unknown>;
    const errors = [
      ...validateMetaClassPlacement(placement, `${path}.placement`),
      ...(concreteSyntax === undefined
        ? []
        : validateConcreteSyntaxVerticalPlacement(concreteSyntax, `${path}.concreteSyntax`)),
    ];
    if (errors.length > 0) throw new ApiError(400, errors[0]);
  }

  private assertValidClasses(classes: unknown, path = 'classes'): void {
    if (!Array.isArray(classes)) return;
    classes.forEach((metaClass, index) => this.assertValidClass(metaClass, `${path}[${index}]`));
  }

  /**
   * Spatial rules must be well formed and reference classes of the same
   * metamodel, its own or imported. `classes` are the own classes.
   */
  private assertValidSpatialRules(spatialRules: unknown, classes: unknown, imports: MetamodelImport[]): void {
    const errors = validateSpatialRules(spatialRules, withImports({
      classes: Array.isArray(classes) ? classes as MetaClass[] : [],
      imports,
    }));
    if (errors.length > 0) throw new ApiError(400, errors[0]);
  }

  private assertValidImports(imports: unknown): MetamodelImport[] {
    const errors = validateImports(imports);
    if (errors.length > 0) throw new ApiError(400, errors[0]);
    return importsOf({ imports });
  }

  /**
   * A metamodel keeps an import while its own classes, its spatial rules or the
   * models of the metamodel use the library: refuse an update that drops it.
   */
  private async assertDroppedImportsUnused(
    id: string,
    storedImports: MetamodelImport[],
    nextImports: MetamodelImport[],
    next: { classes: MetaClass[]; spatialRules: SpatialRule[] }
  ): Promise<void> {
    const dropped = storedImports.filter(entry => !nextImports.some(kept => (
      kept.library === entry.library && kept.version === entry.version
    )));
    if (dropped.length === 0) return;
    const models = await prisma.model.findMany({ where: { conformsToId: id }, select: { name: true, elements: true } });
    for (const entry of dropped) {
      const usages = libraryUsages(next, entry, models as Array<{ name: string; elements: any }>);
      if (usages.length > 0) {
        throw new ApiError(400, `The metamodel cannot stop importing ${libraryLabel(entry)}, because it is in use: ${usages.join('; ')}`);
      }
    }
  }

  /** Library classes are read-only: refuse a change to one that the metamodel imports. */
  private assertOwnClass(metamodelRow: { imports?: unknown }, classId: string): void {
    const library = importedLibraryOf(metamodelRow, classId);
    if (library) {
      throw new ApiError(400, `Class ${classId} comes from library ${library.library} version ${library.version}, which is read-only`);
    }
  }

  /**
   * Get all metamodels accessible by a user (owned + shared)
   */
  async getAll(userId: string, projectId?: string): Promise<MetamodelWithPermission[]> {
    if (projectId) {
      const projectMetamodels = await prisma.metamodel.findMany({
        where: { projectId },
        orderBy: { name: 'asc' },
        include: { user: { select: { email: true } } },
      });
      return projectMetamodels.map(mm => ({
        ...metamodelFromRow(mm),
        isOwner: mm.userId === userId,
        permission: mm.userId === userId ? undefined : 'EDITOR',
        ownerEmail: mm.userId === userId ? undefined : mm.user.email,
      }));
    }
    // Platform admins see and can edit every metamodel on the platform.
    if (await sharingService.isAdmin(userId)) {
      const all = await prisma.metamodel.findMany({
        orderBy: { name: 'asc' },
        include: { user: { select: { email: true } } },
      });
      return all.map(mm => ({
        ...metamodelFromRow(mm),
        isOwner: mm.userId === userId,
        permission: mm.userId === userId ? undefined : 'EDITOR',
        ownerEmail: mm.userId === userId ? undefined : mm.user.email,
      }));
    }

    // Get owned metamodels
    const ownedMetamodels = await prisma.metamodel.findMany({
      where: { userId },
      orderBy: { name: 'asc' },
    });

    // Get shared metamodels
    const sharedResources = await prisma.sharedResource.findMany({
      where: { 
        sharedWithId: userId,
        resourceType: 'METAMODEL',
      },
      include: {
        owner: { select: { email: true } },
      },
    });

    const sharedMetamodelIds = sharedResources.map(s => s.resourceId);
    const sharedMetamodels = sharedMetamodelIds.length > 0 
      ? await prisma.metamodel.findMany({
          where: { id: { in: sharedMetamodelIds } },
          orderBy: { name: 'asc' },
        })
      : [];

    // Map owned metamodels
    const ownedResult: MetamodelWithPermission[] = ownedMetamodels.map(mm => ({
      ...metamodelFromRow(mm),
      isOwner: true,
    }));

    // Map shared metamodels with permission info
    const sharedResult: MetamodelWithPermission[] = sharedMetamodels.map(mm => {
      const shareInfo = sharedResources.find(s => s.resourceId === mm.id);
      return {
        ...metamodelFromRow(mm),
        isOwner: false,
        permission: shareInfo?.permission as any,
        ownerEmail: shareInfo?.owner.email,
      };
    });

    return [...ownedResult, ...sharedResult];
  }

  /**
   * Get a single metamodel by ID (with access check)
   */
  async getById(id: string, userId: string, projectId?: string): Promise<MetamodelWithPermission | null> {
    const metamodel = await prisma.metamodel.findFirst({
      where: { id, ...(projectId && { projectId }) },
    });

    if (!metamodel) return null;

    // Check access
    const access = await sharingService.checkAccess('METAMODEL', id, userId);
    if (!access.hasAccess) {
      return null;
    }

    return {
      ...metamodelFromRow(metamodel),
      isOwner: access.isOwner,
      permission: access.permission,
      ownerEmail: access.ownerEmail,
    };
  }

  /**
   * Create a new metamodel (requires ADMIN or DSL_DESIGNER role)
   */
  async create(data: CreateMetamodelRequest, userId: string, userRole: UserRole, projectId?: string): Promise<Metamodel> {
    // Check role permission
    if (!canPerformOperation(userRole, 'metamodel', 'create')) {
      throw new ApiError(403, 'Your role does not allow creating metamodels');
    }

    // Verify the meta-metamodel exists (allow any user's ePackage as reference)
    const ePackage = await prisma.ePackage.findFirst({
      where: { id: data.conformsTo, ...(projectId && { projectId }) },
    });

    if (!ePackage) {
      throw new ApiError(400, 'Referenced meta-metamodel (conformsTo) not found');
    }

    const imports = this.assertValidImports(data.imports);
    const own = withoutImports({ classes: data.classes || [], enums: data.enums || [], imports });
    this.assertValidClasses(own.classes);
    if (data.spatialRules !== undefined) {
      this.assertValidSpatialRules(data.spatialRules, own.classes, imports);
    }

    const metamodel = await prisma.metamodel.create({
      data: {
        id: data.id,
        name: data.name,
        description: data.description,
        uri: data.uri,
        prefix: data.prefix,
        eClass: data.conformsTo,
        classes: own.classes as any,
        enums: own.enums as any,
        constraints: (data.constraints || []) as any,
        spatialRules: (data.spatialRules || []) as any,
        imports: imports as any,
        conformsToId: data.conformsTo,
        userId,
        projectId,
      },
    });

    return metamodelFromRow(metamodel);
  }

  /**
   * Update an existing metamodel (with permission check)
   */
  async update(id: string, data: UpdateMetamodelRequest, userId: string, userRole: UserRole): Promise<Metamodel> {
    if (!canPerformOperation(userRole, 'metamodel', 'editClass')) {
      throw new ApiError(403, 'Your role does not allow editing metamodels');
    }
    const access = await sharingService.checkAccess('METAMODEL', id, userId);
    
    if (!access.hasAccess) {
      throw new ApiError(404, 'Metamodel not found');
    }

    // Check if user can edit based on ownership/sharing and role
    const canEdit = access.isOwner 
      ? userRole !== 'VIEWER'
      : access.permission === 'EDITOR' && userRole !== 'VIEWER';

    if (!canEdit) {
      throw new ApiError(403, 'You do not have permission to edit this metamodel');
    }

    const importsChange = data.imports !== undefined ? this.assertValidImports(data.imports) : undefined;
    const touchesClasses = data.classes !== undefined || data.enums !== undefined || importsChange !== undefined;
    // Check what will be stored against the classes that will be stored, so a partial
    // update cannot leave a rule pointing at a removed or no longer imported class.
    const stored = touchesClasses || data.spatialRules !== undefined
      ? await prisma.metamodel.findUnique({ where: { id }, select: { classes: true, spatialRules: true, imports: true } })
      : null;
    const imports = importsChange ?? importsOf(stored ?? {});
    const own = withoutImports({
      classes: data.classes !== undefined ? data.classes : (stored?.classes as unknown as MetaClass[]) ?? [],
      enums: data.enums,
      imports,
    });
    if (data.classes !== undefined) {
      this.assertValidClasses(own.classes);
    }
    if (importsChange !== undefined) {
      await this.assertDroppedImportsUnused(id, importsOf(stored ?? {}), importsChange, {
        classes: own.classes,
        spatialRules: ((data.spatialRules !== undefined ? data.spatialRules : stored?.spatialRules) ?? []) as SpatialRule[],
      });
    }
    if (data.spatialRules !== undefined || touchesClasses) {
      this.assertValidSpatialRules(
        data.spatialRules !== undefined ? data.spatialRules : stored?.spatialRules ?? [],
        own.classes,
        imports
      );
    }

    const metamodel = await prisma.metamodel.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.description !== undefined && { description: data.description }),
        ...(data.uri !== undefined && { uri: data.uri }),
        ...(data.prefix !== undefined && { prefix: data.prefix }),
        ...(data.classes !== undefined && { classes: own.classes as any }),
        ...(data.enums !== undefined && { enums: own.enums as any }),
        ...(data.constraints !== undefined && { constraints: data.constraints as any }),
        ...(data.spatialRules !== undefined && { spatialRules: data.spatialRules as any }),
        ...(importsChange !== undefined && { imports: importsChange as any }),
      },
    });

    return metamodelFromRow(metamodel);
  }

  /**
   * Delete a metamodel (owner or platform admin)
   */
  async delete(id: string, userId: string, userRole: UserRole, projectId?: string): Promise<void> {
    if (projectId && !canPerformOperation(userRole, 'metamodel', 'deleteClass')) {
      throw new ApiError(403, 'Your role does not allow deleting metamodels');
    }
    const existing = await prisma.metamodel.findFirst({
      where: projectId
        ? { id, projectId }
        : userRole === 'ADMIN' ? { id } : { id, userId },
    });

    if (!existing) {
      throw new ApiError(404, 'Metamodel not found or you are not the owner');
    }

    // Check dependencies
    const dependentModels = await prisma.model.count({
      where: { conformsToId: id },
    });

    if (dependentModels > 0) {
      throw new ApiError(400, `Cannot delete metamodel: ${dependentModels} model(s) depend on it`);
    }

    const dependentProjects = await prisma.codeGenerationProject.count({
      where: { targetMetamodelId: id },
    });

    if (dependentProjects > 0) {
      throw new ApiError(400, `Cannot delete metamodel: ${dependentProjects} code generation project(s) depend on it`);
    }

    // Delete sharing records
    await sharingService.deleteResourceShares('METAMODEL', id);

    await prisma.metamodel.delete({
      where: { id },
    });
  }

  /**
   * Add a class to a metamodel (requires appropriate role and permission)
   */
  async addClass(metamodelId: string, metaClass: MetaClass, userId: string, userRole: UserRole): Promise<Metamodel> {
    // Check role permission for adding classes
    if (!canPerformOperation(userRole, 'metamodel', 'addClass')) {
      throw new ApiError(403, 'Your role does not allow adding classes to metamodels');
    }

    const access = await sharingService.checkAccess('METAMODEL', metamodelId, userId);
    
    if (!access.hasAccess) {
      throw new ApiError(404, 'Metamodel not found');
    }

    // Only owner or EDITOR share with appropriate role can add classes
    if (!access.isOwner && access.permission !== 'EDITOR') {
      throw new ApiError(403, 'You do not have permission to modify this metamodel');
    }

    const metamodel = await prisma.metamodel.findFirst({
      where: { id: metamodelId },
    });

    if (!metamodel) {
      throw new ApiError(404, 'Metamodel not found');
    }

    const classes = (metamodel.classes as unknown as MetaClass[]) || [];
    
    if (classes.some(c => c.id === metaClass.id)) {
      throw new ApiError(400, 'Class with this ID already exists');
    }
    this.assertOwnClass(metamodel, metaClass.id);
    if (metaClass.importedFrom) {
      throw new ApiError(400, 'A class from a library cannot be added; import the library instead');
    }

    this.assertValidClass(metaClass, 'class');

    classes.push(metaClass);

    const updated = await prisma.metamodel.update({
      where: { id: metamodelId },
      data: { classes: classes as any },
    });

    return metamodelFromRow(updated);
  }

  /**
   * Update a class in a metamodel (requires appropriate permission)
   */
  async updateClass(metamodelId: string, classId: string, updates: Partial<MetaClass>, userId: string, userRole: UserRole): Promise<Metamodel> {
    if (!canPerformOperation(userRole, 'metamodel', 'editClass')) {
      throw new ApiError(403, 'Your role does not allow editing classes');
    }

    const access = await sharingService.checkAccess('METAMODEL', metamodelId, userId);
    
    if (!access.hasAccess) {
      throw new ApiError(404, 'Metamodel not found');
    }

    if (!access.isOwner && access.permission !== 'EDITOR') {
      throw new ApiError(403, 'You do not have permission to modify this metamodel');
    }

    const metamodel = await prisma.metamodel.findFirst({
      where: { id: metamodelId },
    });

    if (!metamodel) {
      throw new ApiError(404, 'Metamodel not found');
    }

    this.assertOwnClass(metamodel, classId);
    const classes = (metamodel.classes as unknown as MetaClass[]) || [];
    const classIndex = classes.findIndex(c => c.id === classId);

    if (classIndex === -1) {
      throw new ApiError(404, 'Class not found in metamodel');
    }

    const updatedClass = { ...classes[classIndex], ...updates };
    this.assertValidClass(updatedClass, 'class');
    classes[classIndex] = updatedClass;
    if ('placement' in updates || 'superTypes' in updates) {
      this.assertValidSpatialRules(metamodel.spatialRules ?? [], classes, importsOf(metamodel));
    }

    const updated = await prisma.metamodel.update({
      where: { id: metamodelId },
      data: { classes: classes as any },
    });

    return metamodelFromRow(updated);
  }

  /**
   * Delete a class from a metamodel (requires appropriate permission)
   */
  async deleteClass(metamodelId: string, classId: string, userId: string, userRole: UserRole): Promise<Metamodel> {
    if (!canPerformOperation(userRole, 'metamodel', 'deleteClass')) {
      throw new ApiError(403, 'Your role does not allow deleting classes');
    }

    const access = await sharingService.checkAccess('METAMODEL', metamodelId, userId);
    
    if (!access.hasAccess) {
      throw new ApiError(404, 'Metamodel not found');
    }

    if (!access.isOwner && access.permission !== 'EDITOR') {
      throw new ApiError(403, 'You do not have permission to modify this metamodel');
    }

    const metamodel = await prisma.metamodel.findFirst({
      where: { id: metamodelId },
    });

    if (!metamodel) {
      throw new ApiError(404, 'Metamodel not found');
    }
    this.assertOwnClass(metamodel, classId);

    const classes = ((metamodel.classes as unknown as MetaClass[]) || []).filter(c => c.id !== classId);
    // Rules over a deleted class can no longer be evaluated.
    const spatialRules = ((metamodel.spatialRules as unknown as SpatialRule[]) || []).filter(rule => (
      !spatialRuleClassIds(rule).includes(classId)
    ));

    const updated = await prisma.metamodel.update({
      where: { id: metamodelId },
      data: { classes: classes as any, spatialRules: spatialRules as any },
    });

    return metamodelFromRow(updated);
  }

  /**
   * Add a constraint to a metamodel or class
   */
  async addConstraint(
    metamodelId: string, 
    constraint: Constraint, 
    classId: string | undefined,
    userId: string,
    userRole: UserRole
  ): Promise<Metamodel> {
    if (!canPerformOperation(userRole, 'metamodel', 'editClass')) {
      throw new ApiError(403, 'Your role does not allow adding constraints');
    }

    const access = await sharingService.checkAccess('METAMODEL', metamodelId, userId);
    
    if (!access.hasAccess) {
      throw new ApiError(404, 'Metamodel not found');
    }

    if (!access.isOwner && access.permission !== 'EDITOR') {
      throw new ApiError(403, 'You do not have permission to modify this metamodel');
    }

    const metamodel = await prisma.metamodel.findFirst({
      where: { id: metamodelId },
    });

    if (!metamodel) {
      throw new ApiError(404, 'Metamodel not found');
    }

    if (classId) {
      this.assertOwnClass(metamodel, classId);
      const classes = (metamodel.classes as unknown as MetaClass[]) || [];
      const classIndex = classes.findIndex(c => c.id === classId);

      if (classIndex === -1) {
        throw new ApiError(404, 'Class not found in metamodel');
      }

      if (!classes[classIndex].constraints) {
        classes[classIndex].constraints = [];
      }
      classes[classIndex].constraints!.push(constraint);

      const updated = await prisma.metamodel.update({
        where: { id: metamodelId },
        data: { classes: classes as any },
      });

      return metamodelFromRow(updated);
    } else {
      const constraints = (metamodel.constraints as unknown as Constraint[]) || [];
      constraints.push(constraint);

      const updated = await prisma.metamodel.update({
        where: { id: metamodelId },
        data: { constraints: constraints as any },
      });

      return metamodelFromRow(updated);
    }
  }

}

export const metamodelService = new MetamodelService();
export default metamodelService;
