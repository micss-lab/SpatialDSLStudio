# Phase 27 · View on phone

**Status** Implemented.

After generating an AR scene on the laptop, **View on phone** shows a 3D preview
and a QR code. The phone opens the scene through an expiring link, without
signing in, and places it in the room. Scope comes from Phase A2 of the AR and
game-engine plan; its `.glb` shipped in [Phase 26](phase-26-ar-package.md).

- [x] Add **View on phone** to the Generated Files tab when the files include a
  `.glb` or `.usdz`. The dialog shows a 3D preview with Google's model-viewer,
  a QR code, the link, and when it stops working.
- [x] Save the `.glb` and `.usdz` in Studio's file storage, outside the
  project so checkpoints neither copy nor restore them, and make a link that
  expires after one hour. Only a hash of the link's token is stored.
- [x] Serve the phone viewer page at `/ar/<token>`: the scene, an AR button,
  and nothing else of Studio. Phones load only the viewer, not the rest of the
  app, and need no sign-in. AR uses WebXR or Scene Viewer on Android and AR
  Quick Look on iPhone.
- [x] Accept only real `.glb` and `.usdz` files, at most one of each; only
  project members who can generate code can make a link.
- [x] Move Studio to three.js 0.183, which model-viewer needs. The type
  definitions stay at 0.182, the last that TypeScript 4.9 (fixed by Create
  React App) can read.
- [x] Test that a link expires, opens only its own scene, stays out of
  checkpoints, and is cleaned up, on PostgreSQL; that viewers cannot make one;
  and the dialog and phone page in the browser tests.
- [x] Add "View on your phone" to the
  [AR guide](../docs/user-guide/view-in-ar.md#view-on-your-phone).

Opening the link on an Android phone and an iPhone, and placing the scene in a
room, are manual checks on the live site.
