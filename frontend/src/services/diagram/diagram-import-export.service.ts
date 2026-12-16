import { Diagram } from '../../models/types';
import { metamodelService } from '../metamodel';
import { modelService } from '../model';
import { isLegacyView, migrateLegacyViews } from '../spatial';

/**
 * Service for importing and exporting diagrams
 */
export class DiagramImportExportService {
  /**
   * Export a diagram to a JSON file
   */
  exportDiagramToJSON(diagram: Diagram): string | null {
    if (!diagram) return null;
    
    return JSON.stringify(diagram, null, 2);
  }

  /**
   * Import a diagram from a JSON string
   */
  importDiagramFromJSON(
    jsonData: string,
    saveCallback: (diagram: Diagram) => void
  ): { diagram: Diagram | null; diagrams: Diagram[] } {
    const diagrams: Diagram[] = [];
    
    try {
      const parsedData = JSON.parse(jsonData);
      const importedDiagrams = Array.isArray(parsedData) ? parsedData : [parsedData];
      
      for (const importedDiagram of importedDiagrams) {
        // Validate that it's a diagram/view object.
        if (
          !importedDiagram.id ||
          !importedDiagram.name ||
          !importedDiagram.modelId ||
          !Array.isArray(importedDiagram.elements)
        ) {
          console.error('Invalid diagram data format');
          return { diagram: null, diagrams: [] };
        }

        const model = modelService.getModelById(importedDiagram.modelId);
        if (!model) {
          console.error('Referenced model does not exist:', importedDiagram.modelId);
          return { diagram: null, diagrams: [] };
        }

        let view: Diagram = importedDiagram;
        if (isLegacyView(importedDiagram)) {
          const migrated = migrateLegacyViews(model, metamodelService.getMetamodelById(model.conformsTo), [view]);
          modelService.updateModel(model.id, { elements: migrated.model.elements });
          view = migrated.views[0];
        }

        const normalizedDiagram: Diagram = {
          ...view,
          includedElementIds: view.includedElementIds || [],
          schemaVersion: view.schemaVersion || 2,
          migrationWarnings: view.migrationWarnings || []
        };

        diagrams.push(normalizedDiagram);
        saveCallback(normalizedDiagram);
      }
      
      return { diagram: diagrams[0] || null, diagrams };
    } catch (error) {
      console.error('Error importing diagram:', error);
      return { diagram: null, diagrams };
    }
  }
}

export const diagramImportExportService = new DiagramImportExportService();
