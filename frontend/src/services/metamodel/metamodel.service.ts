import { LibraryRef, MetaClass, Metamodel, MetamodelImport, MetaAttribute, MetaAttributeType, MetaReference, Viewpoint } from '../../models/types';
import { v4 as uuidv4 } from 'uuid';
import { metaMetamodelService } from '../metametamodel';
import { exampleDataService } from './exampleData.service';
import { apiClient, API_ENDPOINTS } from '../core';
import { SavedChange } from './save-queue';
import { migrateMetamodels } from './metamodel-migration.service';
import { syncMetamodelToAPI, saveMetamodelToAPI, saveMetamodelChangeToAPI, deleteMetamodelFromAPI } from './metamodel-api-sync.service';
import {
  validateMetamodel,
  validateMetaClassSettings,
} from './metamodel-validation.service';
import {
  PlacementEvidence,
  migrateMetamodelPlacement,
  validateConcreteSyntaxVerticalPlacement,
  validateMetaClassPlacement,
  validateSpatialRules,
} from '../spatial';
import { LibraryUsageModel, importedLibraryOf, importsOf, libraryLabel, libraryUsages, validateImports, withImports, withoutImports } from '../libraries';
import { addMetaClass, updateMetaClass, deleteMetaClass } from './metaclass-crud.service';
import { addMetaAttribute, updateMetaAttribute, deleteMetaAttribute } from './metaattribute-crud.service';
import { 
  addMetaReference, 
  updateMetaReference, 
  deleteMetaReference,
  addReferenceAttribute,
  updateReferenceAttribute,
  deleteReferenceAttribute
} from './metareference-crud.service';

class MetamodelService {
  private metamodels: Metamodel[] = [];
  private readonly STORAGE_KEY = 'obeo_like_tool_metamodels';
  private readonly EXAMPLES_LOADED_KEY = 'obeo_like_tool_examples_loaded';
  private initPromise: Promise<void> | null = null;
  private initialized: boolean = false;
  // Track which metamodels have been synced to the database
  private syncedToDb: Set<string> = new Set();
  // Track pending save operations to prevent race conditions
  private pendingSaves: Map<string, Promise<void>> = new Map();

  private async initialize(): Promise<void> {
    try {
      // Try to load from API first
      await this.loadFromAPI();
      
      // Flat legacy sessions keep the historical demo bootstrap. A newly
      // created project is intentionally empty so its language graph is not
      // polluted with unrelated Smart Warehouse artifacts.
      if (this.metamodels.length === 0 && !apiClient.getProjectId()) {
        await this.loadExampleMetamodels();
      }
      
      this.initialized = true;
    } catch (error) {
      console.error('Error initializing MetamodelService:', error);
      // API failed - start with empty state
      this.metamodels = [];
      this.initialized = true;
    }
  }

  // Wait for initialization to complete
  async waitForInit(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.initialize();
    }
    await this.initPromise;
  }

  private async loadExampleMetamodels(): Promise<void> {
    // The example bundle carries fresh per-session ids (see ExampleDataService),
    // so this account owns every row it seeds
    const exampleMetamodels = exampleDataService.getExampleMetamodels();
    const exampleViewpoints = exampleDataService.getExampleViewpoints();

    // Get the actual core ePackage to use its real ID
    const corePackage = await metaMetamodelService.getCoreEPackageAsync();

    for (const exampleMM of exampleMetamodels) {
      const exists = this.metamodels.some(mm => mm.id === exampleMM.id);
      if (exists) continue;

      // Update the conformsTo field to use the actual ePackage ID from the database
      const metamodelWithCorrectRef = {
        ...exampleMM,
        conformsTo: corePackage.id, // Use the actual ePackage ID
      };
      this.metamodels.push(metamodelWithCorrectRef);
      // Save to API, waiting so dependent example viewpoints can be persisted
      // against the created row
      saveMetamodelToAPI(metamodelWithCorrectRef, this.syncedToDb, this.pendingSaves);
      await this.pendingSaves.get(metamodelWithCorrectRef.id)?.catch(() => {});

      if (this.syncedToDb.has(metamodelWithCorrectRef.id)) {
        await this.seedExampleViewpoints(metamodelWithCorrectRef.id, exampleViewpoints);
      }
    }
  }

  private async seedExampleViewpoints(metamodelId: string, exampleViewpoints: Viewpoint[]): Promise<void> {
    const viewpointsForMetamodel = exampleViewpoints.filter(vp => vp.metamodelId === metamodelId);
    for (const viewpoint of viewpointsForMetamodel) {
      try {
        await apiClient.post(API_ENDPOINTS.VIEWPOINTS, viewpoint);
      } catch (error) {
        // Best effort: the session cache still serves the bundle viewpoints
        console.error('Error seeding example viewpoint:', error);
      }
    }
  }

  private async loadFromAPI(): Promise<void> {
    try {
      const data = await apiClient.get<Metamodel[]>(API_ENDPOINTS.METAMODELS);
      if (data && Array.isArray(data)) {
        this.metamodels = data;
        // Mark all loaded metamodels as synced to DB
        data.forEach(mm => this.syncedToDb.add(mm.id));
        this.migrateMetamodels();
      }
    } catch (error) {
      console.error('Error loading metamodels from API:', error);
      throw error; // Re-throw to trigger fallback
    }
  }

  private migrateMetamodels(): void {
    const corePackage = metaMetamodelService.getCoreEPackage();
    migrateMetamodels(this.metamodels, corePackage);
  }

  private saveToStorage(changedMetamodelId?: string): void {
    // Sync to API only - no localStorage
    if (changedMetamodelId) {
      const metamodel = this.metamodels.find(m => m.id === changedMetamodelId);
      if (metamodel) {
        syncMetamodelToAPI(metamodel, this.syncedToDb, this.pendingSaves, () => this.getMetamodelById(changedMetamodelId));
      }
    }
  }

  /** Library classes are read-only: refuse a change to one, the way the backend does. */
  private assertOwnClass(metamodel: Metamodel, classId: string): void {
    const library = importedLibraryOf(metamodel, classId);
    if (!library) return;
    const name = metamodel.classes.find(metaClass => metaClass.id === classId)?.name || classId;
    throw new Error(`${name} comes from the library ${libraryLabel(library)}, which is read-only`);
  }

  private replaceImports(metamodelId: string, imports: MetamodelImport[]): Metamodel | undefined {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return undefined;
    const errors = validateImports(imports);
    if (errors.length > 0) throw new Error(errors[0]);
    return this.updateMetamodel(metamodelId, { ...metamodel, imports });
  }

  /** Imports a library: its classes and enums join the metamodel, read-only. */
  addImport(metamodelId: string, library: LibraryRef): Metamodel | undefined {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return undefined;
    return this.replaceImports(metamodelId, [...importsOf(metamodel), { library: library.library, version: library.version }]);
  }

  /**
   * Stops importing a library. Refused while an own class, reference, attribute
   * or spatial rule, or an element of one of `models`, uses the library.
   */
  removeImport(metamodelId: string, library: LibraryRef, models: LibraryUsageModel[] = []): Metamodel | undefined {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return undefined;
    const usages = libraryUsages(metamodel, library, models);
    if (usages.length > 0) {
      throw new Error(`Studio cannot remove the import of ${libraryLabel(library)}, because it is in use: ${usages.join('; ')}.`);
    }
    return this.replaceImports(metamodelId, importsOf(metamodel).filter(entry => entry.library !== library.library));
  }

  /** Replaces the settings of the metamodel's import of a library. Empty values are left out. */
  updateImportSettings(metamodelId: string, library: string, settings: Record<string, string>): Metamodel | undefined {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return undefined;
    const kept = Object.fromEntries(Object.entries(settings).filter(([key, value]) => key.trim() && value !== ''));
    return this.replaceImports(metamodelId, importsOf(metamodel).map(entry => {
      if (entry.library !== library) return entry;
      const { settings: _previous, ...rest } = entry;
      return Object.keys(kept).length > 0 ? { ...rest, settings: kept } : rest;
    }));
  }

  getAllMetamodels(): Metamodel[] {
    return [...this.metamodels];
  }

  getMetamodelById(id: string): Metamodel | undefined {
    return this.metamodels.find(mm => mm.id === id);
  }

  createMetamodel(name: string, description: string = ''): Metamodel {
    const corePackage = metaMetamodelService.getCoreEPackage();
    const ePackageClass = corePackage.classes.find(cls => cls.name === 'EPackage');
    
    const newMetamodel: Metamodel = {
      id: uuidv4(),
      name,
      description,
      eClass: ePackageClass ? ePackageClass.id : '',
      uri: `http://www.modeling-tool.com/${name.toLowerCase()}`,
      prefix: name.toLowerCase(),
      classes: [],
      conformsTo: corePackage.id,
      constraints: []
    };
    
    this.metamodels.push(newMetamodel);
    this.saveToStorage();
    saveMetamodelToAPI(newMetamodel, this.syncedToDb, this.pendingSaves); // Save to PostgreSQL
    return newMetamodel;
  }

  /**
   * Imports a metamodel JSON export. A file from before the Placement setting
   * gets placement values from `evidence`, the local models and viewpoints of
   * the metamodel, by the same rule as the database migration.
   */
  importMetamodel(importedData: Metamodel, evidence: PlacementEvidence = {}): Metamodel {
    if (!importedData.id || !importedData.name || !Array.isArray(importedData.classes)) {
      throw new Error('Invalid metamodel format');
    }
    const importErrors = validateImports(importedData.imports);
    if (importErrors.length > 0) throw new Error(importErrors[0]);
    const metamodelData = withImports(migrateMetamodelPlacement(importedData, evidence));
    const policyErrors = validateMetaClassSettings(metamodelData);
    if (policyErrors.length > 0) throw new Error(policyErrors[0]);
    if (metamodelData.spatialRules !== undefined) {
      const ruleErrors = validateSpatialRules(metamodelData.spatialRules, metamodelData);
      if (ruleErrors.length > 0) throw new Error(ruleErrors[0]);
    }

    const corePackage = metaMetamodelService.getCoreEPackage();
    const importedMetamodel: Metamodel = {
      ...metamodelData,
      conformsTo: metamodelData.conformsTo && metamodelData.conformsTo !== 'core-ecore'
        ? metamodelData.conformsTo
        : corePackage.id,
      constraints: metamodelData.constraints || []
    };

    const existingIndex = this.metamodels.findIndex(m => m.id === importedMetamodel.id);
    if (existingIndex >= 0) {
      this.metamodels[existingIndex] = importedMetamodel;
    } else {
      this.metamodels.push(importedMetamodel);
    }

    this.saveToStorage(importedMetamodel.id);
    return importedMetamodel;
  }

  async deleteMetamodel(id: string): Promise<boolean> {
    if (!this.metamodels.some(mm => mm.id === id)) {
      return false;
    }

    // Let an in-flight save settle first, otherwise its 404 fallback can
    // re-create the metamodel right after we delete it
    await this.waitForPendingSave(id);

    try {
      await deleteMetamodelFromAPI(id);
    } catch (error) {
      // A metamodel that never reached the database has nothing to delete
      // there; any other refusal (dependent models, not the owner) must keep
      // the local copy so the UI stays consistent with the server
      const missingRemotely =
        !this.syncedToDb.has(id) &&
        error instanceof Error &&
        /not found/i.test(error.message);
      if (!missingRemotely) {
        throw error;
      }
    }

    this.metamodels = this.metamodels.filter(mm => mm.id !== id);
    this.syncedToDb.delete(id);
    return true;
  }

  addMetaClass(metamodelId: string, name: string, abstract: boolean = false): MetaClass | null {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) {
      console.error('Metamodel not found:', metamodelId);
      return null;
    }

    const corePackage = metaMetamodelService.getCoreEPackage();
    const newClass = addMetaClass(metamodel, name, abstract, corePackage);
    
    if (newClass) {
      // Save changes to storage and sync to API
      this.saveToStorage(metamodelId);
    }
    
    return newClass;
  }

  addMetaAttribute(
    metamodelId: string,
    classId: string,
    name: string,
    type: MetaAttributeType,
    defaultValue?: any,
    required?: boolean,
    many: boolean = false
  ): MetaAttribute | null {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return null;
    this.assertOwnClass(metamodel, classId);

    const corePackage = metaMetamodelService.getCoreEPackage();
    const newAttribute = addMetaAttribute(
      metamodel, 
      classId, 
      name, 
      type, 
      defaultValue, 
      required, 
      many, 
      corePackage
    );

    if (newAttribute) {
      this.saveToStorage(metamodelId);
    }

    return newAttribute;
  }

  addMetaReference(
    metamodelId: string,
    sourceClassId: string,
    name: string,
    targetClassId: string,
    containment: boolean = false,
    lowerBound: number = 0,
    upperBound: number | '*' = '*',
    opposite?: string,
    allowSelfReference: boolean = false
  ): MetaReference | null {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return null;
    this.assertOwnClass(metamodel, sourceClassId);

    const corePackage = metaMetamodelService.getCoreEPackage();
    const newReference = addMetaReference(
      metamodel,
      sourceClassId,
      name,
      targetClassId,
      containment,
      lowerBound,
      upperBound,
      opposite,
      allowSelfReference,
      corePackage
    );

    if (newReference) {
      this.saveToStorage(metamodelId);
    }

    return newReference;
  }

  // Add an attribute to a reference
  addReferenceAttribute(
    metamodelId: string,
    classId: string,
    referenceId: string,
    name: string,
    type: MetaAttributeType,
    defaultValue?: any,
    required?: boolean,
    many: boolean = false
  ): MetaAttribute | null {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return null;
    this.assertOwnClass(metamodel, classId);

    const corePackage = metaMetamodelService.getCoreEPackage();
    const newAttribute = addReferenceAttribute(
      metamodel,
      classId,
      referenceId,
      name,
      type,
      defaultValue,
      required,
      many,
      corePackage
    );

    if (newAttribute) {
      this.saveToStorage(metamodelId);
    }

    return newAttribute;
  }

  // Delete a reference attribute
  deleteReferenceAttribute(
    metamodelId: string,
    classId: string,
    referenceId: string,
    attributeId: string
  ): boolean {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return false;
    this.assertOwnClass(metamodel, classId);

    const result = deleteReferenceAttribute(metamodel, classId, referenceId, attributeId);
    
    if (result) {
      this.saveToStorage(metamodelId);
    }
    return result;
  }

  // Update a reference attribute
  updateReferenceAttribute(
    metamodelId: string,
    classId: string,
    referenceId: string,
    attributeId: string,
    updates: Partial<MetaAttribute>
  ): boolean {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return false;
    this.assertOwnClass(metamodel, classId);

    const result = updateReferenceAttribute(metamodel, classId, referenceId, attributeId, updates);

    if (result) {
      this.saveToStorage(metamodelId);
    }
    return result;
  }

  // Methods for updating and deleting classes, attributes, and references
  updateMetaClass(metamodelId: string, classId: string, updates: Partial<MetaClass>): boolean {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return false;
    this.assertOwnClass(metamodel, classId);

    const currentClass = metamodel.classes.find(metaClass => metaClass.id === classId);
    if (!currentClass) return false;
    const nextClass = { ...currentClass, ...updates };
    const policyErrors = [
      ...validateMetaClassPlacement(nextClass.placement, 'class.placement'),
      ...(nextClass.concreteSyntax === undefined
        ? []
        : validateConcreteSyntaxVerticalPlacement(nextClass.concreteSyntax, 'class.concreteSyntax')),
    ];
    if (policyErrors.length > 0) throw new Error(policyErrors[0]);

    const result = updateMetaClass(metamodel, classId, updates);

    if (result) {
      this.saveToStorage(metamodelId);
    }
    return result;
  }

  updateMetaAttribute(
    metamodelId: string,
    classId: string,
    attributeId: string,
    updates: Partial<MetaAttribute>
  ): boolean {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return false;
    this.assertOwnClass(metamodel, classId);

    const result = updateMetaAttribute(metamodel, classId, attributeId, updates);

    if (result) {
      this.saveToStorage(metamodelId);
    }
    return result;
  }

  updateMetaReference(
    metamodelId: string,
    classId: string,
    referenceId: string,
    updates: Partial<MetaReference>
  ): boolean {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return false;
    this.assertOwnClass(metamodel, classId);

    const result = updateMetaReference(metamodel, classId, referenceId, updates);

    if (result) {
      this.saveToStorage(metamodelId);
    }
    return result;
  }

  deleteMetaClass(metamodelId: string, classId: string): boolean {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return false;
    this.assertOwnClass(metamodel, classId);

    const result = deleteMetaClass(metamodel, classId);
    
    if (result) {
      this.saveToStorage(metamodelId);
    }
    return result;
  }

  deleteMetaAttribute(metamodelId: string, classId: string, attributeId: string): boolean {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return false;
    this.assertOwnClass(metamodel, classId);

    const result = deleteMetaAttribute(metamodel, classId, attributeId);
    
    if (result) {
      this.saveToStorage(metamodelId);
    }
    return result;
  }

  deleteMetaReference(metamodelId: string, classId: string, referenceId: string): boolean {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return false;
    this.assertOwnClass(metamodel, classId);

    const result = deleteMetaReference(metamodel, classId, referenceId);
    
    if (result) {
      this.saveToStorage(metamodelId);
    }
    return result;
  }

  // Check if a metamodel conforms to its meta-metamodel
  validateMetamodel(metamodelId: string): { valid: boolean; issues: string[] } {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) {
      return { valid: false, issues: ['Metamodel not found'] };
    }

    return validateMetamodel(metamodel);
  }

  /**
   * Update an existing metamodel
   * @param id The ID of the metamodel to update
   * @param updatedMetamodel The new metamodel data
   * @returns The updated metamodel or undefined if not found
   */
  updateMetamodel(id: string, updatedMetamodel: Metamodel): Metamodel | undefined {
    const index = this.metamodels.findIndex(m => m.id === id);
    if (index === -1) return undefined;
    const metamodel = withImports(updatedMetamodel);
    const policyErrors = validateMetaClassSettings(metamodel);
    if (policyErrors.length > 0) throw new Error(policyErrors[0]);
    
    this.metamodels[index] = metamodel;
    this.saveToStorage(id);
    return metamodel;
  }

  /**
   * Changes a metamodel and waits for the server. The change gets the
   * metamodel as it is after the earlier saves. When the save fails, it
   * rejects and Studio keeps the metamodel as it was.
   */
  saveMetamodel(id: string, change: (current: Metamodel) => Metamodel): Promise<SavedChange<Metamodel>> {
    return saveMetamodelChangeToAPI(id, {
      read: () => this.getMetamodelById(id),
      write: next => { this.metamodels = this.metamodels.map(candidate => (candidate.id === id ? next : candidate)); },
      change: current => {
        const changed = change(current);
        if (changed === current) return current;
        const metamodel = withImports(changed);
        const errors = [...validateImports(metamodel.imports), ...validateMetaClassSettings(metamodel)];
        if (errors.length > 0) throw new Error(errors[0]);
        return metamodel;
      },
    }, this.syncedToDb, this.pendingSaves);
  }

  /**
   * Download metamodel as JSON file
   * @param metamodelId The ID of the metamodel to download
   * @returns True if download was initiated, false otherwise
   */
  downloadMetamodelAsJson(metamodelId: string): boolean {
    const metamodel = this.getMetamodelById(metamodelId);
    if (!metamodel) return false;
    
    // The file holds the metamodel as Studio stores it: its own classes and its imports.
    const blob = new Blob([JSON.stringify(withoutImports(metamodel), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${metamodel.name.replace(/\s+/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    
    return true;
  }

  async waitForPendingSave(id: string): Promise<void> {
    await this.pendingSaves.get(id);
  }

  /**
   * Clear cache and re-initialize from API
   * Used when user logs in/out to ensure fresh data
   */
  async clearCacheAndReinitialize(): Promise<void> {
    console.log('MetamodelService: Clearing cache and reinitializing');
    this.metamodels = [];
    this.syncedToDb.clear();
    this.pendingSaves.clear();
    this.initialized = false;
    this.initPromise = this.initialize();
    await this.initPromise;
  }

  /**
   * Clear cache locally without making API calls
   * Used on logout to prevent 401 errors
   */
  clearCacheLocal(): void {
    console.log('MetamodelService: Clearing cache locally');
    this.metamodels = [];
    this.syncedToDb.clear();
    this.pendingSaves.clear();
    this.initialized = false;
    this.initPromise = null;
  }
}

export const metamodelService = new MetamodelService();
