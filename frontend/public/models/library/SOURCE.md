# 3D model library, as glTF

These files are the 3D models of Studio's 3D model library
(`examples/omniverse-assets`) converted to `.glb` with Studio's USD to glTF
converter. The Smart Warehouse starter's 3D view draws its classes with them, so
the view shows the same models the generated scene uses.

Regenerate them from `examples/unity-warehouse` with:

```
../../backend/node_modules/.bin/ts-node --transpile-only --project ../../backend/tsconfig.json Tools/export_models.ts ../../frontend/public/models/library
```

- `f1tenth_amr.glb` is converted from `nvidia-f1tenth-amr`, which NVIDIA
  published under the MIT licence; see `LICENSE-f1tenth-amr` and
  `examples/omniverse-assets/nvidia-f1tenth-amr/SOURCE.md`.
- The other files are converted from `warehouse-kit`, which this project
  authored and dedicates to the public domain under CC0 1.0.
