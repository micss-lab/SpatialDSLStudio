# Code Generation Guide

This guide explains how to create code generation projects, manage templates, and produce downloadable outputs.

<br><br>


<p align="center">
  <img src="../../images/code_gen_interface.PNG" alt="Metamodel Design" width="800"/>
</p>

## Code generation fundamentals

Code generation is project-based.

A project contains:

- project metadata (name, description)
- target metamodel
- one or more templates

Each template contains:

- content type (`java`, `python`, `json`, `xml`, or `plaintext`)
- template content (Handlebars-style)
- output filename pattern

## Open the code generation workspace

You can open code generation in two ways:

- from navigation (standalone page)
- from a view card (`Generate Code`)

When opened from a view context, generation prioritizes that view's model context where applicable.

## Select or create a project

At the top of the page:

1. Select existing project from project selector.
2. Or create a new project.

For new projects provide:

- project name
- target metamodel
- optional description

## Import a project JSON

You can import a reusable code generation project without bundling it into the
application.

1. Open the Projects tab.
2. Click Import Project.
3. Select a `.json` file containing a code generation project.

The importer accepts:

- a single project object
- an array of project objects
- an object with a `projects` array

Imported projects are normal user projects. If an imported project or template ID
collides with an existing one, the importer keeps your existing project and
generates a new ID for the imported copy.

Importable Smart Warehouse examples are available under `examples/codegen-projects/`:

- `smart-warehouse-omniverse-project.json`: generates an Omniverse/OpenUSD scene script.
- `smart-warehouse-visual-components-project.json`: generates Visual Components setup, OPC UA, MAS config, and position files.
- `smart-warehouse-ar-project.json`: generates the warehouse as AR files for iPhone (`.usdz`) and Android (`.glb`); see [View the Warehouse in AR](view-in-ar.md).

## Add a behaviour controller

If a metamodel has behaviours, click **Add behaviour controller** at the top of
the page. Studio adds the configuration **Behaviour controller (Python)**, which
runs the state machines and Petri nets of a model. See
[Behaviours in generated code](behaviour-models.md#behaviours-in-generated-code).

## Add your own files

Each configuration has the tab **My Files** for code that you write yourself, in
any language. Studio copies these files, as they are, to each generation, each
download and each [run on Kaggle](run-your-own-code.md). A new generation does
not change them.

- **Upload files or a ZIP** adds files from your computer. A ZIP file keeps its
  folders. Studio asks before it replaces a file.
- **New file**, **Rename** and **Delete** change the list. A name can have
  folders, such as `lib/brain.py`.
- Studio saves a change a moment after you make it.

The files must be text. One file can have 1 MB, and all files together 5 MB and
200 files. If a file has the same name as a generated file, the generation stops
and tells you which one to rename.

Each member of the project can read the files. Do not put a password or a key in
them.

Use a template and not a file if the text must have values of the model.

## Manage templates in a project

Projects support multiple templates (tabbed editor inside project dialog).

Template fields:

- template name
- content type (Java, Python, JSON, XML, or Plain Text)
- output filename pattern (example: `{{name}}.java`)
- settings: named text values the template reads as `{{settings.<name>}}`,
  for example a `scale` of `0.01`
- packed files: also write a `.usdz` and/or a `.glb` from this template's
  output, which must be a `.usda` layer
- template content

Multiple template tabs let you generate multi-file outputs from one run.

### Packed files

A template whose output is an OpenUSD `.usda` layer can also write packed files
next to it:

- **`.usdz`** packs the layer with every file it refers to, directly or through
  other layers: the files generated in the same run first, then Studio's 3D
  model library (paths under `omniverse-assets/`). The layer comes first in the
  package, and every file is stored uncompressed on a 64-byte boundary.
- **`.glb`** converts the same scene to binary glTF. It reads boxes, spheres,
  cylinders and cones, display colours and `UsdPreviewSurface` materials, and
  stops with an error naming the part for any other shape.

Generation stops with a message naming the template and the file when a layer
refers to a file that neither the run nor the library provides. Browser
generation and pipeline runs use the same packer.

### 3D assets

A generator configuration can bind DSL classes, and single elements, to 3D
assets from Studio's model library, in the **3D assets (JSON)** field of its
configuration dialog. When it has bindings, generation:

- gives each element its asset in `{{sceneAsset}}`: a 3D model uploaded for the
  element, then the configuration's binding for the element, then a 3D model
  uploaded for its class, then the configuration's binding for the class
  (uploaded `.glb` files are converted to USD);
- adds every asset file the generated USD layers refer to under
  `omniverse-assets/`, plus `omniverse-assets/asset-manifest.json` with the
  bindings used, so **Download All** gives a bundle that opens on its own;
- lists in Generated Files the asset of every class, and of every element with
  an asset of its own, with where it came from;
- lists warnings in Generated Files: classes drawn as boxes because they have
  no asset, asset files that cannot be found, uploads that replace an asset
  with wheel joints, and model values that disagree with the asset, such as a
  robot's wheel radius.

Templates loop over `placedElementsByClassName` (elements with a 3D position,
by class) and can embed the bindings with `{{json assetManifest}}`. A template's
`settings` are available as `{{settings.<name>}}`. See
[Omniverse Code Generation](omniverse-code-generation.md) for the example
configuration.

## Use example templates and projects

The workspace provides:

- Example Templates tab
- preloaded example projects/templates

You can start from an example and adapt it to your metamodel.

## See what a configuration generates

Select a generator configuration in the dropdown, or click the eye button next
to it in the Configurations tab (example configurations are listed there too),
to open the Templates tab. It shows:

- the input model Generate Code will read, and how many files it will write
- one entry per template, named by the file it writes
- each template as written, with the parts read from the model highlighted,
  next to the file it writes from the input model
- the model values each template reads, grouped by the loop they sit in, with
  what each one reads in the input model
- an error mark on any template that fails with the input model; Generate Code
  leaves that template's file out

## Generate code

Generation flow:

1. Select a generator configuration.
2. Check its templates in the Templates tab.
3. Click Generate Code.
4. Review generated files in Generated Files tab.
5. Download one file or download all as ZIP.

The input model is chosen the same way for the Templates tab and for
generation:

- when the page was opened for a model, that model
- otherwise the first model of the target metamodel that a template names
- otherwise the first model of the target metamodel

## Run the generated code

In **Generated Files**, click **Run on Kaggle**. Studio runs the files in your
Kaggle account and plays the result in the 3D scene of the model. You can run
code in any language, with one command or with your own notebook. See
[Run Your Own Code](run-your-own-code.md).

## Template syntax and helpers

Templates support Handlebars-style expressions and helpers.

Common helper examples in UI:

- `capitalize`
- `lowercase`
- `camelCase`
- `snakeCase`
- `usdIdentifier` (portable OpenUSD prim identifier)
- `meters` / `halfMeters` (millimeter model values to metres)
- `javaString` (quoted, escaped Java string literal)
- `json` (a JSON value: strings become quoted, escaped JSON strings; missing values `null`)

The editor also includes autocompletion support for template authoring.

### Raw blocks

A raw block goes into the file as you wrote it. Use it for code that has its own
curly brackets, such as a Python f-string:

```text
{{{{raw}}}}
payload = f'{{"device": "{device_id}"}}'
{{{{/raw}}}}
```

Studio does not read expressions or helpers in a raw block. A tag that stands
alone on its line leaves no empty line in the file.

Multi-element contexts retain raw semantic reference IDs and also expose
`resolvedReferences`, whose target summaries include stable name/class data and
generated runtime identifiers. Smart Warehouse robots and conveyors receive
deterministic `Robot{n}` / `Conveyor{n}` OPC IDs, allowing separate templates to
generate consistent source, XML, and USD layers without hard-coded UUIDs.
The headless pipeline's generation engine exposes the same `resolvedReferences`
target summaries (`id`, `name`, `className`), so a template such as
`{{resolvedReferences.room.name}}` renders identically in the browser
and in pipeline runs. The browser-only runtime identifiers above are not
available there.

Both generators also expose the behaviours of a metamodel that imports the
Behaviour library. `behaviourNets` holds the state machines and Petri nets
that the owners use, as nets. An owner is an element of a class that extends
BehaviourOwner, and it has the ID of its net in `behaviourNetId`. Each link of
a transition, state or place that the library does not declare is a
parameter of it, in `params` by link name, for example `params.pickup`.
`behaviourCode` holds the same nets with names for generated code: a type
name for each net (`typeName`), a constant for each place and transition
(`constant`), the guard words and action words that the nets use, each with a
method name (`behaviourCode.guards`, `behaviourCode.actions`), and the class
of each parameter (`behaviourCode.parameters`). The words are in the order of
the enumerations that the import settings `guardWords` and `actionWords`
name. The Visual Components configuration uses them for its Java files.

`behaviourCode` also holds the behaviour rules as code. Each guard and action
has its rule as text and as Python and JavaScript, for example `condition`,
`python` and `javascript`. `behaviourCode.variables`, `behaviourCode.owners`
and `behaviourCode.resources` hold the variables, the owners with their start
values, and the shared tokens. `behaviourCode.problems` lists what the code
cannot do. `systemNet.net` holds the Petri net of all behaviours together, and
`systemNet.problems` says why there is no net. See
[Behaviours in generated code](behaviour-models.md#behaviours-in-generated-code).

`modelElements` lists the elements of the model as plain data, for code that
reads the whole model. Each entry has `id`, `name`, `class`, `superClasses`,
`attributes`, `links` (IDs by reference name), `position` and `size` in metres,
and `yaw` in degrees. Only values that the model stores are in `attributes`. For
example, `{{#each modelElements}}{{{json this}}}{{/each}}` writes each element as
JSON.

## Placement fields

Elements of classes with placement 2D or 3D get these template fields:

| Field | Meaning | 2D | 3D |
| --- | --- | --- | --- |
| `X`, `Y` | plan position of the centre, mm | yes | yes |
| `Z`, `BaseElevationMm` | base elevation, mm | always 0 | yes |
| `RZ` | rotation about Z, degrees | yes | yes |
| `Length`, `Width` | extents along the local X and Y axes, mm | yes | yes |
| `Height` | vertical extent, mm | always 0 | yes |
| `placement` | the stored placement: `position`, `size` (`extentXMm`, `extentYMm`, `extentZMm`) and `rotationZ` | yes | yes |

`Length`, `Width` and `Height` are `extentXMm`, `extentYMm` and `extentZMm` of
the placement size. The values come only from the placement of the model
element, not from the 2D layout. A 2D move in a layout view therefore does not
change the generated files.
Elements of classes with placement None get none of these fields. If a template
reads one of them on such an element, the value is empty, and Generated Files
shows a warning that names the template, the fields and the class. See
[Placement](metamodels.md#placement).

## Generated outputs

Generated Files tab provides:

- file list
- file content preview; for a packed file, the files it was built from
- single-file download
- bulk ZIP download

Packed files download as their original bytes, alone or inside the ZIP. When
the files include a `.glb` or `.usdz` scene, **View on phone** shows a 3D
preview and a QR code that opens the scene on a phone; see
[View the Warehouse in AR](view-in-ar.md#view-on-your-phone).

## Edit, delete, and share projects

Project-level operations include:

- edit project and templates
- delete project
- share project with other users (if permitted)

Sharing follows role/permission behavior defined for resource sharing.

## Common issues and fixes

### No output generated

Cause: project has no valid templates or no compatible models.

Fix: verify target metamodel and template list.

### Generation fails with model error

Cause: no model found for selected target metamodel.

Fix: create or select a model conforming to the target metamodel.

### Filename pattern problems

Cause: invalid or empty output pattern.

Fix: use a valid Handlebars pattern and include extension.

### Template variable not resolving

Cause: variable path does not exist in generation context.

Fix: inspect available context and adjust variable names.

### Unintended project overwrite behavior

Cause: editing existing project while expecting new copy.

Fix: create a new project when branching template sets.

## Recommended workflow

1. Finalize metamodel and model first.
2. Create small project with one template.
3. Generate and inspect output.
4. Add additional templates for multi-file generation.
5. Share project once stable.

## Relevant files

- `frontend/src/components/codegeneration/CodeGenerator.tsx`: Main code generation workspace UI.
- `frontend/src/services/codegeneration/codegeneration.service.ts`: Frontend code generation orchestration service.
- `frontend/src/services/codegeneration/codegen-generation-engine.service.ts`: Template execution and output assembly logic.
- `frontend/src/services/codegeneration/templateAutocomplete.service.ts`: Template editor completion helpers.
- `backend/src/routes/codegen.routes.ts`: Backend API endpoints for projects, templates, and generation operations.

## Related docs

- [Metamodels](metamodels.md)
- [Models](models.md)
- [Visual Components Code Generation](visual-components-code-generation.md)
- [Omniverse Code Generation](omniverse-code-generation.md)
- [End-to-End Walkthrough: Smart Warehouse to Isaac Sim on NVIDIA Brev](end-to-end-omniverse.md)
- [API Reference](../reference/api.md)
