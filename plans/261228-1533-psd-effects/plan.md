# Effects on PSD files

Status: in progress

## Outcome
People open a PSD in Layerly, see animated effects playing in their place on the picture, and developers download those effects with everything needed to rebuild them in the game.

## Requirements
1. **Add.** Drop files on the open PSD, or pick them. One effect is one of:
   - an animated picture: WebP, GIF or APNG;
   - a sequence of PNG files, with a frame rate;
   - Spine: `.skel` / `.skel.bytes` / `.json`, `.atlas` / `.atlas.txt` and its page pictures (binary and JSON, premultiplied alpha or not, several pages);
   - any other file (for example `.unitypackage`), which is only kept for download and needs an animated picture as its preview.
   Missing pages or an unsupported Spine version are said in plain words before anything is saved.
2. **Place.** Move, scale (keeping proportions), rotate, opacity, normal or additive blending, speed, loop or once, start delay; for Spine also animation and skin. Position is in document pixels. An effect goes above or below any layer, or on top of everything. Hide, rename, duplicate, delete, undo and redo.
3. **Play.** Play / pause and restart for all effects. Playing is off while the page is hidden and never blocks panning, zooming, selecting or comments. A person who prefers reduced motion starts paused.
4. **Live.** Changes by one person show for others who have the PSD open, like comments do.
5. **Export.** One effect or all of them as a zip: the original files byte for byte, plus `effects.json` with document size, position, size, scale, rotation, opacity, blending, speed, loop, delay, animation, skin, the layer it lies above (name path) and drawing order. State units, origin and axis direction in the file.
6. **Rights.** Whoever may write the library (Admin, Boss, Lead, Art) adds and changes effects. Everybody, Dev included, sees, plays and exports. The server enforces it.
7. The folder card shows that a PSD has effects.

## Constraints
- Effects belong to the PSD, not to one version: a new version keeps them. If the layer an effect was tied to is gone, it goes on top and says so. The PSD bytes, versions, linked computers and "Save to PSD" are untouched.
- Files go through the existing blob storage (disk and S3), are counted as used by the clean-up of unused contents, and are part of the backup. Deleting a PSD deletes its effects.
- The migration only adds tables, so the previous app version still runs on the migrated database.
- Uploads are untrusted: check real types, limit sizes and counts, never serve them as a page or script, and make names in the zip safe.
- Spine Runtimes have their own licence, not MIT. Prefer npm dependencies over copying their code. If a copy cannot be avoided, keep it in its own folder with its licence, and stop and ask first. Mention the licence in the README. Load a runtime only when a PSD has a Spine effect.
- Spine 3.8 and 4.2 must both work, chosen by the version written in the file.
- Tests use effects made for this repository. No art from any game, no private names or paths.

## Non-goals
Running Unity particles in the browser, editing Spine animations, effects in design files, effects inside the PSD.

## Acceptance
- An effect of each kind plays in the right place, above and below a layer, and looks the same after a reload and for a second person.
- A Dev can export and gets the exact original bytes, and is refused when adding or changing.
- After a new PSD version the effects are still there.
- Twenty effects at once keep the viewer usable; report the measured frame rate.
- Lint, types, build, unit tests and the acceptance tests in the three browsers pass.

## Order
1. Storage, rules, API and export. 2. Animated pictures and sequences in the viewer. 3. Spine. 4. Tests, README, docs.
