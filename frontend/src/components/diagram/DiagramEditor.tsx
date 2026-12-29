import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Stage, Layer, Rect, Text, Group, Line, Circle, Ellipse, Image, Label, Tag } from 'react-konva';
import { 
  Box, 
  Typography, 
  Drawer, 
  Button,
  Alert,
} from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import {
  concreteSyntaxResolver,
  diagramService,
  diagramToolExecutionService,
  floorPlanPosition,
  getExecutableToolType,
  isFloorPlan,
  viewValidationService,
} from '../../services/diagram';
import { modelService } from '../../services/model';
import { isPlaced, placementLookup } from '../../services/spatial';
import { viewpointService } from '../../services/viewpoint.service';
import { DiagramElement, ModelElement, ToolDefinition, ValidationIssue } from '../../models/types';
import DiagramPalette, { DiagramPaletteDragItem } from '../palette/DiagramPalette';
import DiagramElementProperties from './DiagramElementProperties';
import RuleVisualizationPanel from './RuleVisualizationPanel';
import ViewValidationPanel from './ViewValidationPanel';
import BehaviourRunPanel from './BehaviourRunPanel';
import { useViewValidation } from './shared/hooks/useViewValidation';
import { useBehaviourClickThrough } from './shared/hooks/useBehaviourClickThrough';
import { useDiagramData, useElementSelection } from './shared/hooks';
import { 
  formatLabel,
  getAppearanceSettings, 
  getElementLabel,
  getAttachedNodePosition,
  getEdgeEndpointPair,
  getElementBounds,
  getElementCenter,
  getFillColor,
  getNearestAttachmentOnBoundary,
  getArrowhead,
  getPolylineMidpoint,
  getSelfReferencePath,
  getShapeBoundaryPoint,
  getShapeGeometry,
  getStrokeColor,
  getStrokeWidth
} from './2d/utils/appearanceUtils';
import { ToolBar2D, ReferenceSelectionDialog } from './2d/components';
import type { PinCreationOption } from '../../services/diagram/diagram.service';

interface DiagramEditorProps {
  diagramId: string;
  canApplyQuickFix?: boolean;
  /** The model element to select when the view opens. */
  focusElementId?: string;
}

const NODE_LABEL_MIN_WIDTH = 140;

const DiagramEditor: React.FC<DiagramEditorProps> = ({ diagramId, canApplyQuickFix = false, focusElementId }) => {
  // Load diagram data using shared hook
  const { diagram, setDiagram, metamodel, model } = useDiagramData(diagramId);
  
  // Element selection using shared hook
  const { selectedElement, setSelectedElement } = useElementSelection<DiagramElement>();
  
  // Component state
  const [isDrawingEdge, setIsDrawingEdge] = useState(false);
  const [edgeStartElement, setEdgeStartElement] = useState<DiagramElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [draggingElement, setDraggingElement] = useState<DiagramElement | null>(null);
  const [draggingPaletteItem, setDraggingPaletteItem] = useState<DiagramPaletteDragItem | null>(null);
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [isDraggingPaletteItem, setIsDraggingPaletteItem] = useState(false);
  const [tempEdgePoints, setTempEdgePoints] = useState<Array<{x: number, y: number}> | null>(null);
  const [availableReferences, setAvailableReferences] = useState<any[]>([]);
  const [showReferenceDialog, setShowReferenceDialog] = useState(false);
  const [pendingEdgeData, setPendingEdgeData] = useState<{sourceId: string, targetId: string} | null>(null);
  const [highlightedElements, setHighlightedElements] = useState<string[]>([]);
  const [behaviourRunOpen, setBehaviourRunOpen] = useState(false);
  const [activeTool, setActiveTool] = useState<ToolDefinition | null>(null);
  const [reconnectEdge, setReconnectEdge] = useState<DiagramElement | null>(null);
  const [toolFeedback, setToolFeedback] = useState<{
    severity: 'info' | 'success' | 'error';
    message: string;
  } | null>(null);

  // Zoom and pan states
  const [scale, setScale] = useState(1);
  const [stagePosition, setStagePosition] = useState({ x: 0, y: 0 });
  const [isDraggingStage, setIsDraggingStage] = useState(false);
  const [lastPointerPosition, setLastPointerPosition] = useState({ x: 0, y: 0 });

  // Refs
  const stageRef = useRef<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Cache for loaded images to prevent flickering
  const imageCache = useMemo(() => new Map<string, HTMLImageElement>(), []);
  const activeRepresentationDescription = useMemo(() => (
    diagram ? viewpointService.resolveRepresentationDescription(diagram).representationDescription : undefined
  ), [diagram]);
  const activeToolType = activeTool ? getExecutableToolType(activeTool) : undefined;
  const { issues: validationIssues, validate: validateView } = useViewValidation(diagram, Boolean(draggingElement));

  const handleValidationIssueSelect = useCallback((issue: ValidationIssue) => {
    const currentDiagram = diagramService.getDiagramById(diagramId);
    if (!currentDiagram) return;
    const element = viewValidationService.findElementForIssue(currentDiagram, issue);
    if (!element) return;

    setSelectedElement(element);
    if (element.type === 'node') {
      const center = getElementCenter(element);
      setStagePosition({
        x: stageSize.width / 2 - center.x * scale,
        y: stageSize.height / 2 - center.y * scale,
      });
    }
    requestAnimationFrame(() => stageRef.current?.batchDraw());
  }, [diagramId, scale, setSelectedElement, stageSize.height, stageSize.width]);

  const focusedRequest = useRef<string | undefined>(undefined);
  useEffect(() => {
    const key = focusElementId && `${diagramId}:${focusElementId}`;
    if (!key || !diagram || stageSize.width === 0 || focusedRequest.current === key) return;
    focusedRequest.current = key;
    handleValidationIssueSelect({ elementId: focusElementId, severity: 'info', message: '' });
  }, [diagram, diagramId, focusElementId, handleValidationIssueSelect, stageSize.width]);

  const cancelActiveTool = useCallback(() => {
    setActiveTool(null);
    setReconnectEdge(null);
    setIsDrawingEdge(false);
    setEdgeStartElement(null);
    setTempEdgePoints(null);
    setToolFeedback(null);
  }, []);

  const handleToolActivate = useCallback((tool: ToolDefinition) => {
    const type = getExecutableToolType(tool);
    setActiveTool(tool);
    setReconnectEdge(null);
    setEdgeStartElement(null);
    setTempEdgePoints(null);
    setIsDrawingEdge(type === 'create-edge');

    const instruction = type === 'create-edge'
      ? `Select a source node, then a target node for “${tool.name}”.`
      : type === 'delete'
        ? `Select the node or edge to remove with “${tool.name}”.`
        : type === 'reconnect'
          ? `Select an edge, then select its new target for “${tool.name}”.`
          : `“${tool.name}” is active.`;
    setToolFeedback({ severity: 'info', message: instruction });
  }, []);

  // Stage size handler. The behaviour run panel changes the canvas width, so it runs again when the panel opens or closes.
  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        const containerWidth = containerRef.current.offsetWidth;
        const containerHeight = containerRef.current.offsetHeight || window.innerHeight - 64;
        
        console.log('Updating stage size:', { containerWidth, containerHeight });
        
        setStageSize({
          width: containerWidth,
          height: containerHeight
        });
        
        // Force redraw of stage with new dimensions
        if (stageRef.current) {
          stageRef.current.width(containerWidth);
          stageRef.current.height(containerHeight);
          stageRef.current.batchDraw();
        }
      }
    };
    
    // Initial update
    updateSize();
    
    // Add resize listener
    window.addEventListener('resize', updateSize);
    
    // Also run after a small delay to ensure container has fully rendered
    const timerId = setTimeout(updateSize, 500);
    
    return () => {
      window.removeEventListener('resize', updateSize);
      clearTimeout(timerId);
    };
  }, [behaviourRunOpen]);

  // Save changes when diagram or elements change
  const saveChanges = () => {
    if (diagram) {
      // Get the latest version from the service
      const updatedDiagram = diagramService.getDiagramById(diagramId);
      
      if (updatedDiagram) {
        // Update local state with the refreshed diagram
        setDiagram(updatedDiagram);
        
        // If an element was selected, update it with the latest data
        if (selectedElement) {
          const updatedElement = updatedDiagram.elements.find(
            e => e.id === selectedElement.id
          );
          if (updatedElement) {
            setSelectedElement(updatedElement);
          }
        }
        
        // Force redraw the stage
        if (stageRef.current) {
          stageRef.current.batchDraw();
        }
        
        console.log('Diagram updated:', updatedDiagram);
      }
    }
  };

  const getLinkedModelElementId = useCallback((element: DiagramElement): string => {
    return element.style?.linkedModelElementId || element.style?.modelElementRefId || element.id;
  }, []);

  const shownModelElementIds = useMemo(() => (diagram?.elements || [])
    .filter(element => element.type === 'node')
    .map(getLinkedModelElementId), [diagram, getLinkedModelElementId]);
  const clickThrough = useBehaviourClickThrough(model, metamodel, shownModelElementIds);
  const showsBehaviour = clickThrough.behaviours.length > 0;
  const runActive = behaviourRunOpen && showsBehaviour;
  const enabledTransitionIds = new Set(runActive ? clickThrough.enabled.map(transition => transition.id) : []);

  const getPinBoundaryAttachment = useCallback((element: DiagramElement, x: number, y: number) => {
    if (!diagram) return null;

    const modelElementId = getLinkedModelElementId(element);
    const pinDetails = diagramService.getPinAttachmentDetails(diagramId, modelElementId);
    if (!pinDetails.isPin || !pinDetails.ownerElementId) return null;

    const ownerElement = diagram.elements.find(candidate => candidate.id === pinDetails.ownerElementId);
    if (!ownerElement || ownerElement.type !== 'node') return null;

    const width = element.width || 16;
    const height = element.height || 16;
    const ownerBounds = getElementBounds(ownerElement);
    const attachment = getNearestAttachmentOnBoundary(
      ownerBounds,
      { x: x + width / 2, y: y + height / 2 },
      pinDetails.allowedSides
    );
    const position = getAttachedNodePosition(
      ownerBounds,
      { width, height },
      attachment.side,
      attachment.attachmentOffsetRatio
    );

    return {
      ...attachment,
      ownerElementId: ownerElement.id,
      position,
    };
  }, [diagram, diagramId, getLinkedModelElementId]);

  const handleStageClick = (e: any) => {
    // If we're drawing an edge and already have a start element
    if (isDrawingEdge && edgeStartElement && metamodel && diagram) {
      const { x, y } = e.target.getStage().getPointerPosition();
      
      // Check if we clicked on an empty area (to create a bend point) or on another element
      const targetElement = findElementAtPosition(x, y);
      
      if (targetElement && targetElement.type === 'node') {
        if (activeTool && activeToolType === 'create-edge') {
          handleCreateEdge(edgeStartElement.id, targetElement.id, activeTool.referenceId || '');
          setIsDrawingEdge(false);
          setEdgeStartElement(null);
          setTempEdgePoints(null);
          return;
        }

        // Case 1: Clicked on another node - create regular edge or self-reference
        const sourceMetaClass = metamodel.classes.find(c => c.id === edgeStartElement.modelElementId);
        const targetMetaClass = metamodel.classes.find(c => c.id === targetElement.modelElementId);
        
        if (sourceMetaClass && targetMetaClass) {
          // Find a valid reference in the metamodel
          const validReferences = sourceMetaClass.references.filter(ref => {
            // If target is the same as source, check if self-references are allowed
            if (targetElement.id === edgeStartElement.id) {
              return ref.target === targetMetaClass.id && ref.allowSelfReference === true;
            }
            // Regular reference check
            return ref.target === targetMetaClass.id;
          });
          
          if (validReferences.length > 0) {
            // Check if we need to show dialog or can create edge directly
            if (validReferences.length === 1) {
              // Only one reference, create it directly
              const reference = validReferences[0];
              
              // Create edge with bend points if it's a self-reference
              if (targetElement.id === edgeStartElement.id) {
                // For self-references, we'll add default bend points to make it visually clear
                const bendPoints = getSelfReferencePath(edgeStartElement);
                
                modelService.setModelElementReference(
                  diagram.modelId,
                  edgeStartElement.id,
                  reference.name,
                  targetElement.id,
                  bendPoints,
                  {}
                );
              } else {
                modelService.setModelElementReference(
                  diagram.modelId,
                  edgeStartElement.id,
                  reference.name,
                  targetElement.id
                );
              }
              saveChanges();
            } else {
              // Multiple references, show dialog
              setAvailableReferences(validReferences);
              setPendingEdgeData({sourceId: edgeStartElement.id, targetId: targetElement.id});
              setShowReferenceDialog(true);
            }
            
            // Model reference changes are persisted through the model service.
          }
        }
      } else if (e.target === e.currentTarget) {
        // Case 2: Clicked on empty space - add a bend point
        if (!tempEdgePoints) {
          setTempEdgePoints([]);
        }
        
        // Add new point to temporary points
        const newPoints = [...(tempEdgePoints || []), { x, y }];
        setTempEdgePoints(newPoints);
        
        // Keep drawing the edge
        return; // Don't reset drawing state yet
      }
      
      // Reset edge drawing state
      setIsDrawingEdge(false);
      setEdgeStartElement(null);
      setTempEdgePoints(null);
    } else {
      // If we clicked on the stage (not an element), deselect
      if (e.target === e.currentTarget) {
        setSelectedElement(null);
      }
    }
  };

  const handleCreateEdge = (sourceId: string, targetId: string, referenceTypeId: string) => {
    if (!metamodel) return;

    if (activeTool && activeToolType === 'create-edge') {
      const result = diagramToolExecutionService.executeCreateEdgeTool(
        diagramId,
        activeTool,
        sourceId,
        targetId
      );
      setToolFeedback({ severity: result.ok ? 'success' : 'error', message: result.message });
      setActiveTool(null);
      setReconnectEdge(null);
      if (result.ok) saveChanges();
      return;
    }
    
    // Find the reference in the metamodel
    let referenceMetaClass = null;
    let reference = null;
    
    for (const metaClass of metamodel.classes) {
      reference = metaClass.references.find(ref => ref.id === referenceTypeId);
      if (reference) {
        referenceMetaClass = metaClass;
        break;
      }
    }
    
    if (!referenceMetaClass || !reference) {
      console.error('Reference type not found:', referenceTypeId);
      return;
    }
    
    // Determine if this is a self-reference
    const isSelfReference = sourceId === targetId;
    
    // For self-references, we need to add bend points
    let bendPoints = undefined;
    
    if (isSelfReference) {
      // Get source element to calculate bend points
      const sourceElement = diagram?.elements.find(e => e.id === sourceId);
      if (sourceElement) {
        bendPoints = getSelfReferencePath(sourceElement);
      }
    }
    
    const newEdge = diagram && model
      ? modelService.setModelElementReference(
        diagram.modelId,
        sourceId,
        reference.name,
        targetId,
        bendPoints,
        {}
      )
      : false;
    
    if (newEdge) {
      saveChanges();
    }
  };

  const handleElementClick = (element: DiagramElement, e?: any) => {
    if (activeTool && activeToolType === 'delete') {
      if (e) e.cancelBubble = true;
      if (element.type === 'node') {
        const confirmed = window.confirm(
          `Run “${activeTool.name}” and delete this element from the model and every view?`
        );
        if (!confirmed) return;
      }

      const result = diagramToolExecutionService.executeDeleteTool(diagramId, activeTool, element);
      setToolFeedback({ severity: result.ok ? 'success' : 'error', message: result.message });
      setActiveTool(null);
      setReconnectEdge(null);
      if (result.ok) {
        setSelectedElement(null);
        saveChanges();
      }
      return;
    }

    if (activeTool && activeToolType === 'reconnect') {
      if (e) e.cancelBubble = true;
      if (!reconnectEdge) {
        if (element.type !== 'edge') {
          setToolFeedback({ severity: 'info', message: 'Select the edge to reconnect first.' });
          return;
        }
        setReconnectEdge(element);
        setSelectedElement(element);
        setToolFeedback({ severity: 'info', message: 'Now select the new target node.' });
        return;
      }

      if (element.type !== 'node') {
        setToolFeedback({ severity: 'info', message: 'Select a node as the new edge target.' });
        return;
      }

      const result = diagramToolExecutionService.executeReconnectTool(
        diagramId,
        activeTool,
        reconnectEdge,
        element.id
      );
      setToolFeedback({ severity: result.ok ? 'success' : 'error', message: result.message });
      setActiveTool(null);
      setReconnectEdge(null);
      if (result.ok) {
        setSelectedElement(null);
        saveChanges();
      }
      return;
    }

    if (isDrawingEdge) {
      // Prevent event bubbling to stage when drawing edges
      if (e) {
        e.cancelBubble = true;
      }
      
      if (!edgeStartElement) {
        // Start drawing an edge from this element
        setEdgeStartElement(element);
      } else if (element.id !== edgeStartElement.id) {
        if (activeTool && activeToolType === 'create-edge') {
          handleCreateEdge(edgeStartElement.id, element.id, activeTool.referenceId || '');
          setIsDrawingEdge(false);
          setEdgeStartElement(null);
          setTempEdgePoints(null);
          return;
        }

        // We now have source and target
        const sourceElement = edgeStartElement;
        const targetElement = element;
        
        // Find valid references between these elements
        if (metamodel) {
          const sourceMetaClass = metamodel.classes.find(c => c.id === sourceElement.modelElementId);
          const targetMetaClass = metamodel.classes.find(c => c.id === targetElement.modelElementId);
          
          if (sourceMetaClass && targetMetaClass) {
            // Find all valid references from source to target
            const validReferences = sourceMetaClass.references.filter(ref => 
              ref.target === targetMetaClass.id
            );
            
            if (validReferences.length > 0) {
              if (validReferences.length === 1) {
                // Only one option, use it directly
              const referenceToUse = validReferences[0];
              handleCreateEdge(sourceElement.id, targetElement.id, referenceToUse.id);
              } else {
                // Multiple options, show a dialog to select the reference
                setAvailableReferences(validReferences);
                setPendingEdgeData({sourceId: sourceElement.id, targetId: targetElement.id});
                setShowReferenceDialog(true);
              }
            } else {
              console.warn('No valid references found from', sourceMetaClass.name, 'to', targetMetaClass.name);
              // Fallback to using a generic reference type
              handleCreateEdge(sourceElement.id, targetElement.id, 'relationship-source');
            }
          }
        }
        
        // Reset edge drawing state
        setIsDrawingEdge(false);
        setEdgeStartElement(null);
      }
    } else if (enabledTransitionIds.has(getLinkedModelElementId(element))) {
      if (e) e.cancelBubble = true;
      clickThrough.fire(getLinkedModelElementId(element));
    } else {
      // Regular selection
      setSelectedElement(element);
    }
  };

  const handleDragStart = (e: any, element: DiagramElement) => {
    setDraggingElement(element);
  };

  const getContainedPosition = useCallback((element: DiagramElement, x: number, y: number) => {
    if (!diagram || !element.parentId) return { x, y };
    const parent = diagram.elements.find(candidate => (
      candidate.id === element.parentId && candidate.type === 'node'
    ));
    if (!parent) return { x, y };

    const padding = 12;
    const header = 28;
    const width = element.width || 100;
    const height = element.height || 50;
    const parentX = parent.x || 0;
    const parentY = parent.y || 0;
    const minX = parentX + padding;
    const maxX = Math.max(minX, parentX + (parent.width || 120) - width - padding);
    const minY = parentY + header;
    const maxY = Math.max(minY, parentY + (parent.height || 80) - height - padding);
    return {
      x: Math.min(maxX, Math.max(minX, x)),
      y: Math.min(maxY, Math.max(minY, y)),
    };
  }, [diagram]);

  const getContainedDescendants = useCallback((containerId: string): DiagramElement[] => {
    if (!diagram) return [];
    const descendants: DiagramElement[] = [];
    const pending = [containerId];
    const visited = new Set<string>();

    while (pending.length > 0) {
      const parentId = pending.shift()!;
      if (visited.has(parentId)) continue;
      visited.add(parentId);
      diagram.elements
        .filter(candidate => candidate.type === 'node' && candidate.parentId === parentId)
        .forEach(child => {
          descendants.push(child);
          pending.push(child.id);
        });
    }

    return descendants;
  }, [diagram]);

  const handleDragEnd = async (e: any, element: DiagramElement) => {
    if (diagram && element.id) {
      // Get the current position from the dragged shape
      const rawPosition = e.target.position();
      const { x, y } = getContainedPosition(element, rawPosition.x, rawPosition.y);
      const linkedModelElementId = getLinkedModelElementId(element);
      const pinAttachment = getPinBoundaryAttachment(element, x, y);
      
      // Allow elements to be placed anywhere on the canvas without constraints
      // This enables placing elements outside the current viewport
      if (pinAttachment) {
        await diagramService.updateModelElementPresentationInView(
          diagramId,
          linkedModelElementId,
          {
            attachedToElementId: pinAttachment.ownerElementId,
            attachmentSide: pinAttachment.side,
            attachmentOffsetRatio: pinAttachment.attachmentOffsetRatio,
          }
        );
      } else if (element.style?.linkedModelElementId) {
        await diagramService.updateModelElementPresentationInView(
          diagramId,
          element.style.linkedModelElementId,
          { position2D: { x, y } }
        );
      } else {
        diagramService.updateElement(diagramId, element.id, {
          x: x,
          y: y
        });
      }

      if (element.containerMappingId) {
        const deltaX = x - (element.x || 0);
        const deltaY = y - (element.y || 0);
        if (deltaX !== 0 || deltaY !== 0) {
          await Promise.all(getContainedDescendants(element.id).map(descendant => (
            diagramService.updateModelElementPresentationInView(
              diagramId,
              getLinkedModelElementId(descendant),
              {
                position2D: {
                  x: (descendant.x || 0) + deltaX,
                  y: (descendant.y || 0) + deltaY,
                },
              }
            )
          )));
        }
      }
      
      saveChanges();
    }
    
    setDraggingElement(null);
  };

  const handlePaletteItemDragStart = (item: DiagramPaletteDragItem) => {
    setIsDraggingPaletteItem(true);
    setDraggingPaletteItem(item);
  };

  const handlePaletteItemDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault(); // Prevent default to ensure drop is handled

    // Log to help with debugging
    console.log('Palette item dropped', {
      isDraggingPaletteItem,
      draggingPaletteItem: draggingPaletteItem?.kind,
      diagramId,
      clientX: e.clientX,
      clientY: e.clientY
    });

    if (isDraggingPaletteItem && draggingPaletteItem && stageRef.current && diagram) {
      try {
        // Get stage coordinates
        const stageRect = stageRef.current.container().getBoundingClientRect();
        console.log('Stage rect:', stageRect);
        
        // Calculate position relative to the stage
        let x = Math.max(0, (e.clientX - stageRect.left - stagePosition.x) / scale);
        let y = Math.max(0, (e.clientY - stageRect.top - stagePosition.y) / scale);
        
        // Allow elements to be placed anywhere on the canvas
        // Remove boundary constraints to enable placing elements outside viewport
        
        console.log('Calculated position for new element:', { x, y });

        let newElement: DiagramElement | null = null;
        if (draggingPaletteItem.kind === 'existing-model-element') {
          const modelElement = draggingPaletteItem.modelElement;
          newElement = diagramService.addElement(
            diagramId,
            modelElement.id,
            'node',
            x,
            y,
            modelElement.presentation?.size2D?.width || 120,
            modelElement.presentation?.size2D?.height || 80,
            undefined,
            undefined,
            modelElement.style || {}
          );
        } else {
          const exemplar = model?.elements.find(element => element.modelElementId === draggingPaletteItem.metaClass.id);
          const previewElement: ModelElement = {
            id: 'preview',
            modelElementId: draggingPaletteItem.metaClass.id,
            style: {},
            presentation: exemplar?.presentation,
            references: {},
          };
          const resolved2D = concreteSyntaxResolver.resolve2D(previewElement, metamodel);
          const size2D = exemplar?.presentation?.size2D || resolved2D.defaultSize || { width: 120, height: 80 };
          const presentation = {
            ...(exemplar?.presentation?.appearance ? { appearance: exemplar.presentation.appearance } : {}),
            position2D: { x, y },
            size2D,
          };
          const placed = isPlaced(placementLookup(metamodel || undefined)(draggingPaletteItem.metaClass.id));
          const placement = placed ? {
            ...(exemplar?.placement?.size && { size: exemplar.placement.size }),
            ...(typeof exemplar?.placement?.rotationZ === 'number' && { rotationZ: exemplar.placement.rotationZ }),
            ...(isFloorPlan(activeRepresentationDescription) && {
              position: floorPlanPosition({ x, y, width: size2D.width, height: size2D.height }),
            }),
          } : undefined;
          if (draggingPaletteItem.tool) {
            const result = await diagramToolExecutionService.executeCreateNodeTool(
              diagramId,
              draggingPaletteItem.tool,
              presentation,
              placement
            );
            setToolFeedback({ severity: result.ok ? 'success' : 'error', message: result.message });
            newElement = result.value || null;
          } else {
            newElement = await diagramService.createModelElementInView(
              diagramId,
              draggingPaletteItem.metaClass.id,
              presentation,
              { name: `${draggingPaletteItem.metaClass.name} 1` },
              placement
            );
          }
        }
        
        console.log('New element created:', newElement);
        
        if (newElement) {
          // Force immediate update of the diagram state
          const updatedDiagram = diagramService.getDiagramById(diagramId);
          if (updatedDiagram) {
            console.log('Updated diagram elements:', updatedDiagram.elements);
            setDiagram(updatedDiagram);
            setSelectedElement(updatedDiagram.elements.find(element => element.id === newElement?.id) || newElement);
          }
        } else {
          console.error('Failed to create new element');
        }
      } catch (error) {
        console.error('Error creating element:', error);
      }
    } else {
      console.warn('Drop failed - missing required data', { 
        isDraggingPaletteItem, 
        hasDraggingPaletteItem: !!draggingPaletteItem,
        hasStageRef: !!stageRef.current,
        hasDiagram: !!diagram
      });
    }
    
    setIsDraggingPaletteItem(false);
    setDraggingPaletteItem(null);
  };

  const handleMouseMove = (e: any) => {
    const stage = e.target.getStage();
    const point = stage.getPointerPosition();
    setMousePos(point);
    
    // Handle stage dragging
    if (isDraggingStage) {
      handleStageDragMove(e);
    }
  };

  const handlePropertyChange = async (propertyName: string, value: any) => {
    if (selectedElement && diagram) {
      const linkedModelElementId = selectedElement.style?.linkedModelElementId;
      const isProjectionNode = selectedElement.type === 'node' && !!linkedModelElementId;

      if (isProjectionNode && ['x', 'y'].includes(propertyName)) {
        const nextX = propertyName === 'x' ? Number(value) : selectedElement.x || 0;
        const nextY = propertyName === 'y' ? Number(value) : selectedElement.y || 0;
        const pinAttachment = getPinBoundaryAttachment(selectedElement, nextX, nextY);

        if (pinAttachment) {
          await diagramService.updateModelElementPresentationInView(
            diagramId,
            linkedModelElementId,
            {
              attachedToElementId: pinAttachment.ownerElementId,
              attachmentSide: pinAttachment.side,
              attachmentOffsetRatio: pinAttachment.attachmentOffsetRatio,
            }
          );
          saveChanges();
          return;
        }
      }

      if (isProjectionNode && ['x', 'y', 'width', 'height'].includes(propertyName)) {
        const nextX = propertyName === 'x' ? Number(value) : selectedElement.x || 0;
        const nextY = propertyName === 'y' ? Number(value) : selectedElement.y || 0;
        const nextWidth = propertyName === 'width' ? Number(value) : selectedElement.width || 120;
        const nextHeight = propertyName === 'height' ? Number(value) : selectedElement.height || 80;

        await diagramService.updateModelElementPresentationInView(
          diagramId,
          linkedModelElementId,
          {
            position2D: { x: nextX, y: nextY },
            size2D: { width: nextWidth, height: nextHeight },
          }
        );
        saveChanges();
        return;
      }

      if (isProjectionNode && propertyName === 'appearance') {
        let appearance = value;
        if (typeof value === 'string') {
          try {
            appearance = JSON.parse(value);
          } catch {
            appearance = { value };
          }
        }

        await diagramService.updateModelElementPresentationInView(
          diagramId,
          linkedModelElementId,
          { appearance }
        );
        saveChanges();
        return;
      }

      // Special case for modelElementId - needs to update the element directly
      if (propertyName === '_modelElementId') {
        diagramService.updateElement(diagramId, selectedElement.id, {
          modelElementId: value
        });
        saveChanges();
        return;
      }
      
      // Special case for linkedModelElementId - update reference to a model element and force refresh
      if (propertyName === 'linkedModelElementId') {
        diagramService.updateElement(diagramId, selectedElement.id, {
          style: {
            ...selectedElement.style,
            linkedModelElementId: value
          }
        });
        
        // Force refresh the stage to update the element's display name
        const updatedDiagram = diagramService.getDiagramById(diagramId);
        if (updatedDiagram) {
          setDiagram(updatedDiagram);
          setSelectedElement(updatedDiagram.elements.find(e => e.id === selectedElement.id) || null);
        }
        saveChanges();
        return;
      }
      
      // Special case for referenceType - update the element's modelElementId
      if (propertyName === 'referenceType' && value) {
        diagramService.updateElement(diagramId, selectedElement.id, {
          modelElementId: value
        });
        
        // Force refresh to update the visuals
        const updatedDiagram = diagramService.getDiagramById(diagramId);
        if (updatedDiagram) {
          setDiagram(updatedDiagram);
          setSelectedElement(updatedDiagram.elements.find(e => e.id === selectedElement.id) || null);
          }
        saveChanges();
        return;
      }
      
      // Special case for referenceAttributes
      if (propertyName === 'referenceAttributes') {
        diagramService.updateElement(diagramId, selectedElement.id, {
          referenceAttributes: value
        });
        saveChanges();
        return;
      }

      if (isProjectionNode && model) {
        modelService.updateModelElementProperties(model.id, linkedModelElementId, {
          [propertyName]: value
        });
        saveChanges();
        return;
      }
      
      // Regular style property update
      diagramService.updateElement(diagramId, selectedElement.id, {
        style: {
        ...selectedElement.style,
        [propertyName]: value
        }
      });
      
      saveChanges();
    }
  };

  const handleDeleteElement = () => {
    if (selectedElement && diagram) {
      diagramService.deleteElement(diagramId, selectedElement.id);
      setSelectedElement(null);
      saveChanges();
    }
  };

  const handleDeleteFromModel = () => {
    if (!selectedElement || !diagram) return;

    const confirmed = window.confirm(
      'Delete this element from the model? It will disappear from every view and references to it may be removed.'
    );
    if (!confirmed) return;

    modelService.deleteModelElement(diagram.modelId, selectedElement.id);
    diagramService.removeElementsForModelElement(diagram.modelId, selectedElement.id);
    setSelectedElement(null);
    saveChanges();
  };

  const handleCreatePin = useCallback(async (option: PinCreationOption) => {
    if (!selectedElement) return;

    const createdPin = await diagramService.createPinForOwnerInView(
      diagramId,
      getLinkedModelElementId(selectedElement),
      option.pinMetaClassId,
      option.mappingId
    );

    const updatedDiagram = diagramService.getDiagramById(diagramId);
    if (updatedDiagram) {
      setDiagram(updatedDiagram);
      setSelectedElement(createdPin
        ? updatedDiagram.elements.find(element => element.id === createdPin.id) || createdPin
        : updatedDiagram.elements.find(element => element.id === selectedElement.id) || selectedElement
      );
      if (stageRef.current) {
        stageRef.current.batchDraw();
      }
    }
  }, [diagramId, getLinkedModelElementId, selectedElement, setDiagram, setSelectedElement]);

  // Helper function to find an element at a specific position
  const findElementAtPosition = (x: number, y: number): DiagramElement | null => {
    if (!diagram) return null;
    
    // Check if point is inside any node
    return [...diagram.elements].reverse().find(element => {
      if (element.type === 'node' && element.x !== undefined && element.y !== undefined && 
          element.width !== undefined && element.height !== undefined) {
        return x >= element.x && 
               x <= element.x + element.width && 
               y >= element.y && 
               y <= element.y + element.height;
      }
      return false;
    }) || null;
  };

  // Handle stage wheel for zooming (disabled, only use zoom buttons)
  const handleWheel = (e: any) => {
    // Prevent default to disable zooming on wheel
    e.evt.preventDefault();
  };
  
  // Handle zoom controls
  const handleZoomIn = () => {
    const newScale = Math.min(scale * 1.2, 3);
    setScale(newScale);
  };
  
  const handleZoomOut = () => {
    const newScale = Math.max(scale / 1.2, 0.1);
    setScale(newScale);
  };
  
  const handleResetZoom = () => {
    setScale(1);
    setStagePosition({ x: 0, y: 0 });
  };
  
  // Handle stage drag for panning when not dragging elements
  const handleStageDragStart = (e: any) => {
    // Only enable panning if not clicking on a element or drawing an edge
    const clickedOnEmpty = e.target === e.target.getStage();
    if (clickedOnEmpty && !isDrawingEdge) {
      setIsDraggingStage(true);
      setLastPointerPosition(e.target.getStage().getPointerPosition());
    }
  };
  
  const handleStageDragMove = (e: any) => {
    if (!isDraggingStage) return;
    
    const stage = e.target.getStage();
    const pointerPosition = stage.getPointerPosition();
    
    const dx = pointerPosition.x - lastPointerPosition.x;
    const dy = pointerPosition.y - lastPointerPosition.y;
    
    setStagePosition({
      x: stagePosition.x + dx,
      y: stagePosition.y + dy
    });
    
    setLastPointerPosition(pointerPosition);
  };
  
  const handleStageDragEnd = () => {
    setIsDraggingStage(false);
  };

  // Center view on elements
  const centerViewOnElements = () => {
    if (!diagram || !containerRef.current) return;
    
    if (diagram.elements.length === 0) {
      // If no elements, just reset to center
      setScale(1);
      setStagePosition({ x: 0, y: 0 });
      return;
    }
    
    // Calculate the bounding box of all elements
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    
    diagram.elements.forEach(element => {
      if (element.type === 'node' && element.x !== undefined && element.y !== undefined && 
          element.width !== undefined && element.height !== undefined) {
        minX = Math.min(minX, element.x);
        minY = Math.min(minY, element.y);
        maxX = Math.max(maxX, element.x + element.width);
        maxY = Math.max(maxY, element.y + element.height);
      }
    });
    
    // If no valid elements found, return
    if (minX === Infinity) {
      setScale(1);
      setStagePosition({ x: 0, y: 0 });
      return;
    }
    
    // Add some padding
    const padding = 100;
    minX -= padding;
    minY -= padding;
    maxX += padding;
    maxY += padding;
    
    // Calculate center of elements
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    
    // Calculate required scale to fit all elements
    const containerWidth = containerRef.current.offsetWidth;
    const containerHeight = containerRef.current.offsetHeight;
    
    const elementWidth = maxX - minX;
    const elementHeight = maxY - minY;
    
    let newScale = 1;
    if (elementWidth > 0 && elementHeight > 0) {
      const scaleX = containerWidth / elementWidth;
      const scaleY = containerHeight / elementHeight;
      newScale = Math.min(scaleX, scaleY, 1); // Don't zoom in beyond 100%
      
      // Ensure scale is reasonable
      newScale = Math.max(0.2, Math.min(newScale, 1));
    }
    
    // Calculate position to center the view
    const newPos = {
      x: (containerWidth / 2) - (centerX * newScale),
      y: (containerHeight / 2) - (centerY * newScale)
    };
    
    // Apply the changes
    setScale(newScale);
    setStagePosition(newPos);
    
    // Force a redraw of the stage
    if (stageRef.current) {
      stageRef.current.batchDraw();
    }
  };

  // Force diagram refresh when elements are added or changed
  useEffect(() => {
    if (diagram && stageRef.current) {
      console.log('Diagram updated, rendering elements:', diagram.elements);
      // Force Konva stage to redraw
      stageRef.current.batchDraw();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagram?.elements.length]);

  // Allow free movement during drag operation without boundary constraints
  const handleDragMove = (e: any, element: DiagramElement) => {
    const { x, y } = e.target.position();
    const pinAttachment = getPinBoundaryAttachment(element, x, y);
    if (pinAttachment) {
      e.target.position(pinAttachment.position);
      return;
    }
    e.target.position(getContainedPosition(element, x, y));
  };

  // Render custom shapes based on appearance type
  const renderCustomShape = (
    element: DiagramElement, 
    width: number, 
    height: number, 
    isSelected: boolean,
    isHighlighted: boolean = false
  ) => {
    const appearance = getAppearanceSettings(element, model);
    
    // Get colors and stroke width using utility functions
    const fillColor = getFillColor(appearance, isHighlighted);
    const strokeColor = getStrokeColor(appearance, isSelected, isHighlighted);
    const strokeWidth = getStrokeWidth(appearance, isSelected, isHighlighted);
    
    // Get the shape type - always use the shape property if available
    const shapeType = appearance.shape || 'rectangle';
    
    switch (shapeType) {
      case 'square':
        return (
          <Rect
            width={width}
            height={width} // Make it square by using width for both dimensions
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            cornerRadius={0}
          />
        );
        
      case 'rectangle':
        return (
          <Rect
            width={width}
            height={height}
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            cornerRadius={0}
          />
        );
        
      case 'rounded-rectangle':
        return (
          <Rect
            width={width}
            height={height}
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            cornerRadius={Math.min(12, width / 2, height / 2)}
          />
        );

      case 'circle':
        const radius = Math.min(width, height) / 2;
        return (
          <Circle
            radius={radius}
            x={width / 2}
            y={height / 2}
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth={strokeWidth}
          />
        );
      
      case 'ellipse':
        return (
          <Ellipse
            x={width / 2}
            y={height / 2}
            radiusX={width / 2}
            radiusY={height / 2}
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth={strokeWidth}
          />
        );

      case 'diamond':
        return (
          <Line
            points={[width / 2, 0, width, height / 2, width / 2, height, 0, height / 2]}
            closed
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth={strokeWidth}
          />
        );

      case 'triangle':
        return (
          <Line
            points={[width / 2, 0, width, height, 0, height]}
            closed
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth={strokeWidth}
          />
        );
        
      case 'star':
        // Create a 5-point star
        const centerX = width / 2;
        const centerY = height / 2;
        const outerRadius = Math.min(width, height) / 2;
        const innerRadius = outerRadius * 0.4;
        const points = [];
        
        for (let i = 0; i < 10; i++) {
          const radius = i % 2 === 0 ? outerRadius : innerRadius;
          const angle = Math.PI * 2 * i / 10 - Math.PI / 2;
          points.push(centerX + radius * Math.cos(angle));
          points.push(centerY + radius * Math.sin(angle));
        }
        
        return (
          <Line
            points={points}
            closed
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth={strokeWidth}
          />
        );
        
      case 'custom-image':
        // Use an image object instead of a rectangle
        return (
          <React.Fragment>
            {/* Add a background rectangle for selection visibility */}
            <Rect
              width={width}
              height={height}
              fill={fillColor} // Changed from transparent to fillColor
              stroke={strokeColor}
              strokeWidth={strokeWidth}
            />
            
            {/* Render the image */}
            {appearance.imageSrc && (
              <KonvaImage
                width={width}
                height={height}
                imageSrc={appearance.imageSrc}
                imageUrl={undefined}
              />
            )}
            
            {appearance.imageUrl && !appearance.imageSrc && (
              <KonvaImage
                width={width}
                height={height}
                imageSrc={undefined}
                imageUrl={appearance.imageUrl}
              />
            )}
          </React.Fragment>
        );
        
      case 'default':
      default:
        return (
          <React.Fragment>
            <Rect
              width={width}
              height={height}
              fill={fillColor}
              stroke={strokeColor}
              strokeWidth={strokeWidth}
              cornerRadius={4}
            />
            
            {/* Title bar */}
            <Rect
              width={width}
              height={24}
              fill={isSelected ? '#d4e6f7' : '#e5e5e5'}
              stroke={strokeColor}
              strokeWidth={1}
              cornerRadius={[4, 4, 0, 0]}
            />
          </React.Fragment>
        );
    }
  };

  // Component to render an image using Konva
  const KonvaImage = ({ width, height, imageSrc, imageUrl }: { 
    width: number, 
    height: number, 
    imageSrc?: string, 
    imageUrl?: string 
  }) => {
    const [image, setImage] = useState<HTMLImageElement | null>(null);
    const imageKey = imageSrc || imageUrl || '';
    
    useEffect(() => {
      if (!imageKey) return;
      
      // Check if image is already in cache
      if (imageCache.has(imageKey)) {
        setImage(imageCache.get(imageKey) || null);
        return;
      }
      
      const img = new window.Image();
      img.crossOrigin = 'Anonymous';
      
      img.onload = () => {
        // Store in cache
        imageCache.set(imageKey, img);
        setImage(img);
      };
      
      img.onerror = () => {
        console.error('Error loading image');
        setImage(null);
      };
      
      if (imageSrc) {
        img.src = imageSrc;
      } else if (imageUrl) {
        img.src = imageUrl;
      }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [imageKey]);
    
    if (!image) return null;
    
    return (
      <React.Fragment>
        <Rect
          width={width}
          height={height}
          fill="white"
          cornerRadius={4}
          perfectDrawEnabled={false}
          listening={false}
        />
        <Image
          image={image}
          width={width}
          height={height}
          cornerRadius={4}
          perfectDrawEnabled={false}
          listening={true}
          imageSmoothingEnabled={true}
        />
      </React.Fragment>
    );
  };

  // Render a node element
  const renderNode = (element: DiagramElement) => {
    const isSelected = selectedElement?.id === element.id;
    const linkedModelElementId = getLinkedModelElementId(element);
    const isHighlighted = highlightedElements.includes(element.id) || enabledTransitionIds.has(linkedModelElementId);
    const tokens = runActive ? clickThrough.tokensByPlace[linkedModelElementId] : undefined;
    const isContainer = Boolean(element.containerMappingId);
    const validationSeverity = diagram
      ? viewValidationService.getElementSeverity(diagram, element, validationIssues)
      : undefined;
    const validationColor = validationSeverity === 'error'
      ? '#d32f2f'
      : validationSeverity === 'warning'
        ? '#ed6c02'
        : '#0288d1';
    
    // Get position and size
    const x = element.x || 0;
    const y = element.y || 0;
    const width = element.width || 100;
    const height = element.height || 50;
    
    // Get appearance settings
    const appearance = getAppearanceSettings(element, model);
    const labelPosition = appearance.labelPosition || 'below';
    
    // Create highlight effect styles
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const highlightStyles = isHighlighted ? {
      shadowColor: '#FFA500',
      shadowBlur: 10,
      shadowOffset: { x: 0, y: 0 },
      shadowOpacity: 0.8,
      stroke: '#FFA500',
      strokeWidth: 2,
    } : {};
    
    return (
      <Group 
        key={element.id}
        name={isContainer ? `container-${element.id}` : element.parentId ? `contained-${element.id}` : undefined}
        x={x}
        y={y}
        width={width}
        height={height}
        draggable={!isDrawingEdge}
        onDragStart={(e) => handleDragStart(e, element)}
        onDragEnd={(e) => handleDragEnd(e, element)}
        onDragMove={(e) => handleDragMove(e, element)}
        onClick={(e) => handleElementClick(element, e)}
        onTap={(e) => handleElementClick(element, e)}
      >
        {renderCustomShape(element, width, height, isSelected, isHighlighted)}

        {isContainer && (
          <Rect
            x={6}
            y={26}
            width={Math.max(0, width - 12)}
            height={Math.max(0, height - 32)}
            stroke={appearance.strokeColor || '#64748b'}
            strokeWidth={1}
            dash={[4, 4]}
            opacity={0.55}
            listening={false}
          />
        )}
        
        {/* Add selection indicator */}
        {isSelected && (
          <Rect
            width={width}
            height={height}
            stroke="#3f51b5"
            strokeWidth={2}
            dash={[5, 5]}
            fill="transparent"
          />
        )}
        
        {/* Node name: containers on their title bar, other nodes below (default), inside, or hidden */}
        {(isContainer || labelPosition !== 'hidden') && (
          <Text
            x={isContainer || labelPosition === 'inside' ? 0 : (width - Math.max(width, NODE_LABEL_MIN_WIDTH)) / 2}
            width={isContainer || labelPosition === 'inside' ? width : Math.max(width, NODE_LABEL_MIN_WIDTH)}
            align="center"
            text={getElementLabel(element, model, appearance.labelFormat)}
            fontSize={appearance.fontSize || 12}
            fontFamily={appearance.fontFamily || 'Arial'}
            fill={appearance.fontColor || 'black'}
            y={isContainer ? 3 : labelPosition === 'inside' ? 0 : height + 5}
            {...(!isContainer && labelPosition === 'inside' ? { height, verticalAlign: 'middle' } : {})}
            padding={2}
          />
        )}

        {validationSeverity && (
          <Group name={`validation-marker-${element.id}`} listening={false}>
            <Circle
              x={Math.max(10, width - 9)}
              y={9}
              radius={9}
              fill={validationColor}
              stroke="white"
              strokeWidth={1.5}
            />
            <Text
              x={Math.max(5, width - 14)}
              y={2}
              width={10}
              align="center"
              text="!"
              fontSize={13}
              fontStyle="bold"
              fill="white"
            />
          </Group>
        )}

        {tokens !== undefined && (
          <Group name={`behaviour-tokens-${element.id}`} listening={false}>
            <Circle
              x={11}
              y={11}
              radius={11}
              fill={tokens > 0 ? '#2e7d32' : '#9e9e9e'}
              stroke="white"
              strokeWidth={1.5}
            />
            <Text
              x={0}
              y={5}
              width={22}
              align="center"
              text={String(tokens)}
              fontSize={12}
              fontStyle="bold"
              fill="white"
            />
          </Group>
        )}
      </Group>
    );
  };

  // Render an edge element
  const renderEdge = (element: DiagramElement) => {
    // Check if this edge has required data
    if (!element.sourceId || !element.targetId) {
      return null;
    }
    
    const isSelected = selectedElement?.id === element.id;
    const isHighlighted = highlightedElements.includes(element.id);
    
    // Get source and target elements
    const sourceElement = diagram?.elements.find(e => e.id === element.sourceId);
    const targetElement = diagram?.elements.find(e => e.id === element.targetId);
    
    if (!sourceElement || !targetElement) {
      return null;
    }
    
    // Stored edge paths keep placeholder ends (see DiagramElement.points); only the
    // inner points are bends.
    const bendPoints = Array.isArray(element.points) && element.points.length > 2
      ? element.points.slice(1, -1)
      : [];
    // Clip both ends (pins included) to the drawn node outline, heading
    // towards the adjacent bend point or the other node.
    const endpoints = getEdgeEndpointPair(sourceElement, targetElement, false, false, {
      sourceShape: getAppearanceSettings(sourceElement, model).shape,
      targetShape: getAppearanceSettings(targetElement, model).shape,
      sourceToward: bendPoints[0],
      targetToward: bendPoints[bendPoints.length - 1],
    });
    const points = [endpoints.source, ...bendPoints, endpoints.target];
    
    // Flatten points for Konva Line
    const flattenedPoints = points.flatMap(point => [point.x, point.y]);
    
    // Get appearance settings
    const appearance = concreteSyntaxResolver.resolveEdge(element, metamodel, activeRepresentationDescription);
    const lineWidth = isSelected ? 3 : (appearance.lineWidth || 2);
    const lineColor = isHighlighted ? '#FFA500' : (appearance.lineColor || 'black');
    const validationSeverity = diagram
      ? viewValidationService.getElementSeverity(diagram, element, validationIssues)
      : undefined;
    const validationColor = validationSeverity === 'error'
      ? '#d32f2f'
      : validationSeverity === 'warning'
        ? '#ed6c02'
        : '#0288d1';
    const validationMarker = {
      x: (points[0].x + points[points.length - 1].x) / 2,
      y: (points[0].y + points[points.length - 1].y) / 2,
    };
    const labelText = formatLabel(appearance.labelFormat, element.style?.name, element.referenceAttributes);
    const labelPoint = getPolylineMidpoint(points);
    const arrowhead = getArrowhead(points[points.length - 2], points[points.length - 1], appearance.arrowHead);
    
    return (
      <Group
        key={element.id}
        onClick={(e) => handleElementClick(element, e)}
        onTap={(e) => handleElementClick(element, e)}
      >
        <Line
          points={flattenedPoints}
          stroke={lineColor}
          strokeWidth={lineWidth}
          dash={appearance.lineDash}
        />
        
        {arrowhead && (
          <Line
            points={arrowhead.points.flatMap(point => [point.x, point.y])}
            closed={arrowhead.closed}
            fill={arrowhead.closed ? lineColor : undefined}
            stroke={lineColor}
            strokeWidth={lineWidth}
          />
        )}

        {validationSeverity && (
          <Group name={`validation-marker-${element.id}`} listening={false}>
            <Circle
              x={validationMarker.x}
              y={validationMarker.y}
              radius={9}
              fill={validationColor}
              stroke="white"
              strokeWidth={1.5}
            />
            <Text
              x={validationMarker.x - 5}
              y={validationMarker.y - 7}
              width={10}
              align="center"
              text="!"
              fontSize={13}
              fontStyle="bold"
              fill="white"
            />
          </Group>
        )}
        
        {/* Edge label from the notation's labelFormat, or the edge name */}
        {labelText && (
          <Label
            x={labelPoint.x - (labelText.length * 6 + 4) / 2}
            y={labelPoint.y - 9}
          >
            <Tag
              fill="white"
              opacity={0.8}
              cornerRadius={3}
              shadowColor="black"
              shadowBlur={2}
              shadowOpacity={0.3}
            />
            <Text
              text={labelText}
              padding={2}
              fontSize={11}
              fontFamily="Arial"
            />
          </Label>
        )}
      </Group>
    );
  };

  // Render the temporary line when drawing an edge
  const renderTempEdge = () => {
    if (!isDrawingEdge || !edgeStartElement) return null;
    
    // Start on the source outline, heading to the first bend or the cursor.
    const nextPoint = tempEdgePoints && tempEdgePoints.length > 0 ? tempEdgePoints[0] : mousePos;
    const edgeStart = getShapeBoundaryPoint(
      getShapeGeometry(edgeStartElement, getAppearanceSettings(edgeStartElement, model).shape),
      nextPoint
    );
    
    // Create points array starting with the source element
    const points = [edgeStart.x, edgeStart.y];
    
    // Add any temporary bend points
    if (tempEdgePoints && tempEdgePoints.length > 0) {
      tempEdgePoints.forEach(point => {
        points.push(point.x, point.y);
      });
    }
    
    // Add the current mouse position
    points.push(mousePos.x, mousePos.y);
    
    return (
      <Line
        points={points}
        stroke="#666"
        strokeWidth={2}
        dash={[5, 5]}
      />
    );
  };

  // Function to highlight elements (used by RuleVisualizationPanel)
  const handleHighlightElements = useCallback((elementIds: string[]) => {
    setHighlightedElements(elementIds);
  }, []);
  
  // Function to reset highlight
  const handleResetHighlight = useCallback(() => {
    setHighlightedElements([]);
  }, []);

  if (!diagram || !metamodel) {
    return <Typography>Loading view...</Typography>;
  }

  return (
    <Box sx={{ display: 'flex', height: '100%' }}>
      {/* Palette */}
      {model && (
        <DiagramPalette
          metamodel={metamodel}
          model={model}
          diagram={diagram}
          onDragStart={handlePaletteItemDragStart}
          onAddAll={() => {
            diagramService.addAllModelElementsToView(diagramId);
            saveChanges();
          }}
          onToolActivate={handleToolActivate}
          activeToolId={activeTool?.id}
        />
      )}
      
      {/* Drawing Area */}
      <Box 
        ref={containerRef}
        data-testid="diagram-canvas-drop-zone"
        sx={{ 
          flexGrow: 1, 
          position: 'relative',
          overflow: 'hidden',
          backgroundColor: '#f5f5f5',
          minHeight: '100%',
          display: 'flex',
          flexDirection: 'column'
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={handlePaletteItemDrop}
      >
        {/* Toolbar with edge creation and zoom controls */}
        <ToolBar2D
          isDrawingEdge={isDrawingEdge}
          edgeStartElement={edgeStartElement}
          onToggleDrawingEdge={() => {
            setActiveTool(null);
            setReconnectEdge(null);
            setToolFeedback(null);
            setIsDrawingEdge(!isDrawingEdge);
            if (!isDrawingEdge) {
              setEdgeStartElement(null);
            }
          }}
          onRefresh={() => {
            const updatedDiagram = diagramService.getDiagramById(diagramId);
            if (updatedDiagram) {
              setDiagram(updatedDiagram);
              if (stageRef.current) {
                stageRef.current.batchDraw();
              }
            }
          }}
          scale={scale}
          onZoomIn={handleZoomIn}
          onZoomOut={handleZoomOut}
          onResetZoom={handleResetZoom}
          onCenterView={centerViewOnElements}
          behaviourRun={showsBehaviour
            ? { open: behaviourRunOpen, onToggle: () => setBehaviourRunOpen(open => !open) }
            : undefined}
        />

        {toolFeedback && (
          <Alert
            severity={toolFeedback.severity}
            action={activeTool ? (
              <Button color="inherit" size="small" onClick={cancelActiveTool}>Cancel</Button>
            ) : undefined}
            sx={{ mx: 1, mt: 1, zIndex: 5 }}
          >
            {toolFeedback.message}
          </Alert>
        )}

        <Box sx={{ position: 'absolute', top: 60, left: 12, zIndex: 10 }}>
          <ViewValidationPanel
            issues={validationIssues}
            onRefresh={validateView}
            onSelectIssue={handleValidationIssueSelect}
            quickFix={canApplyQuickFix && diagram ? { diagram, onApplied: () => { saveChanges(); validateView(); } } : undefined}
          />
        </Box>

        {/* Add Rule Visualization Panel - moved to bottom right */}
        {diagram && (
          <Box sx={{ position: 'absolute', bottom: 16, right: 16, zIndex: 10 }}>
            <RuleVisualizationPanel
              diagram={diagram}
              onHighlightElements={handleHighlightElements}
              onResetHighlight={handleResetHighlight}
            />
          </Box>
        )}

        <Stage
          ref={stageRef}
          width={stageSize.width || 100}
          height={stageSize.height || 100}
          onClick={handleStageClick}
          onMouseMove={handleMouseMove}
          onMouseDown={handleStageDragStart}
          onMouseUp={handleStageDragEnd}
          onWheel={handleWheel}
          scaleX={scale}
          scaleY={scale}
          x={stagePosition.x}
          y={stagePosition.y}
        >
          <Layer>
            {/* Containers first so their fill does not hide the edges between their children */}
            {diagram.elements.filter(element => element.type === 'node' && element.containerMappingId).map(renderNode)}
            {diagram.elements.filter(element => element.type === 'edge').map(renderEdge)}
            {diagram.elements.filter(element => element.type === 'node' && !element.containerMappingId).map(renderNode)}
            {renderTempEdge()}
          </Layer>
        </Stage>
        
        {/* Reference Selection Dialog */}
        <ReferenceSelectionDialog
          open={showReferenceDialog}
          onClose={() => {
            setShowReferenceDialog(false);
            setPendingEdgeData(null);
          }}
          availableReferences={availableReferences}
          metamodel={metamodel}
          onSelectReference={(referenceId) => {
            if (pendingEdgeData) {
              handleCreateEdge(pendingEdgeData.sourceId, pendingEdgeData.targetId, referenceId);
              setShowReferenceDialog(false);
              setPendingEdgeData(null);
            }
          }}
        />
      </Box>

      {runActive && (
        <BehaviourRunPanel clickThrough={clickThrough} onClose={() => setBehaviourRunOpen(false)} />
      )}
      
      {/* Properties Panel */}
      <Drawer
        variant="permanent"
        anchor="right"
        sx={{
          width: 300,
          flexShrink: 0,
          '& .MuiDrawer-paper': {
            width: 300,
            position: 'relative',
            height: '100%'
          },
        }}
      >
        <Box sx={{ p: 2, borderBottom: '1px solid #eee' }}>
          <Typography variant="h6">Properties</Typography>
          {model && (
            <Typography variant="caption" color="textSecondary">
              Model: {model.name}
            </Typography>
          )}
        </Box>
        
        {selectedElement ? (
          <Box sx={{ p: 2 }}>
            <DiagramElementProperties
              element={selectedElement}
              metamodel={metamodel}
              onChange={handlePropertyChange}
              diagramId={diagramId}
              onCreatePin={handleCreatePin}
              propertySections={activeRepresentationDescription?.propertySections}
              floorPlan={isFloorPlan(activeRepresentationDescription)}
              onReferenceChange={(referenceName, value) => {
                if (!model) return;
                const semanticElementId = getLinkedModelElementId(selectedElement);
                if (modelService.setModelElementReference(model.id, semanticElementId, referenceName, value)) {
                  saveChanges();
                }
              }}
            />
            
            <Button
              variant="outlined"
              color="error"
              onClick={handleDeleteElement}
              sx={{ mt: 2 }}
              startIcon={<DeleteIcon />}
            >
              Remove from view
            </Button>

            <Button
              variant="contained"
              color="error"
              onClick={handleDeleteFromModel}
              sx={{ mt: 1 }}
              startIcon={<DeleteIcon />}
              fullWidth
            >
              Delete from model
            </Button>
          </Box>
        ) : (
          <Box sx={{ p: 2 }}>
            <Typography color="textSecondary">
              Select an element to view and edit its properties
            </Typography>
          </Box>
        )}
      </Drawer>
    </Box>
  );
};

export default DiagramEditor;
