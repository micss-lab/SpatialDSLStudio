import {
  Diagram,
  DiagramElement,
  Metamodel,
  Model,
  ModelElement,
} from '../../models/types';
import { metamodelService } from '../metamodel';
import { modelService } from '../model';
import { codegenInheritanceUtilsService } from './codegen-inheritance-utils.service';
import { elementPlacement, isPlaced, placementLookup, resolvePlacement } from '../spatial';
import { behaviourElements, behaviourLanguage, ownerBehaviours } from '../behaviour/behaviour-net';
import { behaviourCode } from '../behaviour/behaviour-code';
import { modelData } from './model-data';
import { PlacementReadTracker } from './packaging/placement-reads';
import {
  AssetBindings,
  PlanSceneAssetsOptions,
  SceneAssetPlan,
  SceneElementInput,
  classModelFileId,
  elementModelFileId,
  planSceneAssets,
} from './packaging/scene-assets';

/**
 * Service for building template contexts from diagram and model elements
 */
export class CodegenContextBuilderService {
  private getStableElementSortParts(element: DiagramElement | ModelElement): [string, string, string] {
    const name = element.style?.name || (element as any).name || '';
    return [
      name.toLowerCase(),
      element.modelElementId || '',
      element.id || '',
    ];
  }

  sortElementsForGeneration<T extends DiagramElement | ModelElement>(elements: T[]): T[] {
    return [...elements].sort((left, right) => {
      const leftParts = this.getStableElementSortParts(left);
      const rightParts = this.getStableElementSortParts(right);

      for (let index = 0; index < leftParts.length; index += 1) {
        if (leftParts[index] < rightParts[index]) return -1;
        if (leftParts[index] > rightParts[index]) return 1;
      }

      return 0;
    });
  }

  prepareElementsContext(
    elements: Array<DiagramElement | ModelElement>,
    metamodel?: Metamodel,
    placementReads?: PlacementReadTracker
  ): any[] {
    return this.sortElementsForGeneration(elements)
      .map(element => this.prepareSingleElementContext(element, metamodel, placementReads));
  }

  /**
   * Prepares a context for a single model element. Placement fields (X, Y,
   * Z, RZ, sizes) are present only when the element's class has placement
   * 2D or 3D, and come only from the element's placement, never from the
   * layout of a diagram.
   * @param element The model element or diagram element
   * @param metamodel The element's metamodel; when omitted, the metamodel of the model that holds the element
   * @param placementReads Records template reads of placement fields on unplaced elements
   * @returns A context object with all element properties
   */
  prepareSingleElementContext(element: any, metamodel?: Metamodel, placementReads?: PlacementReadTracker): any {
    // Start with basic properties
    const context: any = {
      id: element.id,
      name: element.style?.name || element.name || element.id,
      type: element.modelElementId || element.type,
      metaClassId: element.modelElementId || element.type,
    };

    // Try to resolve the corresponding model element to merge attribute values
    let resolvedModel: Model | undefined;
    let resolvedModelElement: ModelElement | undefined;
    try {
      const allModels = modelService.getAllModels();
      for (const m of allModels) {
        // For diagram elements, use linkedModelElementId to find the actual model element
        if (element.style?.linkedModelElementId) {
          const found = m.elements.find(e => e.id === element.style.linkedModelElementId);
          if (found) {
            resolvedModel = m;
            resolvedModelElement = found;
            break;
          }
        }
        // Fallback: direct id match (model element case - when iterating model elements directly)
        if (element.id) {
          const foundById = m.elements.find(e => e.id === element.id);
          if (foundById) {
            resolvedModel = m;
            resolvedModelElement = foundById;
            break;
          }
        }
      }
    } catch {}

    const elementMetamodel = metamodel
      ?? (resolvedModel ? metamodelService.getMetamodelById(resolvedModel.conformsTo) : undefined);
    const placement = elementMetamodel ? resolvePlacement(elementMetamodel, context.metaClassId) : 'none';
    const placed = isPlaced(placement);
    const flat = placement === '2d';

    // Try to parse appearance object which may contain 3D properties
    let appearance: any = {};
    if (element.style?.appearance) {
      try {
        appearance = JSON.parse(element.style.appearance);
      } catch (e) {
        console.error('Error parsing appearance:', e);
      }
    }
    if (element.presentation?.appearance) {
      appearance = {
        ...appearance,
        ...element.presentation.appearance
      };
    }

    // Add all attributes from style (diagram or model element style)
    if (element.style) {
      // Process all style properties
      Object.keys(element.style).forEach(key => {
        context[key] = element.style[key];
        if (!placed) return;

        if (['x', 'y', 'rz', 'width', 'height', 'length'].includes(key.toLowerCase())) {
          // Also add capitalized version for standard 2D properties
          const capitalizedKey = key.charAt(0).toUpperCase() + key.slice(1).toLowerCase();
          context[capitalizedKey] = element.style[key];
        }
      });
    }

    const presentation = element.presentation || resolvedModelElement?.presentation;
    if (presentation) {
      context.presentation = presentation;
      if (presentation.position2D) context.position2D = presentation.position2D;
      if (presentation.size2D) context.size2D = presentation.size2D;
    }

    if (placed) {
      const fields = elementPlacement({ placement: element.placement || resolvedModelElement?.placement }, placement);
      context.placement = fields;
      if (fields.position) {
        context.X = fields.position.x;
        context.Y = fields.position.y;
        context.Z = fields.position.z;
        context.BaseElevationMm = fields.position.z;
      }
      if (fields.rotationZ !== undefined) context.RZ = fields.rotationZ;
      if (fields.size) {
        context.Length = context.Length ?? fields.size.extentXMm;
        context.Width = context.Width ?? fields.size.extentYMm;
        context.Height = context.Height ?? fields.size.extentZMm;
      }
    }

    // If we resolved a model element, merge its style (attribute values) so inherited attributes are accessible
    if (resolvedModelElement && resolvedModelElement.style) {
      Object.keys(resolvedModelElement.style).forEach(attrName => {
        if (context[attrName] === undefined) {
          context[attrName] = resolvedModelElement!.style[attrName];
        }
      });
    }

    // Add properties from appearance if not already set
    if (placed && appearance) {
      // Width alias is the domain Y extent (heightMm).
      if (context.Width === undefined && appearance.heightMm !== undefined) {
        context.Width = appearance.heightMm;
      }
      
      // Height alias is the vertical Z extent (depthMm).
      if (context.Height === undefined && appearance.depthMm !== undefined) {
        context.Height = flat ? 0 : appearance.depthMm;
      }
      
      // Length alias is the domain X extent (widthMm).
      if (context.Length === undefined && appearance.widthMm !== undefined) {
        context.Length = appearance.widthMm;
      }
    }

    // Add references
    if (element.references) {
      Object.keys(element.references).forEach(key => {
        context[key] = element.references[key];
      });
    }

    // If we have metamodel context for this element, compute an attributes array with values
    if (resolvedModel && resolvedModelElement) {
      const mm = metamodelService.getMetamodelById(resolvedModel.conformsTo);
      if (mm) {
        const metaCls = mm.classes.find(c => c.id === resolvedModelElement!.modelElementId);
        if (metaCls) {
          const flatAttrs = codegenInheritanceUtilsService.getAllAttributes(metaCls, mm);
          context.attributes = flatAttrs.map(attr => ({
            ...attr,
            value: resolvedModelElement!.style ? resolvedModelElement!.style[attr.name] : undefined
          }));
        }
      }
    }

    if (!placed) {
      const className = elementMetamodel?.classes.find(cls => cls.id === context.metaClassId)?.name || context.metaClassId;
      placementReads?.watch(context, className);
      return context;
    }

    // Use default values if still undefined
    if (context.Width === undefined) {
      context.Width = 800; // Default heightMm from appearance service
    }
    
    if (context.Length === undefined) {
      context.Length = 500; // Default widthMm from appearance service
    }
    
    if (context.Height === undefined) {
      context.Height = flat ? 0 : 200; // Default depthMm from appearance service
    }

    return context;
  }

  /**
   * Picks the 3D asset of every element from a configuration's 3D assets and
   * the 3D models uploaded for elements and classes.
   */
  planSceneAssets(
    elements: Array<DiagramElement | ModelElement>,
    metamodel: Metamodel,
    bindings?: AssetBindings,
    options?: PlanSceneAssetsOptions
  ): SceneAssetPlan {
    return planSceneAssets(bindings, this.sceneElementInputs(elements, metamodel), options);
  }

  /** What scene asset planning needs to know about each element. */
  sceneElementInputs(elements: Array<DiagramElement | ModelElement>, metamodel: Metamodel): SceneElementInput[] {
    const classNames = new Map(metamodel.classes.map(cls => [cls.id, cls.name]));
    const placementOf = placementLookup(metamodel);
    return elements.map(element => ({
      id: element.id,
      name: element.style?.name || element.id,
      className: classNames.get(element.modelElementId) || element.modelElementId,
      placed: isPlaced(placementOf(element.modelElementId)) && Boolean(element.placement?.position),
      modelFileId: elementModelFileId(element as ModelElement),
      classModelFileId: classModelFileId(metamodel.classes, element.modelElementId),
      attributes: element.style || {},
    }));
  }

  /**
   * Prepares a multi-element context for template generation
   */
  prepareMultiElementContext(
    elements: Array<DiagramElement | ModelElement>,
    diagram: Diagram,
    metamodel: Metamodel,
    plan: SceneAssetPlan = this.planSceneAssets(elements, metamodel),
    placementReads?: PlacementReadTracker
  ): any {
    const context: any = {};
    
    // Group elements by metamodel class ID
    const elementsByClass: Record<string, any[]> = {};
    // Group elements by metaclass name
    const elementsByClassName: Record<string, any[]> = {};
    const placedElementsByClassName: Record<string, any[]> = {};
    const elementContextById: Record<string, any> = {};
    
    // Create a map of metaclass IDs to names for quick lookup
    const metaclassIdToName: Record<string, string> = {};
    metamodel.classes.forEach(cls => {
      metaclassIdToName[cls.id] = cls.name;
    });
    
    console.log('Metaclass ID to Name mapping:', metaclassIdToName);
    
    // First, index all elements by their name for direct access
    const sortedElements = this.sortElementsForGeneration(elements);
    sortedElements.forEach(element => {
      const name = element.style.name;
      if (!name) return;
      
      // Create an element context
      const elementContext = this.prepareSingleElementContext(element, metamodel, placementReads);
      elementContext.className = metaclassIdToName[element.modelElementId] || element.modelElementId;
      elementContext.sceneAsset = plan.assets.get(element.id);
      elementContextById[element.id] = elementContext;
      
      // Add to the context by name
      context[name] = elementContext;
      
      // Group by class type (using ID)
      const modelElementId = element.modelElementId;
      if (!elementsByClass[modelElementId]) {
        elementsByClass[modelElementId] = [];
      }
      elementsByClass[modelElementId].push(elementContext);
      
      // Group by class name if we can find it
      const metaclassName = metaclassIdToName[modelElementId];
      if (metaclassName) {
        if (!elementsByClassName[metaclassName]) {
          elementsByClassName[metaclassName] = [];
        }
        elementsByClassName[metaclassName].push(elementContext);
        if (elementContext.placement?.position) {
          (placedElementsByClassName[metaclassName] ||= []).push(elementContext);
        }
      }
    });

    // Assign the stable runtime identifiers shared by generated Visual
    // Components configuration and the Isaac Sim OPC UA bridge.
    (elementsByClassName.MobileRobot || []).forEach((elementContext, index) => {
      elementContext.opcNodeId = `Robot${index + 1}`;
      elementContext.generationIndex = index + 1;
    });
    (elementsByClassName.Conveyor || []).forEach((elementContext, index) => {
      elementContext.opcNodeId = `Conveyor${index + 1}`;
      elementContext.generationIndex = index + 1;
    });
    (elementsByClassName.WarehouseController || []).forEach((elementContext, index) => {
      elementContext.controlId = `Controller${index + 1}`;
      elementContext.generationIndex = index + 1;
    });
    (elementsByClassName.Task || []).forEach((elementContext, index) => {
      elementContext.taskId = `Task${index + 1}`;
      elementContext.generationIndex = index + 1;
    });
    (elementsByClassName.Product || []).forEach((elementContext, index) => {
      elementContext.productId = `Product${index + 1}`;
      elementContext.generationIndex = index + 1;
    });

    const language = behaviourLanguage(metamodel);
    const behaviourInputs = behaviourElements(elements, language);
    const behaviours = ownerBehaviours(behaviourInputs);
    Object.keys(behaviours.netIdByOwner).forEach(ownerId => {
      if (elementContextById[ownerId]) elementContextById[ownerId].behaviourNetId = behaviours.netIdByOwner[ownerId];
    });

    // Preserve raw reference IDs for backwards compatibility and additionally
    // expose immutable target summaries so templates never need hard-coded IDs.
    const targetSummary = (targetId: string): any => {
      const target = elementContextById[targetId];
      if (!target) return { id: targetId, unresolved: true };
      return {
        id: target.id,
        name: target.name,
        className: target.className,
        opcNodeId: target.opcNodeId,
        controlId: target.controlId,
        taskId: target.taskId,
        productId: target.productId,
      };
    };
    sortedElements.forEach(element => {
      const source = elementContextById[element.id];
      source.resolvedReferences = {};
      const rawReferences = 'references' in element ? element.references : {};
      Object.entries(rawReferences || {}).forEach(([referenceName, rawValue]) => {
        if (Array.isArray(rawValue)) {
          source.resolvedReferences[referenceName] = rawValue.map(value => targetSummary(String(value)));
        } else if (typeof rawValue === 'string') {
          source.resolvedReferences[referenceName] = targetSummary(rawValue);
        } else {
          source.resolvedReferences[referenceName] = rawValue;
        }
      });
    });
    
    // Add all elements by class groups 
    context.elementsByClass = elementsByClass;
    context.elementsByClassName = elementsByClassName;
    context.placedElementsByClassName = placedElementsByClassName;
    context.assetManifest = plan.manifest;
    context.modelElements = modelData(elements as ModelElement[], metamodel);
    context.behaviourNets = behaviours.nets;
    context.behaviourCode = behaviourCode(behaviours.nets, behaviourInputs, language, metamodel);
    
    // Count elements by type (using IDs)
    context.countByClass = {};
    Object.keys(elementsByClass).forEach(key => {
      context.countByClass[key] = elementsByClass[key].length;
    });
    
    // Count elements by class name
    context.countByClassName = {};
    Object.keys(elementsByClassName).forEach(key => {
      context.countByClassName[key] = elementsByClassName[key].length;
    });
    
    // Debug logging to help identify the correct structure
    console.log('Multi-element context created:', {
      "Number of named elements": Object.keys(context).length - 4, // Subtract elementsByClass, elementsByClassName, countByClass, countByClassName
      "Element class groups by ID": Object.keys(elementsByClass),
      "Element counts by ID": context.countByClass,
      "Element class groups by name": Object.keys(elementsByClassName),
      "Element counts by name": context.countByClassName,
      "Sample element names": Object.keys(context).filter(key => !['elementsByClass', 'elementsByClassName', 'countByClass', 'countByClassName'].includes(key)).slice(0, 5)
    });
    
    return context;
  }
}

export const codegenContextBuilderService = new CodegenContextBuilderService();
