# Phase 29 · Unity simulation

**Status** Implemented.

Unity becomes a third simulator beside Isaac Sim and the stand-in, on a Mac. It
builds the warehouse from `warehouse_layout.json`, is driven by the same robot
controller over the same OPC UA messages, and writes the same run recording.
Scope comes from Phase C of the AR and game-engine plan.

- [x] Unity project in `examples/unity-warehouse` (Unity 6.6), with one
  ready-made object per element kind: robot, rack, conveyor, charger, dock,
  output, walkway and drone.
- [x] Their looks come from the same 3D model files as Omniverse and AR,
  converted once with Studio's USD to glTF converter and imported with Unity's
  glTF importer, instead of Unity's pre-release USD importer.
- [x] A C# loader reads `warehouse_layout.json` and places every element,
  converting the model's Z-up axes to Unity's Y-up axes. The layout template
  now writes every element's heading and the walkways, so all 30 elements of
  the starter land where the generated USD layer puts them.
- [x] Connect to the controller with the OPC Foundation's .NET library
  (1.5.378, MIT licence). Each step writes every robot's `Location` and reads
  its `Target`, `State`, `HasProduct` and `BatteryLevel`.
  - The library sits in a small separate library, because Unity 6 loads its
    own older copies of libraries the OPC UA library needs.
  - It connects by IP address, because Unity's Mono runtime cannot connect a
    socket to a host name.
- [x] Move robots directly first, as the stand-in does, then as a rigid body
  and on two driven wheels, matching Isaac Sim's physics modes.
- [x] Show the controller's decisions: a product box on a carrying robot, a
  battery bar that turns blue while charging, and a camera that follows a
  robot (C key).
- [x] Write the same run recording, with the bundle fingerprint the twin loop
  checks when given the authored snapshot.
- [x] Play-mode tests: placement against the authored USD poses, the
  recording format and fingerprint, the three control modes, and a run with a
  stand-in controller. A backend test keeps the sample layout and snapshot in
  step with the generator.
- [x] Compare a 60-second Unity recording with a stand-in recording with the
  twin loop: same findings (none), both robots 83.5 to 83.9 m, positions within
  about 0.4 m sample by sample. The Unity recording also passes
  `npm run ar-replay` (usdchecker, RealityKit clips on both robots, glTF
  validator).
- [x] Document it in the [Unity guide](../docs/user-guide/unity-simulation.md)
  and `examples/unity-warehouse/README.md`.

In the rigid-body and wheel modes the robots stop at the conveyors after about
25 seconds. The controller sends each robot to the centre of a station, and the
generated physics layer makes the station solid, so no robot gets within the
1 m the controller counts as arrived. Isaac Sim's physics modes use the same
layer and controller.

Unity's tests need a Unity licence, so they run on a developer's machine, not
in CI.
