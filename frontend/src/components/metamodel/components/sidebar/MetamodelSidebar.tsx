import React from 'react';
import {
  Drawer,
  Box,
  Tabs,
  Tab,
  Typography,
  FormControlLabel,
  Checkbox,
  Divider,
  FormControl,
  InputLabel,
  Select,
  Chip,
  List,
  ListItem,
  ListItemText,
  IconButton,
  Button,
  TextField
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import ConstraintTypeSelector from '../../ConstraintTypeSelector';
import MetaClassNotationEditor from '../../MetaClassNotationEditor';
import MetaClassPlacementEditor from '../../MetaClassPlacementEditor';
import SpatialRulesEditor from '../../SpatialRulesEditor';
import MetamodelImportsPanel from '../../MetamodelImportsPanel';
import { LibraryChip, classLibraryLabel, classMenuItems } from '../../libraryClassOptions';
import { metamodelService } from '../../../../services/metamodel';
import { MetaClass, Metamodel } from '../../../../models/types';

// Tab Panel component for displaying tab content
interface TabPanelProps {
  children?: React.ReactNode;
  index: number;
  value: number;
}

const TabPanel = (props: TabPanelProps) => {
  const { children, value, index, ...other } = props;

  return (
    <div
      role="tabpanel"
      hidden={value !== index}
      id={`metamodel-tabpanel-${index}`}
      aria-labelledby={`metamodel-tab-${index}`}
      style={{ height: 'calc(100% - 49px)', overflow: 'auto' }}
      {...other}
    >
      {value === index && children}
    </div>
  );
};

interface SelectedInheritance {
  childClass: MetaClass;
  parentClass: MetaClass;
  childConnectionX: number;
  childConnectionY: number;
  parentConnectionX: number;
  parentConnectionY: number;
}

interface SelectedReference {
  sourceClass: MetaClass;
  reference: any;
}

interface MetamodelSidebarProps {
  metamodel: Metamodel;
  tabValue: number;
  selectedClass: MetaClass | null;
  selectedInheritance: SelectedInheritance | null;
  selectedReference: SelectedReference | null;
  highlightedConstraints: Set<string>;
  readOnly: boolean;
  onChangeTab: (event: React.SyntheticEvent, newValue: number) => void;
  onUpdateMetamodel: (updatedMetamodel: Metamodel) => void;
  onUpdateSelectedClass: (updatedClass: MetaClass | null) => void;
  onUpdateSelectedReference: (updatedReference: SelectedReference | null) => void;
  onUpdateSelectedInheritance: (updatedInheritance: SelectedInheritance | null) => void;
  onAddAttribute: () => void;
  onEditAttribute: (attr: any) => void;
  onDeleteAttribute: (attrId: string) => void;
  onDeleteClass: () => void;
  onDeleteReference: () => void;
  onAddReferenceAttribute: () => void;
  isConstraintHighlighted: (className: string, constraintName: string) => boolean;
  getHighlightColor: () => string;
  expandedLibraries: Record<string, boolean>;
  onToggleLibrary: (library: string) => void;
}

export const MetamodelSidebar: React.FC<MetamodelSidebarProps> = ({
  metamodel,
  tabValue,
  selectedClass,
  selectedInheritance,
  selectedReference,
  highlightedConstraints,
  readOnly,
  onChangeTab,
  onUpdateMetamodel,
  onUpdateSelectedClass,
  onUpdateSelectedReference,
  onUpdateSelectedInheritance,
  onAddAttribute,
  onEditAttribute,
  onDeleteAttribute,
  onDeleteClass,
  onDeleteReference,
  onAddReferenceAttribute,
  isConstraintHighlighted,
  getHighlightColor,
  expandedLibraries,
  onToggleLibrary
}) => {
  const selectedClassLibrary = classLibraryLabel(selectedClass);
  const selectedReferenceLibrary = classLibraryLabel(selectedReference?.sourceClass);
  const referenceReadOnly = readOnly || Boolean(selectedReferenceLibrary);
  const classNameOf = (classId: string) => metamodel.classes.find((cls: MetaClass) => cls.id === classId)?.name || classId;

  const formatAttributeType = (type: any): string => {
    if (typeof type === 'object' && type?.enumId) {
      return metamodel.enums?.find(metaEnum => metaEnum.id === type.enumId)?.name || 'enum';
    }
    return String(type);
  };

  const updateSelectedReference = (updates: Record<string, any>) => {
    if (!selectedReference) return;

    const success = metamodelService.updateMetaReference(
      metamodel.id,
      selectedReference.sourceClass.id,
      selectedReference.reference.id,
      updates
    );

    if (!success) return;

    const updatedMetamodel = metamodelService.getMetamodelById(metamodel.id);
    if (!updatedMetamodel) return;

    onUpdateMetamodel(updatedMetamodel);
    const updatedSourceClass = updatedMetamodel.classes.find(
      (cls: MetaClass) => cls.id === selectedReference.sourceClass.id
    );
    const updatedReference = updatedSourceClass?.references.find(
      (reference: any) => reference.id === selectedReference.reference.id
    );

    if (updatedSourceClass && updatedReference) {
      onUpdateSelectedReference({
        sourceClass: updatedSourceClass,
        reference: updatedReference,
      });
    }
  };

  return (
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
      <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Tabs 
          value={tabValue} 
          onChange={onChangeTab}
          variant="scrollable"
          scrollButtons="auto"
        >
          <Tab label="Properties" id="metamodel-tab-0" aria-controls="metamodel-tabpanel-0" />
          <Tab label="Constraints" id="metamodel-tab-1" aria-controls="metamodel-tabpanel-1" />
          <Tab label="Fallback" id="metamodel-tab-2" aria-controls="metamodel-tabpanel-2" />
          <Tab label="Imports" id="metamodel-tab-3" aria-controls="metamodel-tabpanel-3" />
        </Tabs>
      </Box>
      
      <TabPanel value={tabValue} index={0}>
        {selectedClass && selectedClassLibrary ? (
          <Box sx={{ p: 2 }}>
            <Typography variant="h6">{selectedClass.name}</Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, my: 1 }}>
              <LibraryChip label={selectedClassLibrary} />
              <Typography variant="body2" color="text.secondary">
                {selectedClass.abstract ? 'Abstract library class' : 'Library class'}, read-only
              </Typography>
            </Box>
            {selectedClass.description && (
              <Typography variant="body2" sx={{ mb: 1 }}>{selectedClass.description}</Typography>
            )}
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Extend this class or refer to it from your own classes. Studio does not change library classes.
            </Typography>
            {(selectedClass.superTypes || []).length > 0 && (
              <Typography variant="body2" sx={{ mb: 1 }}>
                Extends {(selectedClass.superTypes || []).map(classNameOf).join(', ')}
              </Typography>
            )}
            <Divider sx={{ my: 1 }} />
            <Typography variant="subtitle1">Attributes</Typography>
            <List dense>
              {selectedClass.attributes.length === 0 && (
                <ListItem><ListItemText secondary="No attributes" /></ListItem>
              )}
              {selectedClass.attributes.map((attr: any) => (
                <ListItem key={attr.id}>
                  <ListItemText
                    primary={attr.name}
                    secondary={`${formatAttributeType(attr.type)}${attr.required ? ' (required)' : ''}`}
                  />
                </ListItem>
              ))}
            </List>
            <Typography variant="subtitle1">References</Typography>
            <List dense>
              {selectedClass.references.length === 0 && (
                <ListItem><ListItemText secondary="No references" /></ListItem>
              )}
              {selectedClass.references.map((reference: any) => (
                <ListItem key={reference.id}>
                  <ListItemText
                    primary={reference.name}
                    secondary={`${reference.containment ? 'contains' : 'refers to'} ${classNameOf(reference.target)}`}
                  />
                </ListItem>
              ))}
            </List>
          </Box>
        ) : selectedClass ? (
          <Box sx={{ p: 2 }}>
            <Typography variant="h6">{selectedClass.name}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {selectedClass.abstract ? 'Abstract Class' : 'Concrete Class'}
            </Typography>
            
            {/* Abstract Property Toggle */}
            <FormControlLabel
              control={
                <Checkbox
                  checked={selectedClass.abstract}
                  onChange={(e) => {
                    if (metamodel && selectedClass) {
                      const success = metamodelService.updateMetaClass(
                        metamodel.id,
                        selectedClass.id,
                        { abstract: e.target.checked }
                      );
                      
                      if (success) {
                        // Refresh the metamodel
                        const updatedMetamodel = metamodelService.getMetamodelById(metamodel.id);
                        if (updatedMetamodel) {
                          onUpdateMetamodel(updatedMetamodel);
                          
                          // Update selected class reference
                          const updatedClass = updatedMetamodel.classes.find((c: MetaClass) => c.id === selectedClass.id);
                          if (updatedClass) {
                            onUpdateSelectedClass(updatedClass);
                          }
                        }
                      }
                    }
                  }}
                />
              }
              label="Abstract Class"
              sx={{ mb: 1 }}
            />

            <MetaClassPlacementEditor
              metamodel={metamodel}
              metaClass={selectedClass}
              readOnly={readOnly}
              onChange={(placement) => {
                if (!metamodelService.updateMetaClass(metamodel.id, selectedClass.id, { placement })) return;
                const updatedMetamodel = metamodelService.getMetamodelById(metamodel.id);
                if (!updatedMetamodel) return;
                onUpdateMetamodel(updatedMetamodel);
                const updatedClass = updatedMetamodel.classes.find((c: MetaClass) => c.id === selectedClass.id);
                if (updatedClass) onUpdateSelectedClass(updatedClass);
              }}
            />
            
            <Divider sx={{ my: 1 }} />
            
            {/* Inheritance Section */}
            <Box sx={{ mb: 2 }}>
              <Typography variant="subtitle1" sx={{ mb: 1 }}>Inheritance</Typography>
              <FormControl fullWidth size="small">
                <InputLabel id="class-supertypes-label">Supertypes</InputLabel>
                <Select
                  labelId="class-supertypes-label"
                  label="Supertypes"
                  multiple
                  value={selectedClass.superTypes || []}
                  onChange={(e) => {
                    if (metamodel && selectedClass) {
                      const newSuperTypes = e.target.value as string[];
                      
                      // Check for circular inheritance
                      const hasCircularInheritance = (classId: string, targetSupertypes: string[]): boolean => {
                        if (targetSupertypes.includes(selectedClass.id)) {
                          return true;
                        }
                        
                        for (const supertypeId of targetSupertypes) {
                          const supertype = metamodel.classes.find((cls: MetaClass) => cls.id === supertypeId);
                          if (supertype && supertype.superTypes && hasCircularInheritance(classId, supertype.superTypes)) {
                            return true;
                          }
                        }
                        return false;
                      };
                      
                      if (hasCircularInheritance(selectedClass.id, newSuperTypes)) {
                        alert('Circular inheritance detected! This would create an inheritance cycle.');
                        return;
                      }
                      
                      const success = metamodelService.updateMetaClass(
                        metamodel.id,
                        selectedClass.id,
                        {
                          superTypes: newSuperTypes
                        }
                      );
                      if (success) {
                        const updatedMetamodel = metamodelService.getMetamodelById(metamodel.id);
                        if (updatedMetamodel) {
                          onUpdateMetamodel(updatedMetamodel);
                          const updatedClass = updatedMetamodel.classes.find((cls: MetaClass) => cls.id === selectedClass.id);
                          if (updatedClass) {
                            onUpdateSelectedClass(updatedClass);
                          }
                        }
                      }
                    }
                  }}
                  renderValue={(selected) => (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                      {(selected as string[]).map((value: string) => {
                        const supertype = metamodel?.classes.find((cls: MetaClass) => cls.id === value);
                        const library = classLibraryLabel(supertype);
                        return (
                          <Chip key={value} label={library ? `${supertype?.name} (${library})` : supertype?.name || value} size="small" />
                        );
                      })}
                    </Box>
                  )}
                >
                  {classMenuItems(metamodel.classes.filter((cls: MetaClass) => cls.id !== selectedClass.id))}
                </Select>
              </FormControl>
              
              {/* Show inherited attributes */}
              {selectedClass.superTypes && selectedClass.superTypes.length > 0 && (
                <Box sx={{ mt: 1 }}>
                  <Typography variant="body2" color="text.secondary">
                    Inherited Attributes:
                  </Typography>
                  {selectedClass.superTypes.map((supertypeId: string) => {
                    const supertype = metamodel?.classes.find((cls: MetaClass) => cls.id === supertypeId);
                    if (!supertype) return null;
                    
                    return (
                      <Box key={supertypeId} sx={{ ml: 1, mt: 0.5 }}>
                        <Typography variant="caption" color="primary">
                          From {supertype.name}:
                        </Typography>
                        {supertype.attributes.map((attr: any) => (
                          <Typography key={attr.id} variant="caption" display="block" sx={{ ml: 1, color: 'text.secondary' }}>
                            • {attr.name}: {formatAttributeType(attr.type)}
                          </Typography>
                        ))}
                      </Box>
                    );
                  })}
                </Box>
              )}
            </Box>
            
            <Divider sx={{ my: 1 }} />
            
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
              <Typography variant="subtitle1">Own Attributes</Typography>
              <Button
                size="small"
                startIcon={<AddIcon />}
                onClick={onAddAttribute}
                disabled={readOnly}
              >
                Add
              </Button>
            </Box>
            
            <List dense>
              {selectedClass.attributes.map((attr: any) => (
                <ListItem
                  key={attr.id}
                  secondaryAction={
                    !readOnly && (
                      <>
                        <IconButton edge="end" onClick={() => onEditAttribute(attr)} sx={{ mr: 1 }}>
                          <EditIcon />
                        </IconButton>
                        <IconButton edge="end" onClick={() => onDeleteAttribute(attr.id)}>
                          <DeleteIcon />
                        </IconButton>
                      </>
                    )
                  }
                >
                  <ListItemText
                    primary={attr.name}
                    secondary={`${formatAttributeType(attr.type)}${attr.required ? ' (required)' : ''}`}
                  />
                </ListItem>
              ))}
            </List>
            
            <Button
              variant="outlined"
              color="error"
              onClick={onDeleteClass}
              sx={{ mt: 2 }}
              startIcon={<DeleteIcon />}
              disabled={readOnly}
            >
              Delete Class
            </Button>
          </Box>
        ) : selectedInheritance ? (
          <Box sx={{ p: 2 }}>
            <Typography variant="h6">Inheritance Relationship</Typography>
            <Divider sx={{ my: 1 }} />
            
            <List dense>
              <ListItem>
                <ListItemText 
                  primary="Child Class" 
                  secondary={selectedInheritance.childClass.name}
                />
              </ListItem>
              <ListItem>
                <ListItemText 
                  primary="Parent Class" 
                  secondary={selectedInheritance.parentClass.name}
                />
              </ListItem>
              <ListItem>
                <ListItemText 
                  primary="Relationship Type" 
                  secondary="Inheritance (extends)"
                />
              </ListItem>
              <ListItem>
                <ListItemText 
                  primary="Description" 
                  secondary={`${selectedInheritance.childClass.name} inherits all attributes and references from ${selectedInheritance.parentClass.name}`}
                />
              </ListItem>
            </List>
            
            <Divider sx={{ my: 1 }} />
            
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Inherited Attributes:</Typography>
            {selectedInheritance.parentClass.attributes.length > 0 ? (
              <List dense>
                {selectedInheritance.parentClass.attributes.map((attr: any) => (
                  <ListItem key={attr.id}>
                    <ListItemText
                      primary={attr.name}
                      secondary={`${formatAttributeType(attr.type)}${attr.required ? ' (required)' : ''}`}
                    />
                  </ListItem>
                ))}
              </List>
            ) : (
              <Typography variant="body2" color="text.secondary">
                No attributes to inherit
              </Typography>
            )}
            
            <Button
              variant="outlined"
              color="error"
              disabled={readOnly || Boolean(classLibraryLabel(selectedInheritance.childClass))}
              onClick={() => {
                if (metamodel && selectedInheritance) {
                  // Remove the inheritance relationship
                  const updatedSuperTypes = selectedInheritance.childClass.superTypes?.filter(
                    (st: string) => st !== selectedInheritance.parentClass.id
                  ) || [];
                  
                  const success = metamodelService.updateMetaClass(
                    metamodel.id,
                    selectedInheritance.childClass.id,
                    { superTypes: updatedSuperTypes }
                  );
                  
                  if (success) {
                    const updatedMetamodel = metamodelService.getMetamodelById(metamodel.id);
                    if (updatedMetamodel) {
                      onUpdateMetamodel(updatedMetamodel);
                    }
                  }
                  
                  onUpdateSelectedInheritance(null);
                }
              }}
              sx={{ mt: 2 }}
              startIcon={<DeleteIcon />}
            >
              Remove Inheritance
            </Button>
          </Box>
        ) : selectedReference ? (
          <Box sx={{ p: 2 }}>
            <Typography variant="h6">{selectedReference.reference.name}</Typography>
            {selectedReferenceLibrary && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, my: 1 }}>
                <LibraryChip label={selectedReferenceLibrary} />
                <Typography variant="body2" color="text.secondary">Library reference, read-only</Typography>
              </Box>
            )}
            <Divider sx={{ my: 1 }} />

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mb: 2 }}>
              <TextField
                label="Name"
                size="small"
                value={selectedReference.reference.name}
                disabled={referenceReadOnly}
                onChange={(event) => updateSelectedReference({ name: event.target.value })}
              />

              <TextField
                label="Source"
                size="small"
                value={selectedReference.sourceClass.name}
                disabled
              />

              <FormControl fullWidth size="small" disabled={referenceReadOnly}>
                <InputLabel id="reference-target-label">Target</InputLabel>
                <Select
                  label="Target"
                  labelId="reference-target-label"
                  value={selectedReference.reference.target}
                  onChange={(event) => updateSelectedReference({ target: event.target.value })}
                >
                  {classMenuItems(metamodel.classes)}
                </Select>
              </FormControl>

              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
                <TextField
                  label="Lower Bound"
                  size="small"
                  value={String(selectedReference.reference.cardinality?.lowerBound ?? 0)}
                  disabled={referenceReadOnly}
                  onChange={(event) => {
                    const lowerBound = Math.max(0, parseInt(event.target.value, 10) || 0);
                    updateSelectedReference({
                      cardinality: {
                        ...(selectedReference.reference.cardinality || {}),
                        lowerBound,
                      },
                    });
                  }}
                />
                <TextField
                  label="Upper Bound"
                  size="small"
                  value={String(selectedReference.reference.cardinality?.upperBound ?? 1)}
                  disabled={referenceReadOnly}
                  onChange={(event) => {
                    const rawValue = event.target.value.trim();
                    const upperBound = rawValue === '*' ? '*' : Math.max(0, parseInt(rawValue, 10) || 0);
                    updateSelectedReference({
                      cardinality: {
                        ...(selectedReference.reference.cardinality || {}),
                        upperBound,
                      },
                    });
                  }}
                />
              </Box>

              <FormControlLabel
                control={
                  <Checkbox
                    checked={Boolean(selectedReference.reference.containment)}
                    disabled={referenceReadOnly}
                    onChange={(_, checked) => updateSelectedReference({ containment: checked })}
                  />
                }
                label="Containment"
              />
              <FormControlLabel
                control={
                  <Checkbox
                    checked={selectedReference.reference.allowSelfReference !== false}
                    disabled={referenceReadOnly}
                    onChange={(_, checked) => updateSelectedReference({ allowSelfReference: checked })}
                  />
                }
                label="Allow self reference"
              />
            </Box>
            
            {/* Reference Attributes Section */}
            <Box sx={{ mt: 2 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                <Typography variant="subtitle1">Reference Attributes</Typography>
                <Button
                  size="small"
                  startIcon={<AddIcon />}
                  onClick={onAddReferenceAttribute}
                  disabled={referenceReadOnly}
                >
                  Add Attribute
                </Button>
              </Box>
              
              <List dense>
                {selectedReference.reference.attributes && selectedReference.reference.attributes.length > 0 ? (
                  selectedReference.reference.attributes.map((attr: any) => (
                    <ListItem
                      key={attr.id}
                      secondaryAction={
                        !referenceReadOnly && (
                          <IconButton edge="end" onClick={() => {
                            // Delete reference attribute
                            if (metamodel && selectedReference) {
                              const success = metamodelService.deleteReferenceAttribute(
                                metamodel.id,
                                selectedReference.sourceClass.id,
                                selectedReference.reference.id,
                                attr.id
                              );
                              
                              if (success) {
                                // Refresh metamodel
                                const updatedMetamodel = metamodelService.getMetamodelById(metamodel.id);
                                if (updatedMetamodel) {
                                  onUpdateMetamodel(updatedMetamodel);
                                  
                                  // Update selected reference
                                  const updatedSourceClass = updatedMetamodel.classes.find((c: MetaClass) => c.id === selectedReference.sourceClass.id);
                                  if (updatedSourceClass) {
                                    const updatedReference = updatedSourceClass.references.find((r: any) => r.id === selectedReference.reference.id);
                                    if (updatedReference) {
                                      onUpdateSelectedReference({
                                        sourceClass: updatedSourceClass,
                                        reference: updatedReference
                                      });
                                    }
                                  }
                                }
                              }
                            }
                          }}>
                            <DeleteIcon />
                          </IconButton>
                        )
                      }
                    >
                      <ListItemText
                        primary={attr.name}
                        secondary={`${formatAttributeType(attr.type)}${attr.required ? ' (required)' : ''}`}
                      />
                    </ListItem>
                  ))
                ) : (
                  <ListItem>
                    <ListItemText secondary="No attributes defined" />
                  </ListItem>
                )}
              </List>
            </Box>
            
            <Button
              variant="outlined"
              color="error"
              onClick={onDeleteReference}
              sx={{ mt: 2 }}
              startIcon={<DeleteIcon />}
              disabled={referenceReadOnly}
            >
              Delete Reference
            </Button>
          </Box>
        ) : (
          <Box sx={{ p: 2 }}>
            <Typography color="textSecondary">
              Select a class or reference to view and edit its properties.
            </Typography>
          </Box>
        )}
      </TabPanel>
      
      <TabPanel value={tabValue} index={1}>
        {selectedClass ? (
          <ConstraintTypeSelector 
            metamodelId={metamodel.id}
            metaClass={selectedClass}
            metamodel={metamodel}
            highlightedConstraints={highlightedConstraints}
            isConstraintHighlighted={(constraintName: string) => isConstraintHighlighted(selectedClass.name, constraintName)}
            highlightColor={getHighlightColor()}
            readOnly={readOnly || Boolean(selectedClassLibrary)}
            onUpdateMetamodel={() => {
              // Reload the metamodel when constraints change
              const updatedMetamodel = metamodelService.getMetamodelById(metamodel.id);
              if (updatedMetamodel) {
                onUpdateMetamodel(updatedMetamodel);
                
                // Update selected class reference if needed
                if (selectedClass) {
                  const updatedClass = updatedMetamodel.classes.find((c: MetaClass) => c.id === selectedClass.id);
                  if (updatedClass) {
                    onUpdateSelectedClass(updatedClass);
                  }
                }
              }
            }}
          />
        ) : (
          <Box sx={{ p: 2 }}>
            <Typography color="textSecondary">
              Select a class to manage its constraints.
            </Typography>
          </Box>
        )}
        <Divider />
        <SpatialRulesEditor
          metamodel={metamodel}
          readOnly={readOnly}
          onUpdateMetamodel={onUpdateMetamodel}
        />
      </TabPanel>
      <TabPanel value={tabValue} index={2}>
        <MetaClassNotationEditor
          metamodel={metamodel}
          selectedClass={selectedClass}
          selectedReference={selectedReference}
          readOnly={readOnly || Boolean(selectedClassLibrary) || Boolean(selectedReferenceLibrary)}
          onUpdateMetamodel={onUpdateMetamodel}
          onUpdateSelectedClass={onUpdateSelectedClass}
          onUpdateSelectedReference={onUpdateSelectedReference}
        />
      </TabPanel>
      <TabPanel value={tabValue} index={3}>
        <MetamodelImportsPanel
          metamodel={metamodel}
          readOnly={readOnly}
          expandedLibraries={expandedLibraries}
          onToggleLibrary={onToggleLibrary}
          onUpdateMetamodel={onUpdateMetamodel}
        />
      </TabPanel>
    </Drawer>
  );
};

export default MetamodelSidebar;
