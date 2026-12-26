import { v4 as uuidv4 } from 'uuid';
import { Diagram } from '../../models/types';

/**
 * Service for CRUD operations on diagrams
 */
export class DiagramCrudService {
  private diagrams: Diagram[] = [];

  /**
   * Get all diagrams
   */
  getAllDiagrams(): Diagram[] {
    return [...this.diagrams];
  }

  /**
   * Get a diagram by ID
   */
  getDiagramById(id: string): Diagram | undefined {
    return this.diagrams.find(d => d.id === id);
  }

  /**
   * Get diagrams by model ID
   */
  getDiagramsByModelId(modelId: string): Diagram[] {
    return this.diagrams.filter(d => d.modelId === modelId);
  }

  /**
   * Create a new diagram
   */
  createDiagram(
    name: string,
    modelId: string,
    saveCallback: (diagram: Diagram) => void,
    options: { viewpointId?: string; representationDescriptionId?: string; description?: string } = {}
  ): Diagram {
    const newDiagram = this.newDiagram(name, modelId, options);
    this.diagrams.push(newDiagram);
    saveCallback(newDiagram);
    return newDiagram;
  }

  /**
   * A diagram that is not stored yet
   */
  newDiagram(
    name: string,
    modelId: string,
    options: { viewpointId?: string; representationDescriptionId?: string; description?: string; includedElementIds?: string[] } = {}
  ): Diagram {
    return {
      id: uuidv4(),
      name,
      description: options.description,
      modelId,
      viewpointId: options.viewpointId,
      representationDescriptionId: options.representationDescriptionId,
      elements: [],
      includedElementIds: options.includedElementIds || [],
      schemaVersion: 2,
      migrationWarnings: [],
      gridSettings: {
        sizeX: 20000, // Default 20m
        sizeY: 20000  // Default 20m
      }
    };
  }

  /**
   * Update grid settings for a diagram
   */
  updateGridSettings(
    diagram: Diagram,
    gridSettings: { sizeX: number; sizeY: number },
    saveCallback: (diagramId: string) => void
  ): boolean {
    if (!diagram) return false;

    diagram.gridSettings = gridSettings;
    saveCallback(diagram.id);
    return true;
  }

  /**
   * Delete a diagram from local state
   */
  deleteDiagram(id: string): boolean {
    const initialLength = this.diagrams.length;
    this.diagrams = this.diagrams.filter(d => d.id !== id);
    return initialLength !== this.diagrams.length;
  }

  /**
   * Set diagrams (used during initialization)
   */
  setDiagrams(diagrams: Diagram[]): void {
    this.diagrams = diagrams;
  }

  /**
   * Clear all diagrams
   */
  clearDiagrams(): void {
    this.diagrams = [];
  }

  /**
   * Get diagrams reference (internal use)
   */
  getDiagramsRef(): Diagram[] {
    return this.diagrams;
  }
}

export const diagramCrudService = new DiagramCrudService();
