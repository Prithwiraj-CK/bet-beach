# Game assets

Sources and licences for the assets included in this repository.

## Characters and animation

| In-game asset | Source and licence |
| --- | --- |
| Player avatars (`player-base`, `player-woman`) | [Man Base Mesh](https://grab3d.com/models/characters/man-base-character/) and [Woman Base Mesh](https://grab3d.com/models/characters/woman-base-character/) rigged GLBs by Grab3D, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Grab3D discloses an AI-assisted source mesh and textures. AFTERLIFE reduces geometry and texture resolution, maps the joints to its humanoid rig, and bakes skin, hair, top and shorts colour regions. |
| Saved-character costume (`player-riya`) | The Grab3D Woman Base Mesh above (CC0) with original AFTERLIFE costume, hair and jewellery. Kept so accounts that already use it still load. |
| Lagoon Bar staff (`bartender-woman`, `bartender-anime`) | By **lawlietrecluze**, **CC BY 4.0** (from the embedded metadata of the supplied files): [Anime Girl Hot Outfit \| Stylized 3D Character](https://sketchfab.com/3d-models/anime-girl-hot-outfit-stylized-3d-character-b5cf9d2950f946ab867584f0c3e7cf79) and [Stylized Women Full Body - T pose](https://sketchfab.com/3d-models/stylized-women-full-body-t-pose-7100adc9b611495b9a56894cb253458c). The source pages returned HTTP 403 during integration. Modified: tile seams welded, simplified to two detail levels, fitted 17-bone rig, normalised height, textures at most 1024 px. Public credits: `client/public/avatars/bartenders/credits.html`. |
| Idle, walk, sprint, sit, dance and jump phases | Quaternius Universal Animation Library Standard, CC0 1.0. Selected tracks are converted to the game's controls. [Author's asset page](https://quaternius.com/packs/universalanimationlibrary.html). |
| Wave, clap, handshake, high-five, hug, hand-holding and other gestures | Original AFTERLIFE motion. |
| Blow kiss | Original AFTERLIFE bone animation based on the gesture in the [MotionSmith preview](https://cosindra.ai/motionsmith/motions/blow-kiss). |
| Draco and Basis Universal decoders | Files from the Three.js 0.181.2 package, Apache 2.0; licences are next to the files. [Draco](https://github.com/google/draco/tree/1.5.7), [Basis Universal](https://github.com/BinomialLLC/basis_universal). |

## Resort

| In-game asset | Source and licence |
| --- | --- |
| Resort geometry, furniture, signs and surface patterns | Original AFTERLIFE parametric meshes (`resortDesign.ts`, batched in `SolResort.tsx`). Timber grain, limestone pattern, contact shadows and sign atlases are generated locally. |
| Lagoon Bar | Original three.js geometry (`lagoonBarDesign.ts`, `lagoonBarGeometry.ts`); marble, wood grain and signage are seeded canvas textures. |
| Surface finishes and wood | [Wood051](https://ambientcg.com/view?id=Wood051) from ambientCG, CC0 (`scenery/wood-*.webp`). Stone grain derives from [Concrete Layers 02](https://polyhaven.com/a/concrete_layers_02), Poly Haven, CC0. Tile layout, linen weave and pool mosaic are original. Hashes: `client/public/resort/surfaces/manifest.json`. |
| Roof tiles and column stone | [Clay Roof Tiles 02](https://polyhaven.com/a/clay_roof_tiles_02) and [White Plaster 02](https://polyhaven.com/a/white_plaster_02), Poly Haven, CC0 1.0. |
| Ground shading | Original, baked in Blender from the resort's shapes. |
| Royal palms | [Realistic HD Royal palm (3/25)](https://sketchfab.com/3d-models/realistic-hd-royal-palm-325-3113aadb615e432f934ec5d3407d11ce) by [PlantCatalog](https://sketchfab.com/PlantCatalog), CC BY 4.0. Leaves thinned and redrawn, colour baked into vertices, trunk simplified and narrowed at the root, near and far versions. |
| Date palms | [Realistic HD Canary Island date palm (31/40)](https://sketchfab.com/3d-models/realistic-hd-canary-island-date-palm-3140-622ffb9dc2904166a1b6f58de6cee854) by [PlantCatalog](https://sketchfab.com/PlantCatalog), CC BY 4.0. Same processing. |
| Shrubs and ground plants | [Shrub 02](https://polyhaven.com/a/shrub_02) and [Shrub 03](https://polyhaven.com/a/shrub_03), Poly Haven, CC0 1.0. Thinned, textures resized. |
| Limestone paving and pool edge | [Marble 01](https://polyhaven.com/a/marble_01) by Rob Tuytel, Poly Haven, CC0 1.0. Joints, bevels, occlusion and per-slab tone added. |
| Teak pool decks | [Weathered Brown Planks](https://polyhaven.com/a/weathered_brown_planks) by Dimitrios Savva and Rico Cilliers, Poly Haven, CC0 1.0. Warmed toward teak. |
| Pool tile, roof underside and sand | [Tiles132A](https://ambientcg.com/view?id=Tiles132A), [WoodFloor064](https://ambientcg.com/view?id=WoodFloor064) and [Ground054](https://ambientcg.com/view?id=Ground054), ambientCG, CC0 1.0. |
| Planting and lanterns | [Fern 02](https://polyhaven.com/a/fern_02), [Anthurium Botany 01](https://polyhaven.com/a/anthurium_botany_01), [Calathea Orbifolia 01](https://polyhaven.com/a/calathea_orbifolia_01), [Potted Plant 04](https://polyhaven.com/a/potted_plant_04), [Weed Plant 02](https://polyhaven.com/a/weed_plant_02) and [Wooden Lantern 01](https://polyhaven.com/a/wooden_lantern_01), Poly Haven, CC0 1.0. Textures resized. |
| Daylight sky | [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) by Greg Zaal and Jarod Guest, Poly Haven, CC0. Resized to 768 × 384 HDR. |

## Sketchfab props

Downloaded from the creators' official Sketchfab download dialogs:

- [Wooden Lounge Chair Beach Sun Lounger](https://sketchfab.com/3d-models/wooden-lounge-chair-beach-sun-lounger-f52ef3528230465cb28c640b1ee28de0), **Mickey-SaN**, CC BY 4.0.
- [Beach table](https://sketchfab.com/3d-models/beach-table-e559392994e04527b3f5ee35a8c3c418), **Jayson Stauffer**, CC BY 4.0. Table and parasol parts used.
- [Garden Urn](https://sketchfab.com/3d-models/garden-urn-c0c7f5fa24704a23b0f3cbdd689b8176), **Lyskilde (longtail)**, CC BY 4.0.
- [CC0 - Pool Ladder 3](https://sketchfab.com/3d-models/cc0-pool-ladder-3-43cbe4e6e68140e1ad202cf8a3e53650), **plaggy**. The title says CC0; the licence field says CC BY 4.0, so attribution is kept.

Modifications: coordinates and scale normalised, furniture grounded, simplified distance meshes, maps resized to at most 512 px WebP. Hashes and changes: `client/public/resort/cc/manifest.json`. In-game credits: `/resort/cc/credits.html`.

## Sound

| In-game sound | Source |
| --- | --- |
| Footsteps | [Footsteps on concrete by NachtmahrTV](https://freesound.org/people/NachtmahrTV/sounds/553226/), CC0 |
| Water ambience | [Fountain by Sandermotions](https://freesound.org/people/Sandermotions/sounds/275593/), CC0 |
| Bartender voice lines | AI-generated speech (ElevenLabs, stock voice "Sarah"), made for this game; no cloned voice. See `client/src/audio/residents/lagoon/manifest.json`. |
| Partner dance and "resort mix" music | Original synthesised loop, made for this repository. |

## Not included

An earlier bar model under the Sketchfab Standard licence is not part of this repository and the game does not use it.

Two animation clips (the bartender's "Standing Lotus" pose) and one dance track supplied by the project owner are also left out. The pose is unavailable without them, and the original loop above replaces the track.
