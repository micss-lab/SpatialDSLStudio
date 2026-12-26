# Metamodels Guide

This guide explains how to create and maintain metamodels (your domain language definition) in the application.
A tutorial video demonstrating how to design a metamodel end-to-end can be found [here](../../videos/metamodel_creation.mkv). 

 <br><br>


<p align="center">
  <img src="../../images/metamodel_interface.PNG" alt="Metamodel Design" width="800"/>
</p>


## Before you start

You should be able to access the Metamodels page from the main navigation.

What you define in a metamodel becomes available later in:

- model creation
- view editors
- transformation rules
- code generation templates
- testing workflows

## Metamodel basics

A metamodel defines:

- classes (domain concepts)
- attributes (data fields)
- references (relationships between classes)
- constraints (validation rules)

## Create a metamodel

1. Open Metamodels.
2. Click Create Metamodel.
3. Enter a name.
4. Open the created metamodel in the visual editor.

The editor stores class positions on canvas and keeps structural details in the metamodel data.

## Import and export

Supported import formats:

- JSON
- Ecore (`.ecore`, EMF XMI)
- An Ecore set: more than one `.ecore` file, or a ZIP file that contains them

Supported export formats:

- JSON
- Ecore (`.ecore`, EMF XMI). If the metamodel imports a library, the export is a ZIP file with an Ecore set.

Typical flow:

1. Click Import on the Metamodels list panel.
2. Select one file, or select all the `.ecore` files of a set.
3. Confirm import.
4. Validate and adjust classes/references after import.

Ecore support is intended for common single-package EMF models. SpatialDSL Studio round-trips:

- classes, attributes, references, containment, cardinalities, supertypes, opposites
- enum classifiers and enum-typed attributes
- attribute defaults through `defaultValueLiteral`
- OCL constraints stored as Ecore annotations
- spatial rules stored as the `EPackage` annotation `spatialdsl/spatialRules` (class names resolved on import)
- the Placement setting of each class, stored as the `EClass` annotation `spatialdsl/placement`
- library imports, as an Ecore set (see [Import a library](#import-a-library))

Known lossy or unsupported areas (the full construct-by-construct table is in
[Sirius File Compatibility](../reference/sirius-file-compatibility.md#ecore-and-xmi-constructs)):

- reference attributes are not part of standard Ecore `EReference` and are dropped on Ecore export with a warning
- Studio imports one package of its own for each metamodel. If an Ecore set has more than one such package, Studio skips the others and their references, and tells you
- custom `EDataType` handling is limited
- metamodel layout and editor-specific presentation are not encoded in Ecore
- Sirius `.odesign` viewpoint specifications are not Ecore metamodels and are not imported/exported by this workflow

## Create and manage classes

Use the visual editor to add classes and edit their metadata.

Key class properties:

- name
- abstract flag
- Placement: None, 2D or 3D (see [Placement](#placement))
- supertypes (inheritance)

Practical guidance:

- keep class names unique and meaningful
- use abstract classes for shared behavior that should not be instantiated directly
- prefer clear inheritance over duplicated attributes

## Placement

The Placement setting tells if elements of a class have a place in the world.
Set it in the **Properties** tab of the class.

| Placement | Built-in fields | Where elements show |
| --- | --- | --- |
| None | none | 2D mode only |
| 2D | Position X, Position Y, Rotation about Z, Length X, Width Y | 2D mode, and 3D mode as flat items at Z = 0 |
| 3D | the 2D fields, plus Base elevation Z and Height Z | 2D mode and 3D mode |

Positions, lengths and the elevation are in millimetres. The rotation is in
degrees. Z points up.

The placement belongs to the model element, not to a view. Each element of a
placed class stores it in its `placement` field: `position` (`x`, `y`, `z`),
`size` (`extentXMm`, `extentYMm`, `extentZMm`) and `rotationZ`. Every view
that shows the element shows it at the same place. The 2D layout of an element
is a different value; see [Views](diagrams.md#switch-between-2d-and-3d).

- The built-in fields are listed below the selector with the mark "built in".
  You do not add them as attributes.
- If a class has no setting of its own, it takes the setting of its first
  supertype that has one. The selector shows "Inherited from a supertype".
  If no supertype has a setting, the placement is None.
- Spatial rules can name only classes with placement 2D or 3D. If a rule names
  the class, the editor does not let you set None.
- 3D notation in the **Notation** tab applies only to classes with placement 3D.
- Code generation gives the placement fields only to elements of placed
  classes. See [Code Generation](code-generation.md#placement-fields).
- JavaScript and OCL constraints read the placement as `self.placement`
  (`position`, `size`, `rotationZ`) on elements of placed classes only.

Metamodels from before this setting get it once, when the server is updated.
JSON and Ecore files from before this setting get it when you import them.
Checkpoints from before this setting give it when you restore or fork them.
Each class without a setting gets one by these steps:

1. 3D, if an element of the class or of a subclass has a 3D position.
2. Otherwise 3D, if a spatial rule names the class.
3. Otherwise 3D, if no model has elements of the class or of a subclass, and
   the class or a subclass has 3D notation.
4. Otherwise None.

Models from before the `placement` field kept the placement in the element
presentation (`position3D`, `size3D` with `widthMm`, `heightMm` and `depthMm`,
and `rotationZ`). The same three paths (the server update, imports, and
checkpoint restore or fork) move these values into the `placement` field of
elements of placed classes. Elements of classes with placement None lose them.

## Define attributes

Each class can have attributes with:

- name
- type: string, number, boolean, date, or a metamodel enum
- required flag
- default value
- many flag (multi-valued)

Attribute validation is enforced when model elements are validated against the metamodel.

## Define references

References connect source class to target class and include:

- reference name
- target class
- containment flag
- lower and upper cardinality
- opposite reference (for bidirectional consistency)
- allow self-reference (optional)

Cardinality matters in model validation:

- lower bound enforces required links
- upper bound enforces max number of linked targets

## Reference attributes

References can also carry their own attributes. Use reference attribute editing when you need data on the relation itself (not only on source/target nodes).

When exporting to Ecore, reference attributes are reported as dropped because Ecore references do not directly contain attribute slots.

## Concrete syntax and notation

Use the Notation tab to define how instances of a metaclass should appear by default.

Metaclass notation can include:

- 2D shape, fill, stroke, font, image, and default node size
- 3D model URL or uploaded `.glb` (**Upload GLB**), fallback shape/color, and
  default millimeter size
- reference edge style such as line color, width, dash pattern, and arrowhead

Views resolve appearance in this order:

1. instance-level override on the model element
2. active representation description notation override
3. viewpoint shared default
4. metaclass notation
5. built-in defaults

This keeps fallback notation centralized on the metamodel while allowing viewpoints and representation descriptions to specialize appearance for a specific modeling perspective.

A `.glb` uploaded for a model element or for its metaclass is the model that
generated scenes use too, so the 3D view and the generated scene show the same
model. A model URL, or a `.glb` uploaded in a viewpoint, changes the views only.
See [Omniverse Code Generation](omniverse-code-generation.md) for the order in
which generation picks an asset.

## Inheritance behavior

Inheritance can be used for both attributes and references. In model validation and editing flows, inherited members are treated as part of the effective class definition.
A class without its own Placement setting takes the setting of its supertypes.

## Library metamodels

Studio has built-in library metamodels. A library is read-only and has a version. A metamodel can import a library, and its own classes can then extend the library classes and refer to them.

Studio has one library now: **Behaviour** version 1 (`spatialdsl.behaviour`). It has these classes:

- `BehaviourOwner`: extend it to give a class of your language a behaviour.
- `Behaviour`, with `StateMachine` and `PetriNet`.
- `State` and `Transition` for a state machine.
- `Place`, `NetTransition` and `Arc` for a Petri net.

The **Behaviours** page can do the import, the supertypes and the word lists in one step. See [Behaviour Models](behaviour-models.md) for this setup, the rules, the checks, and a walkthrough of the Smart Home starter.

## Import a library

This example gives a `Lamp` class a state machine.

1. Open the metamodel and select the **Imports** tab in the side panel.
2. Click **Add import**. Studio shows each library with its version and a short description.
3. Select **Behaviour v1**. The library classes appear on the diagram in a frame with the title "Behaviour v1 (library, read-only)".
4. Add a class `Lamp`. In its **Supertypes** list, select `BehaviourOwner` under the heading "Behaviour v1 (library)".
5. Save the metamodel. `Lamp` now has the reference `behaviour` to a `StateMachine` or a `PetriNet`.

A library class has a dashed purple border and a "Behaviour v1" label. Click it to see its attributes and references. You cannot move, change or delete a library class, and you cannot start a reference at one. The frame first shows only the library classes that your classes use. Click its title, or turn on **Show all library classes on the diagram** in the Imports tab, to show all of them.

A reference of your own class can have a library class as its target. In a model editor, the palette and the property panel show the concrete library classes, for example `StateMachine` and `State`, next to your own classes. A representation description can show and create library classes like your own classes.

### Import settings

A library can declare settings. The Imports tab shows each declared setting as a field with its description. Behaviour v1 declares three settings:

- **Guard words**: the enumeration that lists the guard words of this language.
- **Action words**: the enumeration that lists the action words of this language.
- **Behaviour rules**: what the guard and action words mean, as JSON text. Change the rules on the **Behaviours** page, not here. See [Rules](behaviour-models.md#rules).

**Guard words** and **Action words** are lists of the enumerations of your metamodel. Add the enumeration first, then select it. Below the declared settings, you can add other settings as key and value pairs.

Model validation reads the `Guard` and `Action` of each transition against these enumerations. A word that is not a literal of the enumeration is an error on the transition. If transitions use words of a kind whose setting is empty, validation accepts any word of that kind and shows one warning for the model.

### Remove an import

Click **Remove import** in the Imports tab. Studio refuses to remove an import while it is in use, and it tells you why. An import is in use when one of these is true:

- One of your classes extends a library class.
- A reference of your classes has a library class as its target.
- A spatial rule names a library class.
- A model of this metamodel has elements of library classes.

The server refuses the same change when a client sends it.

### Libraries in JSON and Ecore files

The metamodel JSON file keeps only your own classes and the `imports`:

```json
"imports": [{ "library": "spatialdsl.behaviour", "version": 1, "settings": { "guardWords": "<enumeration ID>", "rules": "<rules as JSON text>" } }]
```

When Studio loads the metamodel, it adds the library classes after your own classes and marks each with `importedFrom`. If a metamodel imports a library or a version that Studio does not have, validation and import report an error.

The Ecore export writes each imported library as its own `EPackage` in its own file, for example `behaviour-v1.ecore`, with the library URI as `nsURI`. Your package refers to the library classes across files, the way EMF does: `eSuperTypes="behaviour-v1.ecore#//BehaviourOwner"` and `eType="ecore:EClass behaviour-v1.ecore#//StateMachine"`. The annotation `spatialdsl/imports` on your package keeps the import settings, with enumerations by name and the behaviour rules. The Sirius project export writes the same files in its `model` folder.

When you import an Ecore set, Studio finds a library by the `nsURI` of its package, by a cross-file reference, or by the `spatialdsl/imports` annotation. The metamodel then imports that library again. Studio uses its own copy of the library. If the uploaded library file has classes that Studio's copy does not have, Studio skips them and tells you.

## Constraints: OCL and JavaScript

Constraint editing is split by type:

- OCL Constraints tab
- JavaScript Constraints tab

### OCL constraints

Use for declarative model rules. Typical fields:

- name
- context class
- expression
- severity (error, warning, info)
- optional description

### JavaScript constraints

Use for procedural or advanced rule logic. The editor performs syntax checks and stores constraints as JavaScript-type constraints.

### Choosing between OCL and JavaScript

- choose OCL for readable domain rules and collection logic
- choose JavaScript for custom logic that is difficult to express in OCL

For OCL syntax examples, see [frontend/src/examples/ocl-examples.ts](../../frontend/src/examples/ocl-examples.ts).

### Spatial rules

The Constraints tab also holds the metamodel's **Spatial Rules**: declarative rules such as "no overlap",
"minimum clearance", or "within a zone" over placed instances of two metaclasses. They are evaluated with
the other constraints in browser validation and in the headless pipeline. See [Spatial Rules](spatial-rules.md).

## Validate a metamodel

Metamodel validation checks structural consistency, including:

- required metadata
- valid target classes for references
- opposite reference consistency
- bidirectional reference correctness

Validate regularly while editing to catch design issues before model creation.

## Update and delete behavior

- edits are persisted through API-backed services
- deleting classes/references/attributes immediately affects future model conformance
- deleting a metamodel can be blocked when dependent resources exist

## Sharing and access behavior

Depending on role and share permission:

- owners can fully manage their metamodels
- shared users may have viewer or editor-level access
- viewer-level users cannot perform editing operations

See [Roles and Sharing](roles-and-sharing.md) for user-facing access rules.

## Common mistakes and fixes

### Missing target class in reference

Cause: reference points to deleted or invalid class.

Fix: edit reference target or recreate the target class.

### Inconsistent opposite references

Cause: one direction set, reverse direction missing/wrong.

Fix: define matching opposite references on both sides.

### Overusing inheritance

Cause: deep trees that are hard to maintain.

Fix: keep inheritance shallow and explicit.

### Mixing OCL and JavaScript syntax

Cause: writing OCL syntax in JavaScript tab or vice versa.

Fix: move rule to correct constraint type tab.

## Recommended workflow

1. Create classes and inheritance.
2. Add attributes and references.
3. Define constraints.
4. Validate metamodel.
5. Configure viewpoints and representation descriptions if the language needs multiple modeling perspectives.
6. Create models that conform to it.

## Relevant files

- `frontend/src/components/metamodel/MetamodelManager.tsx`: Main metamodel list/create/import/export UI.
- `frontend/src/components/metamodel/VisualMetamodelEditor.tsx`: Visual editor for classes, references, and layout.
- `frontend/src/components/metamodel/OCLConstraintEditor.tsx`: OCL constraint authoring panel.
- `frontend/src/components/metamodel/SpatialRulesEditor.tsx`: Spatial rule list and dialog.
- `frontend/src/services/metamodel/metamodel.service.ts`: Frontend metamodel orchestration and state operations.
- `backend/src/routes/metamodel.routes.ts`: Backend API endpoints for metamodel CRUD and related actions.
- `shared/libraries/`: The built-in library metamodels and the code that adds them to a metamodel and removes them; `frontend/src/services/libraries/` is an identical copy.

## Related docs

- [Models](models.md)
- [Spatial Rules](spatial-rules.md)
- [Viewpoints and Representation Descriptions](viewpoints.md)
- [Sirius Desktop Compatibility](../reference/sirius-compatibility.md)
- [Roles and Sharing](roles-and-sharing.md)
- [Data Model](../reference/data-model.md)
