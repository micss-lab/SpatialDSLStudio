import type { AssetBindings } from '../services/codegeneration/packaging/scene-assets';
import type { OwnFile } from '../services/codegeneration/own-files';

// Types for Meta-metamodel (similar to Ecore/MOF)

export interface MetaMetaElement {
  id: string;
  name: string;
}

export interface EClass extends MetaMetaElement {
  abstract: boolean;
  superTypes: string[]; // IDs of parent EClasses
  attributes: EAttribute[];
  references: EReference[];
}

export interface EAttribute extends MetaMetaElement {
  type: 'string' | 'number' | 'boolean' | 'date';
  defaultValue?: any;
  required?: boolean;
  many: boolean; // For collection attributes
}

export interface EReference extends MetaMetaElement {
  type: string; // ID of target EClass
  containment: boolean;
  opposite?: string; // ID of opposite reference (bidirectional)
  lowerBound: number;
  upperBound: number | '*';
  allowSelfReference?: boolean; // Whether this reference can target its own source
  attributes?: EAttribute[]; // Reference can have attributes (new)
}

export interface EPackage extends MetaMetaElement {
  nsURI: string;
  nsPrefix: string;
  classes: EClass[];
}

// Transformation-specific Meta-metamodel extensions
export interface TransformationMetaModel extends MetaMetaElement {
  patterns: PatternMetaModel[];
  rules: TransformationRuleMetaModel[];
}

export interface PatternMetaModel extends MetaMetaElement {
  type: 'LHS' | 'RHS' | 'NAC';
  elements: PatternElementMetaModel[];
}

export interface PatternElementMetaModel extends MetaMetaElement {
  type: string; // ID of corresponding EClass
  constraints: string[]; // OCL or JavaScript constraints
}

export interface TransformationRuleMetaModel extends MetaMetaElement {
  lhs: string; // ID of LHS pattern
  rhs: string; // ID of RHS pattern
  nacs: string[]; // IDs of NAC patterns
  conditions: string[]; // Additional conditions for rule application
  priority: number; // Execution priority
}

// Types for Metamodel (instances of meta-metamodel elements)

export interface MetamodelElement {
  id: string;
  name: string;
  description?: string;
  eClass: string; // ID of corresponding EClass in meta-metamodel
}

// OCL Constraint interface for metamodel elements
export interface OCLConstraint {
  id: string;
  name: string;
  contextClassName: string; // Name of the metaclass this constraint applies to
  contextClassId: string;   // ID of the metaclass this constraint applies to
  expression: string;       // The OCL expression text
  description?: string;     // Optional description explaining the constraint
  isValid: boolean;         // Whether the constraint syntax is valid
  errorMessage?: string;    // Error message if constraint is invalid
  severity: 'error' | 'warning' | 'info'; // Severity level of the constraint
  type: 'ocl';             // Type of constraint (MUST be 'ocl')
}

// JavaScript Constraint interface for metamodel elements
export interface JSConstraint {
  id: string;
  name: string;
  contextClassName: string;
  contextClassId: string;
  expression: string;       // The JavaScript expression text
  description?: string;
  isValid: boolean;
  errorMessage?: string;
  severity: 'error' | 'warning' | 'info';
  type: 'javascript';       // Type of constraint to distinguish from OCL constraints
}

// Common constraint type that can be either OCL or JavaScript
export type Constraint = OCLConstraint | JSConstraint;

export type SpatialRuleKind = 'noOverlap' | 'minClearance' | 'maxDistance' | 'within' | 'adjacentTo' | 'walkwayReachability';

export interface WalkwayReachabilityClasses {
  walkways: string[];
  dropoffs: string[];
  chargers: string[];
  obstacles: string[];
  noGoAreas: string[];
}

/**
 * Declarative spatial rule, part of the language definition. Rules quantify
 * over placed instances of a source and a target metaclass (subtypes
 * included); see shared/spatial-rules.ts for the exact semantics.
 */
export interface SpatialRule {
  id: string;
  name: string;
  kind: SpatialRuleKind;
  sourceClassId: string;
  targetClassId: string;
  walkwayClasses?: WalkwayReachabilityClasses;
  /** Required for minClearance, maxDistance, adjacentTo; the margin for within (default 0). */
  distanceMm?: number;
  /** Plan-view footprint or full volume; default 'volume'. */
  mode?: 'plan' | 'volume';
  severity: 'error' | 'warning' | 'info';
  message?: string;
  /** Default true. */
  enabled?: boolean;
}

/**
 * Whether elements of a class have a place in the world. A missing value
 * means none; a subclass without its own value takes it from its supertypes.
 */
export type MetaClassPlacement = 'none' | '2d' | '3d';

/** A built-in library metamodel, by name and version. */
export interface LibraryRef {
  library: string;
  version: number;
}

/** A library metamodel that a metamodel imports. */
export interface MetamodelImport extends LibraryRef {
  settings?: Record<string, string>;
}

export interface MetaClass extends MetamodelElement {
  abstract: boolean;
  superTypes: string[]; // IDs of parent metaclasses
  attributes: MetaAttribute[];
  references: MetaReference[];
  position?: { x: number, y: number }; // For visual editor positioning
  constraints?: Constraint[]; // Both OCL and JavaScript constraints for this metaclass
  concreteSyntax?: ConcreteSyntax;
  placement?: MetaClassPlacement;
  /** Set only on a copy of a library class that Studio adds when it loads a metamodel. */
  importedFrom?: LibraryRef;
}

export interface MetaEnumLiteral {
  name: string;
  value?: number;
  literal?: string;
}

export interface MetaEnum extends MetamodelElement {
  literals: MetaEnumLiteral[];
  /** Set only on a copy of a library enum that Studio adds when it loads a metamodel. */
  importedFrom?: LibraryRef;
}

export type MetaAttributeType = 'string' | 'number' | 'boolean' | 'date' | { enumId: string };

export interface MetaAttribute extends MetamodelElement {
  type: MetaAttributeType;
  defaultValue?: any;
  required?: boolean;
  many: boolean;
  // Inheritance tracking properties
  isInherited?: boolean;
  inheritedFrom?: string; // ID of the superclass this attribute is inherited from
}

export interface MetaReference extends MetamodelElement {
  target: string; // ID of target metaclass
  containment: boolean;
  opposite?: string; // ID of opposite reference (bidirectional)
  cardinality: {
    lowerBound: number;
    upperBound: number | '*';
  };
  allowSelfReference?: boolean; // Whether this reference can target its own source
  attributes?: MetaAttribute[]; // Reference can have attributes (new)
  concreteSyntax?: ConcreteSyntaxEdge;
  isMultiValued?: boolean; // Whether this reference can have multiple targets
  // Inheritance tracking properties
  isInherited?: boolean;
  inheritedFrom?: string; // ID of the superclass this reference is inherited from
}

export interface Metamodel extends MetamodelElement {
  uri: string;
  prefix: string;
  classes: MetaClass[];
  enums?: MetaEnum[];
  conformsTo: string; // ID of the meta-metamodel package it conforms to
  constraints?: Constraint[]; // Global OCL and JavaScript constraints for the metamodel
  spatialRules?: SpatialRule[]; // Declarative spatial rules over placed instances
  imports?: MetamodelImport[]; // Built-in library metamodels whose classes and enums Studio adds on load
  isOwner?: boolean; // owner/permission metadata from the API listing
  ownerEmail?: string; // creator/owner email; absent when the current user owns it
}

/**
 * A built-in, read-only and versioned metamodel that other metamodels import.
 * Its class and enum IDs are unique across Studio.
 */
export interface LibraryMetamodel extends LibraryRef {
  name: string;
  uri: string;
  prefix: string;
  /** One sentence that says what the library gives a language. */
  description: string;
  /** The named import settings that the library reads. */
  settings?: LibrarySetting[];
  classes: MetaClass[];
  enums: MetaEnum[];
}

/**
 * A named import setting of a library. The value of an `enum` setting is the
 * ID of one of the importing metamodel's own enumerations.
 */
export interface LibrarySetting {
  key: string;
  label: string;
  description: string;
  kind: 'enum' | 'text' | 'rules';
}

export interface ConcreteSyntax2D {
  shape?: 'default' | 'square' | 'rectangle' | 'rounded-rectangle' | 'circle' | 'ellipse' | 'diamond' | 'triangle' | 'star' | 'cylinder' | 'sphere' | 'cone' | 'custom-image' | 'custom-3d-model';
  fillColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  imageFileId?: string;
  imageUrl?: string;
  imageSrc?: string;
  fontSize?: number;
  fontFamily?: string;
  fontColor?: string;
  /** Where the node name is drawn; default 'below'. */
  labelPosition?: 'below' | 'inside' | 'hidden';
  /** Node label template: `{name}` is the element name and `{Attribute}` an attribute value. Default `{name}`. */
  labelFormat?: string;
  defaultSize?: { width: number; height: number };
}

export interface VerticalPlacement3D {
  mode: 'grounded' | 'adjustable';
  defaultBaseZMm?: number;
  minBaseZMm?: number;
  maxBaseZMm?: number;
  stepMm?: number;
}

export interface ConcreteSyntax3D {
  modelFileId?: string;
  modelUrl?: string;
  modelSrc?: string;
  /** 'none': the element is not drawn in 3D unless it has a 3D model. */
  fallbackShape?: 'box' | 'sphere' | 'cylinder' | 'none';
  fallbackColor?: string;
  defaultSizeMm?: { widthMm: number; heightMm: number; depthMm: number };
  verticalPlacement?: VerticalPlacement3D;
}

export interface ConcreteSyntaxEdge {
  lineColor?: string;
  lineWidth?: number;
  lineDash?: number[];
  arrowHead?: 'none' | 'open' | 'filled' | 'diamond';
  labelFormat?: string;
}

export interface ConcreteSyntax {
  two_d?: ConcreteSyntax2D;
  three_d?: ConcreteSyntax3D;
}

// Viewpoint and representation specification types

export type RepresentationKind = 'diagram' | 'table' | 'tree';

export type ToolOperationValue = string | number | boolean | null;

export interface SetAttributeToolOperation {
  type: 'set-attribute';
  attributeName: string;
  value: ToolOperationValue;
}

export type ToolOperation = SetAttributeToolOperation;

export interface ToolDefinitionPayload {
  operations?: ToolOperation[];
  sourcePath?: string;
  [key: string]: unknown;
}

export interface ToolDefinition {
  id: string;
  name: string;
  type?: string;
  metaClassId?: string;
  referenceId?: string;
  payload?: ToolDefinitionPayload;
}

export interface RepresentationEdgeMapping {
  id: string;
  referenceId?: string;
  referenceName?: string;
  sourceMetaClassIds?: string[];
  targetMetaClassIds?: string[];
  concreteSyntax?: ConcreteSyntaxEdge;
}

export interface RepresentationContainerMapping {
  id: string;
  containerMetaClassId: string;
  containmentReferenceId: string;
  childMetaClassIds?: string[];
  concreteSyntax?: ConcreteSyntax;
}

export interface RepresentationPropertySection {
  id: string;
  name: string;
  metaClassIds?: string[];
  attributeNames?: string[];
  referenceNames?: string[];
}

export interface RepresentationPinMapping {
  id: string;
  pinMetaClassIds: string[];
  ownerMetaClassIds: string[];
  attachmentReferenceName?: string;
  direction?: 'input' | 'output' | 'inout';
  allowedSides?: Array<'top' | 'right' | 'bottom' | 'left'>;
  defaultSide?: 'top' | 'right' | 'bottom' | 'left';
  defaultOffsetRatio?: number;
}

export type RepresentationLayerMappingKind = 'node' | 'container' | 'bordered-node' | 'edge';

export interface RepresentationLayerMapping {
  id: string;
  name: string;
  kind: RepresentationLayerMappingKind;
  parentMappingId?: string;
  metaClassId?: string;
  referenceId?: string;
  semanticCandidatesExpression?: string;
  targetFinderExpression?: string;
  concreteSyntax?: ConcreteSyntax;
  edgeConcreteSyntax?: ConcreteSyntaxEdge;
}

export interface RepresentationLayer {
  id: string;
  name: string;
  label?: string;
  optional?: boolean;
  activeByDefault?: boolean;
  enabled?: boolean;
  mappings?: RepresentationLayerMapping[];
}

export type RepresentationConditionalStyleMappingKind = 'node' | 'container' | 'bordered-node' | 'edge';

export interface RepresentationConditionalStyle {
  id: string;
  mappingId: string;
  mappingKind: RepresentationConditionalStyleMappingKind;
  metaClassId?: string;
  referenceId?: string;
  predicateExpression: string;
  enabled?: boolean;
  concreteSyntax?: ConcreteSyntax;
  edgeConcreteSyntax?: ConcreteSyntaxEdge;
}

export type RepresentationFilterRuleKind = 'mapping' | 'variable';

export interface RepresentationFilterRule {
  id: string;
  kind: RepresentationFilterRuleKind;
  filterKind?: 'hide' | 'collapse';
  mappingIds?: string[];
  mappingReferences?: string[];
  semanticConditionExpression?: string;
  viewConditionExpression?: string;
}

export interface RepresentationFilter {
  id: string;
  name: string;
  enabled?: boolean;
  rules: RepresentationFilterRule[];
}

export type RepresentationPositions = 'layout' | 'floorPlan';

export interface RepresentationDescription {
  id: string;
  name: string;
  description?: string;
  viewpointId: string;
  kind: RepresentationKind;
  visibleMetaClassIds: string[];
  creatableMetaClassIds: string[];
  tableColumns?: string[];
  /**
   * Where a diagram draws its nodes. Layout, the default, draws each node at
   * its layout position. Floor plan draws elements of placed classes at their
   * placement, seen from above.
   */
  positions?: RepresentationPositions;
  concreteSyntaxByMetaClassId?: Record<string, ConcreteSyntax>;
  concreteSyntaxByReferenceId?: Record<string, ConcreteSyntaxEdge>;
  containerMappings?: RepresentationContainerMapping[];
  propertySections?: RepresentationPropertySection[];
  edgeMappings?: RepresentationEdgeMapping[];
  pinMappings?: RepresentationPinMapping[];
  layers?: RepresentationLayer[];
  filters?: RepresentationFilter[];
  conditionalStyles?: RepresentationConditionalStyle[];
  toolDefinitions?: ToolDefinition[];
  isDefault?: boolean;
}

export interface Viewpoint {
  id: string;
  name: string;
  description?: string;
  metamodelId: string;
  representationDescriptions: RepresentationDescription[];
  sharedConcreteSyntaxByMetaClassId?: Record<string, ConcreteSyntax>;
  isDefault?: boolean;
  isOwner?: boolean; // owner/permission metadata from the API listing
  ownerEmail?: string; // creator/owner email; absent when the current user owns it
}

// Sirius Desktop interoperability types

export type SiriusSourceFormat = 'ecore' | 'xmi' | 'odesign' | 'aird' | 'project-zip';

export type SiriusTargetFormat = 'spatialdsl' | 'sirius-project';

export interface SiriusInteropWarning {
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  sourcePath?: string;
  sourceElementId?: string;
  spatialElementId?: string;
}

export interface SiriusCompatibilityReport {
  sourceFormat: SiriusSourceFormat;
  targetFormat: SiriusTargetFormat;
  supported: boolean;
  warnings: SiriusInteropWarning[];
  droppedFeatures: SiriusInteropWarning[];
  unresolvedReferences: SiriusInteropWarning[];
}

export interface SiriusImportOptions {
  importEcore: boolean;
  importXmi: boolean;
  importOdesign: boolean;
  importAird: boolean;
  failOnUnsupportedFeatures: boolean;
  preserveSiriusIds: boolean;
}

export interface SiriusExportOptions {
  includeEcore: boolean;
  includeXmi: boolean;
  includeOdesign: boolean;
  includeAird: boolean;
  includeSpatialDslSidecar: boolean;
  failOnUnsupportedFeatures: boolean;
}

export interface SiriusOdesignPreview {
  groupName?: string;
  viewpoints: Viewpoint[];
  report: SiriusCompatibilityReport;
}

export interface SiriusImportResult {
  viewpoints: Viewpoint[];
  report: SiriusCompatibilityReport;
}

export interface SiriusAirdDiagramPreview {
  name: string;
  modelId: string;
  viewpointId?: string;
  representationDescriptionId?: string;
  elements: DiagramElement[];
  sourceRepresentationId?: string;
}

export interface SiriusAirdPreview {
  diagrams: SiriusAirdDiagramPreview[];
  report: SiriusCompatibilityReport;
}

export interface SiriusAirdImportResult {
  diagrams: Diagram[];
  report: SiriusCompatibilityReport;
}

export interface SiriusExportResult {
  filename: string;
  content: string;
  report: SiriusCompatibilityReport;
}

export interface SiriusProjectExportResult {
  filename: string;
  /** Base64-encoded ZIP payload. */
  content: string;
  entries: string[];
  report: SiriusCompatibilityReport;
}

// Types for Model (instances of metamodel elements)

export interface ModelElement {
  id: string;
  name?: string;
  type?: string;
  modelElementId: string; // ID of the metaclass this element is an instance of
  style: Record<string, any>; // Values for attributes
  references: Record<string, string | string[] | null>; // References to other model elements (null for unset single refs)
  presentation?: ModelElementPresentation;
  /** Where the element is in the world. Only elements of placed classes have it. */
  placement?: ElementPlacement;
}

export interface Position3D {
  x: number;
  y: number;
  z: number;
}

export interface Size3D {
  /** Extent along the element's own X axis, in millimetres. */
  extentXMm: number;
  /** Extent along the element's own Y axis, in millimetres. */
  extentYMm: number;
  /** Vertical extent, in millimetres. */
  extentZMm: number;
}

/**
 * The placement of a model element: where it is in the world. The position
 * is the plan-view centre and the base elevation, in millimetres, Z up. The
 * rotation is about Z, in degrees. The layout of the element in a diagram is
 * in its presentation instead.
 */
export interface ElementPlacement {
  position?: Position3D;
  rotationZ?: number;
  size?: Size3D;
}

export interface ModelElementPresentation {
  position2D?: { x: number; y: number };
  size2D?: { width: number; height: number };
  appearance?: Record<string, any>;
  attachedToElementId?: string;
  attachmentSide?: 'top' | 'right' | 'bottom' | 'left';
  attachmentOffsetRatio?: number;
}

export interface Model {
  id: string;
  name: string;
  description?: string;
  metamodelId: string;
  elements: ModelElement[];
  connections?: ModelConnection[];
  conformsTo: string; // ID of the metamodel it conforms to
  isOwner?: boolean; // owner/permission metadata from the API listing
  ownerEmail?: string; // creator/owner email; absent when the current user owns it
}

export interface ModelConnection {
  id: string;
  sourceId: string;
  targetId: string;
  referenceId?: string;
  referenceName?: string;
  type?: string;
  attributes?: Record<string, any>;
  bendPoints2D?: Array<{ x: number; y: number }>;
}

// Types for Transformation System

export interface TransformationPattern {
  id: string;
  name: string;
  type: 'LHS' | 'RHS' | 'NAC';
  elements: PatternElement[];
  diagramId?: string; // Optional reference to diagram visualization
  globalExpression?: Expression | string; // Global expression for the pattern
  globalExpressionTarget?: string; // Target for the global expression (e.g., "elementName.attributeName")
}

export interface PatternElement {
  id: string;
  name: string;
  type: string; // ID of the metaclass this element is an instance of
  attributes?: Record<string, string | Expression>; // Values for attributes - now supporting expressions
  position?: { x: number; y: number }; // Position in the visualization
  references: Record<string, string | string[] | null>; // References to other pattern elements
  constraints?: string[]; // Additional constraints
}

export interface TransformationRule {
  id: string;
  name: string;
  description?: string;
  lhs: string; // ID of LHS pattern
  rhs: string; // ID of RHS pattern
  nacs: string[]; // IDs of NAC patterns
  conditions?: string[]; // Additional application conditions
  priority: number; // Execution priority
  enabled: boolean; // Whether the rule is enabled
  isOwner?: boolean; // owner/permission metadata from the API listing
  ownerEmail?: string; // creator/owner email; absent when the current user owns it
}

export interface TransformationExecution {
  id: string;
  name: string;
  ruleIds: string[];
  sourceModelId: string;
  targetModelId?: string;
  resultModelId?: string;
  inPlace: boolean;
  maxIterations: number;
  strategy: 'sequential' | 'priority' | 'interactive';
  status: 'created' | 'in_progress' | 'completed' | 'failed';
  stepResults?: TransformationStep[];
}

export interface TransformationStep {
  id: string;
  ruleId: string;
  timestamp: number;
  success: boolean;
  appliedElements: string[]; // Element IDs matched by the LHS pattern
  resultElements?: string[]; // Element IDs created/modified by the RHS pattern  
  diagramElements?: string[]; // Diagram element IDs affected by the transformation
}

export interface PatternMatch {
  patternId: string; // ID of the matched pattern
  matches: {[elementId: string]: string}; // Map from pattern element ID to model element ID
  valid: boolean; // Whether the match is valid
}

// Types for Diagram (visualization of model)

export interface DiagramElement {
  id: string;
  type: 'node' | 'edge';
  modelElementId: string; // References a ModelElement
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  sourceId?: string; // For edges
  targetId?: string; // For edges
  parentId?: string; // Parent diagram node for representation container mappings
  containerMappingId?: string; // Mapping that makes this node a visual container
  /** The placement of the model element the node shows, for placed classes. */
  placement?: ElementPlacement;
  style: Record<string, any>; // Visual styling - make it required
  referenceAttributes?: Record<string, any>; // Attributes for references (new)
  // Edge path [source placeholder, ...bend points, target placeholder]; the renderer
  // replaces both ends with points clipped to the node outlines.
  points?: Array<{x: number, y: number}>;
}

export interface Diagram {
  id: string;
  name: string;
  description?: string;
  modelId: string; // References a Model
  viewpointId?: string;
  representationDescriptionId?: string;
  elements: DiagramElement[];
  includedElementIds?: string[];
  // 3D-specific settings
  gridSettings?: {
    sizeX: number; // Grid size on X axis in mm
    sizeY: number; // Grid size on Y axis in mm
  };
  schemaVersion?: number;
  migrationWarnings?: string[];
  isOwner?: boolean; // owner/permission metadata from the API listing
  ownerEmail?: string; // creator/owner email; absent when the current user owns it
}

// Types for Code Generation

export type CodeGenerationPackedFormat = 'usdz' | 'glb';

export interface CodeGenerationTemplate {
  id: string;
  name: string;
  language: 'java' | 'python' | 'json' | 'xml' | 'plaintext';
  templateContent: string; // Handlebars template
  targetMetamodelId: string;
  outputPattern: string; // E.g., "{{name}}.java"
  /** Named values the template reads as {{settings.<name>}}. */
  settings?: Record<string, string>;
  /**
   * Also pack the rendered .usda layer, with every file it refers to, into
   * these formats; each becomes an extra output beside the layer.
   */
  packages?: CodeGenerationPackedFormat[];
}

export interface CodeGenerationProject {
  id: string;
  name: string;
  description?: string;
  targetMetamodelId: string;
  templates: CodeGenerationTemplate[];
  /** 3D assets bound to classes and elements; generation bundles the files they refer to. */
  assets?: AssetBindings;
  /** Files of the user, copied as they are into each generation. */
  files?: OwnFile[];
  createdAt: number;
  updatedAt: number;
  isExample?: boolean; // Flag to identify example projects
  isOwner?: boolean; // owner/permission metadata from the API listing
  ownerEmail?: string; // creator/owner email; absent when the current user owns it
}

export interface CodeGenerationResult {
  filename: string;
  /** The generated text, or for a packed file its bytes in base64. */
  content: string;
  kind?: 'text' | 'packed';
  /** For a packed file, the files it was built from, root layer first. */
  entries?: string[];
  /** A file of the user, not a generated one. */
  own?: true;
}

// Types for Validation Results

export interface ValidationIssue {
  severity: 'error' | 'warning' | 'info';
  message: string;
  elementId?: string; // ID of the problematic element
  relatedElementIds?: string[]; // Further elements involved, e.g. the other element of an overlapping pair
  location?: string; // Additional location info
  constraintId?: string; // ID of the OCL constraint that caused this issue
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

export interface SpatialQuickFixRequest {
  ruleId: string;
  elementId: string;
  relatedElementId?: string;
  moveElementId: string;
}

export interface SpatialQuickFixPreview {
  previewHash: string;
  ruleName: string;
  elementName: string;
  targetElementName?: string;
  before: Position3D;
  after: Position3D;
  clearedIssues: number;
}

export interface SpatialQuickFixApplied {
  modelId: string;
  elementId: string;
  placement: ElementPlacement;
}

// Types for OCL Validation Results

export interface OCLValidationContext {
  metamodel: Metamodel;
  contextClass: MetaClass;
  model?: Model;
  modelElement?: ModelElement;
}

export interface OCLValidationIssue extends ValidationIssue {
  constraintId: string; // ID of the OCL constraint that caused this issue
  expression: string;   // The OCL expression that failed
}

export interface OCLValidationResult {
  valid: boolean;
  issues: OCLValidationIssue[];
}

// Types for JavaScript Validation Results

export interface JSValidationContext extends OCLValidationContext {
  // JavaScript-specific context properties can be added here
}

export interface JSValidationIssue extends ValidationIssue {
  constraintId: string; // ID of the JS constraint that caused this issue
  expression: string;   // The JS expression that failed
}

export interface JSValidationResult {
  valid: boolean;
  issues: JSValidationIssue[];
}

// New interfaces for Expression system
export interface Expression {
  type: ExpressionType;
  value: any; // Actual value or reference
  operator?: ExpressionOperator;
  leftOperand?: Expression;
  rightOperand?: Expression | null;
  references?: ElementReference[];
  isNested?: boolean;
}

export enum ExpressionType {
  LITERAL = 'LITERAL',           // Direct value (5, "hello", etc.)
  REFERENCE = 'REFERENCE',       // Reference to another element's attribute
  OPERATION = 'OPERATION',       // Mathematical/logical operation
  COMPOUND = 'COMPOUND'          // AND/OR compound expression
}

export enum ExpressionOperator {
  // Mathematical operators
  ADD = 'ADD',                   // +
  SUBTRACT = 'SUBTRACT',         // -
  MULTIPLY = 'MULTIPLY',         // *
  DIVIDE = 'DIVIDE',             // /
  INCREMENT = 'INCREMENT',       // ++
  DECREMENT = 'DECREMENT',       // --
  
  // Comparison operators
  EQUALS = 'EQUALS',             // ==
  NOT_EQUALS = 'NOT_EQUALS',     // !=
  GREATER_THAN = 'GREATER_THAN', // >
  LESS_THAN = 'LESS_THAN',       // <
  GREATER_EQUALS = 'GREATER_EQUALS', // >=
  LESS_EQUALS = 'LESS_EQUALS',   // <=
  
  // Logical operators
  AND = 'AND',                   // &&
  OR = 'OR',                     // ||
  NOT = 'NOT'                    // !
}

export interface ElementReference {
  elementName: string;          // Name of the referenced element (e.g., "arc")
  attributeName: string;        // Name of the referenced attribute (e.g., "weight")
}
