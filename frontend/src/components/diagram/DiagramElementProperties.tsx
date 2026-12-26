import React, { useState, useEffect } from 'react';
import {
  Box,
  Typography,
  TextField,
  Divider,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  SelectChangeEvent,
  Button,
  Checkbox,
  Tooltip,
  ListItemText
} from '@mui/material';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import SettingsBackupRestoreIcon from '@mui/icons-material/SettingsBackupRestore';
import {
  DiagramElement,
  Metamodel,
  MetaClass,
  MetaAttribute,
  MetaReference,
  Model,
  RepresentationPropertySection,
} from '../../models/types';
import { behaviourLanguage, parseActions } from '../../services/behaviour/behaviour-net';
import { modelInheritanceUtilsService, modelService } from '../../services/model';
import { diagramService } from '../../services/diagram';
import type { PinCreationOption } from '../../services/diagram/diagram.service';
import ElementAppearanceSelector from './ElementAppearanceSelector';

interface DiagramElementPropertiesProps {
  element: DiagramElement;
  metamodel: Metamodel;
  onChange: (propertyName: string, value: any) => void;
  diagramId?: string;
  is3D?: boolean;
  onCreatePin?: (option: PinCreationOption) => void | Promise<void>;
  propertySections?: RepresentationPropertySection[];
  onReferenceChange?: (referenceName: string, value: string | string[] | null) => void | Promise<void>;
  /** The view is a floor plan, so a placed element is drawn at its placement. */
  floorPlan?: boolean;
}

const DiagramElementProperties: React.FC<DiagramElementPropertiesProps> = ({
  element,
  metamodel,
  onChange,
  diagramId,
  is3D = false,
  onCreatePin,
  propertySections,
  onReferenceChange,
  floorPlan = false,
}) => {
  const [model, setModel] = useState<Model | null>(null);
  const [modelElements, setModelElements] = useState<any[]>([]);

  const activeModelElement = model?.elements.find(e => e.id === element.id || e.id === element.style.linkedModelElementId);
  const sizeFromPlacement = floorPlan && Boolean(element.placement?.position);
  const pinCreationOptions = diagramId && activeModelElement && element.type === 'node' && onCreatePin
    ? diagramService.getCompatiblePinCreationOptions(diagramId, activeModelElement.id)
    : [];

  // Find the meta class for this element, handling edges specially
  let metaClass = metamodel.classes.find(c => c.id === (activeModelElement?.modelElementId || element.modelElementId));

  // For edges, we need special handling as they use reference IDs as modelElementId
  if (!metaClass && element.type === 'edge') {
    // Look for the reference in all metaclasses
    for (const cls of metamodel.classes) {
      const reference = cls.references.find(ref => ref.id === element.modelElementId);
      if (reference) {
        // Create a virtual metaclass for this reference
        metaClass = {
          id: reference.id,
          name: reference.name,
          eClass: 'metareference',
          abstract: false,
          superTypes: [],
          attributes: reference.attributes || [],
          references: []
        };
        break;
      }
    }
  }

  // Load the model and available model elements when the component mounts
  useEffect(() => {
    // Instead of getting all models that conform to this metamodel,
    // we should get the specific model for this diagram
    if (diagramId) {
      const diagram = diagramService.getDiagramById(diagramId);
      if (diagram) {
        const modelData = modelService.getModelById(diagram.modelId);
        if (modelData) {
          setModel(modelData);
          
          // Get model elements that are instances of the current metaClass
          if (metaClass) {
            const compatibleElements = modelData.elements.filter(e => {
              return e.modelElementId === metaClass?.id;
            });
            setModelElements(compatibleElements);
          }
        }
      }
    } else {
      // Fallback to the old behavior if no diagramId is provided
    const models = modelService.getAllModels().filter(m => m.conformsTo === metamodel.id);
    
    if (models.length > 0) {
      // For simplicity, just use the first model
      const firstModel = models[0];
      setModel(firstModel);
      
      // Get model elements that are instances of the current metaClass
      if (metaClass) {
          const compatibleElements = firstModel.elements.filter(e => e.modelElementId === metaClass?.id);
        setModelElements(compatibleElements);
      }
    }
    }
  }, [diagramId, metamodel.id, metaClass]);
  
  if (!metaClass) {
    return (
      <Typography color="error">
        Error: Could not find metaclass for this element
      </Typography>
    );
  }

  const handleTextFieldChange = (
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    attributeName: string
  ) => {
    onChange(attributeName, event.target.value);
  };

  const handleSelectChange = (
    event: SelectChangeEvent<string | number | boolean>,
    attributeName: string,
    attributeType: string
  ) => {
    let value = event.target.value;
    
    // Convert value based on attribute type
    if (attributeType === 'number') {
      value = Number(value);
    } else if (attributeType === 'boolean') {
      value = value === 'true';
    }
    
    onChange(attributeName, value);
  };

  // Function to handle model element selection
  const handleModelElementChange = (event: SelectChangeEvent<string>) => {
    const linkedModelElementId = event.target.value;
    
    // Store the linked model element ID in the style object
    onChange('linkedModelElementId', linkedModelElementId);
    
    // If we have a diagram ID, directly update the diagram element
    if (diagramId) {
      // Get the linked model element to access its name and appearance
      if (model && linkedModelElementId) {
        const linkedElement = model.elements.find(e => e.id === linkedModelElementId);
        if (linkedElement) {
          console.log("Linking to model element:", linkedElement.style.name);
          
          // Create the updated style object
          const updatedStyle = {
            ...element.style,
            linkedModelElementId,
            // Also update the diagram element's own name to match the model element
            name: linkedElement.style.name || element.style.name
          };
          
          // Update the element directly through diagram service
          diagramService.updateElement(diagramId, element.id, {
            style: updatedStyle
          });
          
          // Force update the name field in the input as well
          const nameField = document.querySelector(`input[label="Name (In Diagram)"]`) as HTMLInputElement;
          if (nameField && linkedElement.style.name) {
            nameField.value = linkedElement.style.name;
          }
          
          // Force page refresh to ensure changes are visible
          setTimeout(() => {
            window.dispatchEvent(new Event('storage'));
          }, 100);
        }
      } else if (linkedModelElementId === '') {
        // If unlinking, just update through diagram service
        diagramService.updateElement(diagramId, element.id, {
          style: {
            ...element.style,
            linkedModelElementId: ''
          }
        });
      }
    }
  };

  // Function to apply default values for all attributes
  const applyDefaultValues = () => {
    if (!metaClass) return;
    
    // Process each attribute that has a default value
    modelInheritanceUtilsService.getAllAttributes(metaClass, metamodel).forEach(attribute => {
      // Only apply default if it's defined
      if (attribute.defaultValue !== undefined) {
        // Convert value based on type if needed
        let value = attribute.defaultValue;
        
        // Apply the default value
        onChange(attribute.name, value);
      }
    });
  };

  // Function to render properties from the linked model element
  const renderLinkedModelProperties = () => {
    if (!model || !element.style.linkedModelElementId) {
      return (
        <Typography variant="caption" color="textSecondary">
          No linked model element selected
        </Typography>
      );
    }

    // Find the linked model element
    const linkedElement = model.elements.find(e => e.id === element.style.linkedModelElementId);
    if (!linkedElement) {
      return (
        <Typography variant="caption" color="error">
          Linked model element not found
        </Typography>
      );
    }

    // Get all attributes from the linked element
    const attributeEntries = Object.entries(linkedElement.style);
    if (attributeEntries.length === 0) {
      return (
        <Typography variant="caption" color="textSecondary">
          No attributes in linked model element
        </Typography>
      );
    }

    // Filter out position-related attributes
    const filteredAttributes = attributeEntries.filter(([attrName]) => {
      // Skip position-related attributes
      const positionAttrs = ['position', 'x', 'y', 'width', 'height'];
      return !positionAttrs.includes(attrName);
    });

    if (filteredAttributes.length === 0) {
      return (
        <Typography variant="caption" color="textSecondary">
          No relevant attributes in linked model element
        </Typography>
      );
    }

    return (
      <Box sx={{ bgcolor: '#f5f5f5', p: 1, borderRadius: 1 }}>
        {filteredAttributes.map(([attrName, attrValue]) => (
          <Box key={attrName} sx={{ mb: 1 }}>
            <Typography variant="caption" fontWeight="bold" display="inline">
              {attrName}:
            </Typography>
            <Typography variant="caption" sx={{ ml: 1 }} display="inline">
              {attrValue !== null && attrValue !== undefined ? attrValue.toString() : 'null'}
            </Typography>
          </Box>
        ))}
      </Box>
    );
  };

  /** The words that the language has for the guard or the actions of a transition. */
  const wordSuggestions = (attributeName: string, value: unknown): string[] => {
    if (attributeName !== 'Guard' && attributeName !== 'Action') return [];
    const language = behaviourLanguage(metamodel);
    const roles = language.roles[activeModelElement?.modelElementId || element.modelElementId] || [];
    if (!roles.includes('Transition') && !roles.includes('NetTransition')) return [];
    if (attributeName === 'Guard') return language.guards.words || [];
    // A step can have several actions, so each suggestion keeps the ones that are complete.
    const words = language.actions.words || [];
    const present = parseActions(value).filter(word => words.includes(word));
    return words.filter(word => !present.includes(word)).map(word => [...present, word].join(', '));
  };

  // Render an appropriate input field based on attribute type
  const renderAttributeField = (attribute: MetaAttribute) => {
    const sourceStyle = activeModelElement?.style || element.style;
    const value = sourceStyle[attribute.name] !== undefined
      ? sourceStyle[attribute.name]
      : attribute.defaultValue !== undefined
        ? attribute.defaultValue
        : '';
    
    if (typeof attribute.type === 'object' && attribute.type?.enumId) {
      const enumId = attribute.type.enumId;
      const metaEnum = metamodel.enums?.find(candidate => candidate.id === enumId);
      return (
        <FormControl key={attribute.id} fullWidth margin="dense" size="small">
          <InputLabel id={`${attribute.id}-label`}>{attribute.name}</InputLabel>
          <Select
            labelId={`${attribute.id}-label`}
            value={value || ''}
            label={attribute.name}
            onChange={(e) => handleTextFieldChange(e as any, attribute.name)}
          >
            {(metaEnum?.literals || []).map(literal => (
              <MenuItem key={literal.name} value={literal.name}>{literal.name}</MenuItem>
            ))}
          </Select>
        </FormControl>
      );
    }

    switch (attribute.type) {
      case 'string': {
        const suggestions = wordSuggestions(attribute.name, value);
        const listId = `${attribute.id}-words`;
        return (
          <React.Fragment key={attribute.id}>
            <TextField
              label={attribute.name}
              value={value || ''}
              onChange={(e) => handleTextFieldChange(e, attribute.name)}
              fullWidth
              margin="dense"
              size="small"
              slotProps={{ htmlInput: suggestions.length > 0 ? { list: listId } : {} }}
            />
            {suggestions.length > 0 && (
              <datalist id={listId}>
                {suggestions.map(word => <option key={word} value={word} />)}
              </datalist>
            )}
          </React.Fragment>
        );
      }
      
      case 'number':
        return (
          <TextField
            key={attribute.id}
            label={attribute.name}
            value={value ?? ''}
            onChange={(e) => handleTextFieldChange(e, attribute.name)}
            type="number"
            fullWidth
            margin="dense"
            size="small"
          />
        );
      
      case 'boolean':
        return (
          <FormControl key={attribute.id} fullWidth margin="dense" size="small">
            <InputLabel id={`${attribute.id}-label`}>{attribute.name}</InputLabel>
            <Select
              labelId={`${attribute.id}-label`}
              value={value !== undefined ? String(value) : ''}
              label={attribute.name}
              onChange={(e) => handleSelectChange(e, attribute.name, 'boolean')}
            >
              <MenuItem value="true">True</MenuItem>
              <MenuItem value="false">False</MenuItem>
            </Select>
          </FormControl>
        );
      
      case 'date':
        return (
          <TextField
            key={attribute.id}
            label={attribute.name}
            value={value || ''}
            onChange={(e) => handleTextFieldChange(e, attribute.name)}
            type="date"
            fullWidth
            margin="dense"
            size="small"
            InputLabelProps={{ shrink: true }}
          />
        );
      
      default:
        return (
          <TextField
            key={attribute.id}
            label={attribute.name}
            value={value || ''}
            onChange={(e) => handleTextFieldChange(e, attribute.name)}
            fullWidth
            margin="dense"
            size="small"
          />
        );
    }
  };

  const updateReference = (referenceName: string, value: string | string[] | null) => {
    if (onReferenceChange) {
      void onReferenceChange(referenceName, value);
      return;
    }
    if (!model || !activeModelElement) return;
    modelService.setModelElementReference(model.id, activeModelElement.id, referenceName, value);
    setModel({ ...model, elements: [...model.elements] });
  };

  const renderReferenceField = (reference: MetaReference) => {
    const currentValue = activeModelElement?.references?.[reference.name];
    const isMany = reference.isMultiValued === true
      || reference.cardinality.upperBound === '*'
      || (typeof reference.cardinality.upperBound === 'number' && reference.cardinality.upperBound > 1);
    const candidates = (model?.elements || []).filter(candidate => (
      modelInheritanceUtilsService.isSubtypeOf(candidate.modelElementId, reference.target, metamodel)
      && (reference.allowSelfReference === true || candidate.id !== activeModelElement?.id)
    ));

    return (
      <FormControl key={reference.id} fullWidth margin="dense" size="small">
        <InputLabel id={`${reference.id}-reference-label`}>{reference.name}</InputLabel>
        <Select
          labelId={`${reference.id}-reference-label`}
          label={reference.name}
          multiple={isMany}
          value={isMany
            ? (Array.isArray(currentValue) ? currentValue : currentValue ? [currentValue] : [])
            : (Array.isArray(currentValue) ? currentValue[0] || '' : currentValue || '')}
          onChange={event => {
            if (isMany) {
              const selected = event.target.value;
              updateReference(reference.name, typeof selected === 'string' ? selected.split(',') : selected as string[]);
            } else {
              updateReference(reference.name, event.target.value ? String(event.target.value) : null);
            }
          }}
          renderValue={selected => {
            const ids = Array.isArray(selected) ? selected : selected ? [selected] : [];
            return ids.map(id => (
              candidates.find(candidate => candidate.id === id)?.style?.name
              || candidates.find(candidate => candidate.id === id)?.name
              || id
            )).join(', ') || 'None';
          }}
        >
          {!isMany && <MenuItem value=""><em>None</em></MenuItem>}
          {candidates.map(candidate => (
            <MenuItem key={candidate.id} value={candidate.id}>
              {isMany && (
                <Checkbox
                  size="small"
                  checked={Array.isArray(currentValue) && currentValue.includes(candidate.id)}
                />
              )}
              {candidate.style?.name || candidate.name || candidate.id}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    );
  };

  // Special case for edge elements
  if (element.type === 'edge') {
    // Get the source and target elements from the model
    let sourceMetaClass: MetaClass | null = null;
    let targetMetaClass: MetaClass | null = null;
    let availableReferences = [] as any[];
    let currentReference = null as any;
    
    if (model) {
      // Find the diagram nodes connected by this edge
      const sourceElement = element.sourceId ? 
        diagramService.getElementById(diagramId || "", element.sourceId) : null;
      const targetElement = element.targetId ? 
        diagramService.getElementById(diagramId || "", element.targetId) : null;
      
      // Get their metaclasses
      if (sourceElement) {
        sourceMetaClass = metamodel.classes.find(c => c.id === sourceElement.modelElementId) || null;
      }
      
      if (targetElement) {
        targetMetaClass = metamodel.classes.find(c => c.id === targetElement.modelElementId) || null;
      }
      
      if (sourceMetaClass) {
        // Find the current reference being used
        currentReference = sourceMetaClass.references.find(r => r.id === element.modelElementId);
        
        // Get all references from the source metaclass
        availableReferences = sourceMetaClass.references;
        
        // If we also know the target, filter to only valid refs between them
        if (targetMetaClass) {
          const targetId = targetMetaClass.id;
          availableReferences = availableReferences.filter(ref => 
            ref.target === targetId
          );
        }
      }
    }
    
    return (
      <Box>
        <Typography variant="subtitle1" gutterBottom>Edge Properties</Typography>
        
        <TextField
          label="Name"
          value={element.style.name || ''}
          onChange={(e) => handleTextFieldChange(e, 'name')}
          fullWidth
          margin="dense"
          size="small"
        />
        
        {/* Reference Type Selector */}
        <Box sx={{ my: 2 }}>
          <FormControl fullWidth margin="dense" size="small">
            <InputLabel id="reference-type-label">Reference Type</InputLabel>
            <Select
              labelId="reference-type-label"
              value={element.style.referenceType || element.modelElementId || ''}
              label="Reference Type"
              onChange={(e) => onChange('referenceType', e.target.value)}
            >
              <MenuItem value="">
                <em>Default (Use Element Type)</em>
              </MenuItem>
              {availableReferences.map((ref) => (
                <MenuItem key={ref.id} value={ref.id}>
                  <Tooltip title={`ID: ${ref.id}`} placement="right">
                    <ListItemText 
                      primary={ref.name}
                      secondary={`Target: ${
                        metamodel.classes.find(c => c.id === ref.target)?.name || ref.target
                      }`}
                    />
                  </Tooltip>
                </MenuItem>
              ))}
              {/* Always include default types */}
              <MenuItem value="relationship-source">
                <ListItemText primary="source" secondary="Default source relationship" />
              </MenuItem>
              <MenuItem value="relationship-target">
                <ListItemText primary="target" secondary="Default target relationship" />
              </MenuItem>
            </Select>
          </FormControl>
          <Typography variant="caption" color="textSecondary">
            Specifies the type of relationship this edge represents
          </Typography>
        </Box>
        
        {/* Display reference attributes if applicable */}
        {currentReference && currentReference.attributes && currentReference.attributes.length > 0 && (
          <Box sx={{ my: 2 }}>
            <Divider sx={{ my: 1 }} />
            <Typography variant="subtitle2">Reference Attributes</Typography>
            {currentReference.attributes.map((attr: any) => (
              <TextField
                key={attr.id || attr.name}
                label={attr.name}
                value={(element.referenceAttributes && element.referenceAttributes[attr.name]) || ''}
                onChange={(e) => {
                  const newValue = e.target.value;
                  // Update the reference attributes
                  const updatedAttrs = {
                    ...(element.referenceAttributes || {}),
                    [attr.name]: newValue
                  };
                  
                  // Call the onChange for the entire referenceAttributes object
                  onChange('referenceAttributes', updatedAttrs);
                }}
                fullWidth
                margin="dense"
                size="small"
              />
            ))}
          </Box>
        )}
        
        <Box sx={{ mt: 2 }}>
          <Typography variant="caption" color="textSecondary">
            Source: {element.sourceId}
          </Typography>
          <br />
          <Typography variant="caption" color="textSecondary">
            Target: {element.targetId}
          </Typography>
        </Box>
      </Box>
    );
  }

  const getDisplayName = () => {
    if (activeModelElement) {
      return activeModelElement.style?.name || activeModelElement.name || 'Unnamed';
    }
    if (element.style.linkedModelElementId && model) {
      const linkedElement = model?.elements.find(e => e.id === element.style.linkedModelElementId);
      if (linkedElement && linkedElement.style.name) {
        return linkedElement.style.name;
      }
    }
    return element.style.name || 'Unnamed';
  };
  const allAttributes = modelInheritanceUtilsService.getAllAttributes(metaClass, metamodel);
  const allReferences = modelInheritanceUtilsService.getAllReferences(metaClass, metamodel);
  const hasConfiguredPropertySections = Boolean(propertySections?.length);
  const elementMetaClassId = activeModelElement?.modelElementId || metaClass.id;
  const applicablePropertySections = (propertySections || []).filter(section => (
    !section.metaClassIds?.length
    || section.metaClassIds.some(configuredMetaClassId => (
      modelInheritanceUtilsService.isSubtypeOf(elementMetaClassId, configuredMetaClassId, metamodel)
    ))
  ));

  return (
    <Box>
      <Typography variant="subtitle1" gutterBottom>
        {metaClass.name} Properties
      </Typography>
      
      <Box sx={{ mb: 2 }}>
        <TextField
          label="Name"
          value={getDisplayName()}
          onChange={(e) => handleTextFieldChange(e, 'name')}
          fullWidth
          margin="dense"
          size="small"
          helperText="Stored on the model element"
        />
        {false && element.style.linkedModelElementId && (
          <Typography variant="caption" color="primary">
            This name is controlled by the linked model element
          </Typography>
        )}
      </Box>
      
      {/* Model Element Selector */}
      {false && <Box sx={{ mb: 2 }}>
        <FormControl fullWidth margin="dense" size="small">
          <InputLabel id="model-element-label">
            Model Element
          </InputLabel>
          <Select
            labelId="model-element-label"
            value={element.style.linkedModelElementId || ''}
            label="Link to Model Element"
            onChange={handleModelElementChange}
          >
            <MenuItem value="">
              <em>None (No link)</em>
            </MenuItem>
            {modelElements.map((modelElement) => {
              // Find a descriptive attribute to show in addition to name
              let secondaryText = `ID: ${modelElement.id.substring(0, 8)}...`;
              
              // Try to find a significant attribute to display
              const significantAttributes = ['nodeId', 'id', 'identifier', 'code', 'key'];
              for (const attrName of significantAttributes) {
                if (modelElement.style[attrName]) {
                  secondaryText = `${attrName}: ${modelElement.style[attrName]}`;
                  break;
                }
              }
              
              return (
              <MenuItem key={modelElement.id} value={modelElement.id}>
                  <Tooltip title={`Full ID: ${modelElement.id}`} placement="right">
                  <ListItemText 
                      primary={modelElement.style.name || `${metaClass?.name || 'Unknown'} (unnamed)`}
                      secondary={secondaryText}
                  />
                </Tooltip>
              </MenuItem>
              );
            })}
          </Select>
        </FormControl>
        <Typography variant="caption" color="textSecondary">
          Links this view element to a model element. The name from the model will be displayed in the view.
        </Typography>
      </Box>}
      
      {/* Add Element Appearance Selector */}
      {element.type === 'node' && (
        <ElementAppearanceSelector element={element} onChange={onChange} />
      )}

      {pinCreationOptions.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Divider sx={{ my: 2 }} />
          <Typography variant="subtitle2" gutterBottom>
            Pins
          </Typography>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            {pinCreationOptions.map(option => (
              <Button
                key={`${option.mappingId}-${option.pinMetaClassId}`}
                variant="outlined"
                size="small"
                startIcon={<AddCircleOutlineIcon />}
                onClick={() => { void onCreatePin?.(option); }}
              >
                {option.label}
              </Button>
            ))}
          </Box>
        </Box>
      )}
      
      {/* Model Properties Section (read-only) */}
      {false && element.style.linkedModelElementId && (
        <Box sx={{ mb: 2 }}>
          <Divider sx={{ my: 2 }} />
          <Typography variant="subtitle2" gutterBottom>
            Model Properties (Read-only)
          </Typography>
          
          {renderLinkedModelProperties()}
        </Box>
      )}
      
      {hasConfiguredPropertySections ? (
        applicablePropertySections.length > 0 ? (
          <>
            {applicablePropertySections.map(section => {
              const sectionAttributes = (section.attributeNames || [])
                .map(name => allAttributes.find(attribute => attribute.name === name))
                .filter((attribute): attribute is MetaAttribute => Boolean(attribute));
              const sectionReferences = (section.referenceNames || [])
                .map(name => allReferences.find(reference => reference.name === name))
                .filter((reference): reference is MetaReference => Boolean(reference));
              return (
                <Box key={section.id} data-testid={`element-property-section-${section.id}`}>
                  <Divider sx={{ my: 2 }} />
                  <Typography variant="subtitle2" gutterBottom>{section.name}</Typography>
                  {sectionAttributes.map(renderAttributeField)}
                  {sectionReferences.map(renderReferenceField)}
                  {sectionAttributes.length === 0 && sectionReferences.length === 0 && (
                    <Typography variant="caption" color="textSecondary">
                      No configured properties apply to this metaclass.
                    </Typography>
                  )}
                </Box>
              );
            })}
          </>
        ) : (
          <>
            <Divider sx={{ my: 2 }} />
            <Typography variant="caption" color="textSecondary">
              No configured property section applies to this metaclass.
            </Typography>
          </>
        )
      ) : !is3D && (
        <>
          <Divider sx={{ my: 2 }} />
          
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
            <Typography variant="subtitle2">
              View Attributes
            </Typography>
            
            <Button
              variant="outlined"
              size="small"
              startIcon={<SettingsBackupRestoreIcon />}
              onClick={applyDefaultValues}
            >
              Apply Default Values
            </Button>
          </Box>
          
          {allAttributes.map(attribute => renderAttributeField(attribute))}
          
          {allAttributes.length === 0 && (
            <Typography variant="caption" color="textSecondary">
              No attributes defined for this class.
            </Typography>
          )}
        </>
      )}
      
      <Box sx={{ mt: 2 }}>
        <Typography variant="subtitle2" gutterBottom>
          Layout
        </Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
          <TextField
            label="X"
            type="number"
            value={element.x ?? 0}
            onChange={(e) => onChange('x', Number(e.target.value))}
            fullWidth
            margin="dense"
            size="small"
          />
          <TextField
            label="Y"
            type="number"
            value={element.y ?? 0}
            onChange={(e) => onChange('y', Number(e.target.value))}
            fullWidth
            margin="dense"
            size="small"
          />
          <TextField
            label="Width"
            type="number"
            value={element.width ?? 120}
            onChange={(e) => onChange('width', Number(e.target.value))}
            disabled={sizeFromPlacement}
            fullWidth
            margin="dense"
            size="small"
          />
          <TextField
            label="Height"
            type="number"
            value={element.height ?? 80}
            onChange={(e) => onChange('height', Number(e.target.value))}
            disabled={sizeFromPlacement}
            fullWidth
            margin="dense"
            size="small"
          />
        </Box>
        {sizeFromPlacement && (
          <Typography variant="caption" color="textSecondary">
            This floor plan draws the element at its placement. Moving it moves the placement. Change its size in a 3D view.
          </Typography>
        )}
      </Box>
    </Box>
  );
};

export default DiagramElementProperties;
