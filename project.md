# Downstream

Downstream should turn one or two photos into a compelling animated pixel sort in a few clicks. It should also let an artist decide precisely which pixels move, where they go, how they are ordered, and when the image comes apart and resolves. Everything from import to the finished video belongs in one local Windows app.

## Current build · Dev 0.9.1

The editor keeps the preview, playback and four inspector tabs in view. Change photos in the header and open the method gallery from **Sort**. Use **Selection → Pixels** to decide which pixels qualify and **Selection → Region & mask** to position the effect. Click the timing summary or a timeline event to open its controls. Navigation, scroll positions and expanded groups stay local to the editing session. Saved projects retain the existing format.

### Color selection

The five methods use the same pixel filter. **Balance colors** switches the brightness and saturation measurements to HSL. Classic and Gravity also apply a stable hue offset per strip, scaled by chroma, to break up already ordered bands. Hue ordering and the RGB target color distance stay unchanged. Saved variations store the setting separately.

**Show eligible pixels** shows the filter and mask. **Show changes** compares the rendered frame with the clean frame at the same time. Both guides are preview-only. **Saturated colors** is a soft region mask applied after sorting. **Stop at edges** keeps opacity at each destination during sorting, including antialiased edges.

### Advection

Open [Advection.downstream](examples/Advection.downstream) for four variations with built-in images. Distortion sets travel distance, Turbulence stirs the image, Viscosity keeps neighboring colors together, and Detail controls the size of the curls. Shuffle changes the seed.

A worker measures tone, color and opacity on a grid up to 320 pixels on its long side. It builds two velocity fields per image and a full-resolution selection map. WebGL 2 traces each output position back through the changing currents using 28 midpoint steps. It samples the source image directly so seeking to the same time reproduces the same frame without accumulating blur. Stretched regions use extra samples to limit aliasing. Very fine filaments can flicker.

One photo distorts in place by default. With two, both photos follow the same moving coordinates and the incoming colors spread along the folds. A separate forward clock keeps currents turning during recovery and independent linger. Stop at edges anchors the original opacity. Sort through carries opacity with the pigment.

### Transparent images

**Sort → Transparency** appears when A or an active B has transparency. New edits use **Sort through** so streaks can extend into clear areas. **Stop at edges** keeps clear areas out of the sort. Older projects and variations open with that setting. The eligibility guide and percentages cover visible pixels only.

### Export

**Export → Format → GIF** renders an infinitely repeating loop through the local FFmpeg encoder. The default is 640 px on the long side at 20 fps. The encoder builds a palette per frame so a second photo can introduce new colors. GIF keeps odd dimensions. GIF and video settings are independent.

**Preserve transparency** follows source opacity through sorting and motion. Pixels below 50% opacity become transparent in the final GIF. Each transparent GIF frame clears before the next one displays, including after an opaque hold. The preview and video exports keep the dark background.

### Classic

Classic has a separate **Stagger seed** section below Follow contours. Shuffle changes both the individual delays and the smooth wave used by Follow contours. Seed 0 keeps the original timing for older projects. Changing this seed leaves the sort order, streak lengths and glitch settings intact.

### Gravity

Single photos start in place across the editor. Choose **Timing → Movement → Down** for the conveyor. Existing projects retain their movement settings.

Open [Gravity.downstream](examples/Gravity.downstream) and use **Render preview**. Restore variations from **Project** to compare Settle, Erode, Flow, Attract, two attraction points, a moving point, a two-photo rebuild and Original. The four new behaviors use a forward-moving clock. During the rebuild, a staggered boundary restores portions of each path while the remaining pixels continue to move. Two images settle independently and exchange colors in bands. Original preserves the earlier sort and release.

These are deterministic pixel sorts. Flow uses curved lanes shaped by the photo's brightness distribution. Attract orders pixels along radial paths, with each pixel assigned to the closer point when two points are active. Moving the point requires rebuilding those paths for each frame. Use the cache to review motion at speed.

### Reconstruction

Open [Color migration.downstream](<examples/Color migration.downstream>) in **Project → Open project**. Click **Render preview** to play the six-second loop. Use **Color → Original** to compare with the previous blend. The sample includes Migration, Original, Sharp exchange and Horizontal wash. [Reconstruction.downstream](examples/Reconstruction.downstream) retains the original colors. [Three methods.downstream](<examples/Three methods.downstream>) also includes Gravity and Crystallization.

Reconstruction matches the outgoing and incoming pixels once per leg using brightness, color, local contrast and distance. The matches move along both axes. Bright and dark pixels sort into strands along the chosen direction while the incoming colors take over. Each frame packs the pairs into the available spaces. This preserves the pixel count, though nearby paths can exchange places. Matching uses image features and can split a subject across several similar regions.

Migration spreads color through neighboring strands. A fixed pattern follows sort width and direction, and the distance between matched pixels influences timing. Longer trips favor an earlier, shorter exchange. Color spread staggers arrivals and Color blending controls their softness. Zero blending switches directly between the two matched colors. These controls work in the shader, so they leave the movement maps intact. Edits saved before 0.6.1 use Original when reopened.

The live preview fits within 960 px. The optional playback cache stores both legs in memory at about 24 fps and reuses the clean holds. It scales the stored frames to fit 160 MiB. Export builds new maps for the requested size. Older projects keep their images and timing. Old match sizes map to Locality. The previous Resemblance control has no equivalent. Use the 0.5.1 backup to reproduce the old look.

### Earlier methods

**Follow contours** bends downward sorting paths along local brightness changes. Open [Contours.downstream](examples/Contours.downstream) in **Project → Open project**. Compare the straight, edge-protected and curved variations at the same frame. A fourth variation shows Streak range, and the fifth is a downward two-image loop.

**Order & length** offers a smoother range of lengths in place of random shortening and gaps. Projects with active 0.3 spacing settings keep their values under **Legacy spacing**. Use Clear to remove them and Undo to restore them.

Phase 2 is complete. The main timing controls from Phase 3, the incoming-edge experiment from Phase 4 and local projects and variations from Phase 5 are available. Open [Incoming edges.downstream](<examples/Incoming edges.downstream>) from **Project → Open project** and restore its variations at the same point in the loop. [README.md](README.md) describes the controls.

**Next experiment** is Fracture. Test whether wide ribbons can split into fine strands and regroup during a transition. Keep one stable pattern per animation, preserve literal 1 px sorting and compare with Classic and Follow contours before adding controls.

## The experience to protect

- The photo fills the available space at its own aspect ratio. A recognizable part of the image should usually survive beside the streaks. The starting look uses the image's colors.
- A single photo loops back to itself. A pair runs A → B → A. Classic and Crystallization bring the next image in from above. Gravity can collapse and rebuild in place or move both images down. Reconstruction moves paired pixels to their destination while sorting them into strands.
- **Distortion** is the one-slider idea we chose as option C. At the low end a few short strands disturb a recognizable image. In the middle, features pull into long groups. At the high end almost the entire image can turn into streaks. Manual width, length, selection and timing choices stay under the artist's control.
- Classic stays available as a reference. Every new method should respond to image content. Compare it against Classic with the same inputs, frame time, width and motion curve before promoting it.
- Keep the interface gray with saturated orange, purple, blue and blue-green accents. Keep labels short. Show the image, transport, essential sort controls and timing first. Reveal specialist controls where they apply. Explain an empty selection and give a direct way to inspect it.
- A visible slider should produce a visible result. Keep Peak, hold-to-compare, eligibility preview, 1:1 inspection, reset and undo available. Keep the earlier glitch effects under **Experimental**, off by default.

## Roadmap

Checked items are working features. Open items include prototypes to evaluate, not promises that every experiment will become a permanent control.

### 0 · Preserve

- [x] Keep the prior app on port 8768 and develop in the separate `Downstream Dev` checkout on `codex/dev`, port 8769.
- [x] Archive the recovered early source, the pre-redesign app and the working Dev app. Verify the contents and record SHA-256 checksums. Keep checkpoints before large changes.
- [x] Preserve the early preview and sample videos in the parent project's `artifacts` folder. Keep the original, previous and Classic comparisons in the Phase 1 archive.

### 1 · Recover

- [x] Restore the original composition and downward movement. Use Soft, Classic and Strong, with distortion, length, width and stagger on the main panel.
- [x] Make width literal in the preview and export. At 1 px, sort and stagger each column independently. The earlier prototype staggered five columns together. The corrected baseline is `f942ceb`.
- [x] Fit portrait and landscape images, separate clean holds from travel, support two image drops, editable easing, 1:1, Peak, Compare, eligible pixels, sorting history and per-control reset.
- [x] Keep masks, animated events, original-size MP4, WebM, looping GIF and preview PNG. Render every frame at a deterministic time.

### 2 · Direct the sort

- [x] Add a progressive mode for the Distortion slider. Grow coverage and streak extent and release softer boundaries as strength rises. Preserve the exact-width Classic response.
- [x] Stop runs at image edges before sorting. Keep the existing Edges region for applying the finished effect to outlines.
- [x] Pick a color on the original image and expand or narrow its tolerance. Combine color, saturation, brightness and transparency restrictions. Preview what qualifies on A and B.
- [x] Keep selection separate from order. Support ascending and descending brightness, hue and saturation, with stable ties.
- [x] Try alternative spacing, varied run lengths, mirrored order and controlled randomness. Favor repeatable results across scrubbing and export.

### 3 · Direct the animation

- [x] Separate the movement curve from the distortion envelope. Let streaks build, linger and release while the photos keep moving. Keep a linked option for Classic.
- [x] Let the artist place the strongest moment and see the result on the timeline. Preserve clean endpoints and editable Bézier travel.
- [x] Allow a single photo to distort in place, with no conveyor movement. Use Delay movement to break the image apart before travel.
- [ ] Animate growth, release and spacing across individual streaks. Later, let the artist keyframe important parameters directly without an external video editor.

### 4 · Compare creative methods individually

| Experiment | Visual target |
| --- | --- |
| Contour sorting · available | Follow contours steers vertical paths sideways by up to one pixel per row. Evaluate across-contour paths and fully horizontal turns separately. |
| Advection · available | Trace moving currents through the original photo. Let colors curl, fold and carry the next image into view. |
| Fracture | Start with coherent wide ribbons, split those same ribbons into finer strands and regroup as the incoming image resolves. Keep a stable pattern between frames. |
| Gravity · available | Settle, Erode, Flow and Attract apply gravity to layers, edges, curved streams and radial paths. Original preserves the earlier behavior. |
| Crystallization · available | Grow faceted regions from image detail. Sort each region's colors into faces and growth rings. |
| Reconstruction · available | Match pixels between photos and animate their paths. Adjust Stretch, Sort width, Cohesion, Locality and Direction. |
| Progressive neighborhood sorting | Actually exchange nearby pixels in deterministic steps and watch small groups coalesce into ordered bands. This is a separate experiment from the one-slider progressive response. |
| Image-guided transitions · available | **Selection → Pixels → Protect edges → Detect edges in → Other image** splits A's streaks at B's outlines and swaps guides on the return trip. Try a forest breaking into the shape of a skyline. |
| Clumping and liquefaction | Let neighboring columns gather, split and merge in response to the photo. |
| Residue and signal loss | Let a few outgoing details linger, or temporarily lose fine detail. Resolve fully before the clean hold. |

Try straight, diagonal, radial, spiral, least-change and hand-drawn paths as ways to choose which pixels are neighbors before sorting. Evaluate each on a portrait, landscape and textured image. Retain the ones that yield distinct, controllable movement.

### 5 · Precision and recovery

- [x] Paint or erase a region, invert it, undo a stroke and optionally let the mask travel with the photo. Keep focus, shadows, highlights and edge regions.
- [x] Save and open a self-contained local project including source images, settings, timing, seed, curves, masks and events. Validate files before replacing a live edit.
- [x] Save named variations and restore them without reimporting photos. Preserve one version before trying another.
- [ ] Refine mask edges, support drawn paths with handles and tune per-parameter animation. Explore separate edits for each leg of a pair.

### 6 · Performance and quality

- [x] Use WebGL 2 for rendering, workers for sort maps, and a local hash-checked FFmpeg encoder. No external editor or hosted service is required.
- [x] Render a cached Gravity or Reconstruction loop for continuous playback and scrubbing. Clear cached frames when the image, mask or settings change.
- [ ] Profile the sort and export separately on large images. Evaluate GPU sorting only where it improves measured performance. Preserve responsiveness during rapid changes.
- [ ] Compare full-size and preview output across fine detail, transparent boundaries, very dark or bright photos and different aspect ratios. Investigate a higher resolution inspection mode for large source images.

## Verification for Dev 0.8

- Checked the four tabs, keyboard navigation, remembered panel positions, the method gallery, drawing masks, moving points and jumping to a timeline event. At 1366 × 768 the initial Sort controls fit without scrolling. At 320 × 670 the preview and tabs stay visible while the panel scrolls.
- Compared the built-in pair at 2.56 seconds. The 1 px and 9 px Classic frames matched the earlier reference pixels exactly. Saved and reopened a project with a painted region, a custom curve, a variation and a scheduled effect. Tested playback caching, 12 overlapping events and decoding of a 12-frame MP4 and a 10-frame GIF.
- The optional Chrome check is in `tests/inspector.browser.cjs`. The main suite still runs without browser dependencies.

## Verification for Dev 0.7

- Checked the four new behaviors in all four directions where applicable. Tested unique pixel addresses, protected areas, zero distortion, exact clean endpoints, distinct collapse and rebuild frames, moving centers, independent timing and project migration.
- Compared Original with seven pre-change frames. All matched exactly. Checked all eight variations at 960 × 640 and 24 fps against 57 decoded video frames. The comparison uses the built-in landscape samples.
- Tested point placement, keyboard controls, undo and redo, playback caching, cancellation, switching between one and two photos, and the narrow layout. High-resolution moving-point performance on personal photos remains unmeasured.

## Verification for Dev 0.6.1

- The two 60 fps sample exports use identical motion. Across the 2.5-second sunset transition, the frame-average red minus blue value moved from 10% to 90% of its total change in 1.40 s with Migration and 0.38 s with Original. The return took 1.42 s and 0.43 s respectively. These timings describe this sample only.
- Checked the browser renderer with black and white inputs in four directions. Zero blending produced only black or white across the sampled live frames. Checked undo, redo, independent timing, cached playback, scrubbing, project round trips and both clean endpoints.
- Compared 22 decoded MP4 frames against the live preview. Checked that Original matched ten reference frames from 0.6.0 exactly.

## Verification for Dev 0.6

- Tracked a white disk across 121 positions. All 441 white pixels crossed the center strip, with unique addresses throughout. Verified that the last frame places each pair at its destination. Repeated the crossing in the browser with antialiased input and checked both directions.
- Checked worker and live maps, all five controls, both timing modes, transparent pixels, selection, identical inputs, scrubbing and project migration. Verified cancellation, replay, automatic invalidation and full-resolution frame matching for an unscaled cache.
- Exported the short vertical strands variation at 960 × 640 and 60 fps with the cache enabled. Compared 22 decoded frames against the live preview. Also verified all 24 frames and dimensions of a 1120 × 700 original-size MP4. These checks use generated images. Visual testing on personal photos remains open.

## Verification for Dev 0.5.1

- Checked both directions of the in-place color change with linked and independent timing. Sampled pixel channels stayed between their peak and destination values and moved toward the destination through the color phase. Checked Compare, paint masks, an empty selection, tile matching, portrait input and scrubbing.
- Rendered a six-second, 60 fps MP4 and compared 22 decoded frames with the preview, including both holds and both color changes.

## Verification for Dev 0.5

- Compared the two previous Classic reference frames at 1 px and 9 px. Both matched byte for byte. Reopened the 0.3 and 0.4 example formats and checked that the new example's saved variations reproduce their preview frames.
- Verified that all three completed sorts use each source address exactly once, including protected pixels. Checked intermediate Gravity and Reconstruction frames for color preservation and repeatable scrubbing.
- Rendered 24 fps MP4s of all three variations at 960 × 640. Compared decoded frames to the preview with the selection guide excluded. Also exported a one-second, 6000 × 4000 Reconstruction loop and verified the encoded dimensions. These checks use generated samples and test images. Visual evaluation with personal photos remains open.

## Verification for Dev 0.4

- Classic matched the previous 1 px and 9 px frames byte for byte. Full-strength in-place sorts at peak with zero stagger preserved the source color counts on a landscape and a portrait fixture.
- Tested curved paths for missing or duplicate pixels, hard restarts, transparent holes and other-image edge boundaries. Checked that the 0.3 example opens and that clearing its old spacing can be undone.
- Decoded a six-second, 24 fps two-image MP4 at both clean holds and both transitions. A separate 6000 × 4000 in-place contour export completed and restored the preview. Further evaluation on real photos remains open.

## Verification for Dev 0.3

- Both built-in images, the same time of 2.56 s, widths 1 and 9 px. Classic PNG frames matched the prior build byte for byte.
- The six-second example MP4 matched the two guided preview frames more closely than the same-image edge variant. Decoded both holds and both transitions. A separate 1920 × 480 export preserved 1 px and 3 px timing bands. A 6000 × 4000 in-place export completed and restored the selection preview.
- Tested mask, event, curve, source and variation recovery. A truncated file and a file with an unreadable image left the current edit intact.
- Further testing with real portraits and large detailed photos remains open. Preview scaling can change fine edge and color selections.

## How to judge a change

1. Use the same photo and time to compare the old and new output. The two built-in samples at 2.56 s in the 8 s loop are a repeatable reference. Check subtle, medium and extreme values.
2. Check A → A and both legs of A → B → A. Scrub forward and backward to the same time. Verify clean starts, holds and loop endpoints. Confirm that 1 px remains one rendered column.
3. Check empty selections, masks, undo, resetting, narrow windows, rapid slider drags and immediate saves. Guides must stay out of exported files.
4. Run `npm run check` and `npm test`. Exercise the browser renderer and decode a real export. Keep a restorable local checkpoint including the verified encoder. If a connection is blocked, ask the user to check their firewall before trying anything else.

## References from the design discussion

- [Kim Asendorf's ASDFPixelSort](https://github.com/kimasendorf/ASDFPixelSort) and [Satyarth's pixelsort](https://github.com/satyarth/pixelsort) inspired threshold boundaries and the separation of run detection from sort order.
- [Pixel Sorter 4](https://pixelsorter.studio/support/docs/pixelsorter4) informed the small default control set and independent strip growth.
- [Madphase's illustrated guide](https://madphase.app/blog/how-to-pixel-sort-in-madphase/) informed paths, contour experiments and animation.
- [Jeff Thompson's experiments](https://github.com/jeffThompson/PixelSorting) and [PixelDrifter](https://www.wired.com/2014/08/this-glitch-art-is-made-of-pixels-powered-by-their-own-ai/) inspired local exchanges and image-dependent movement.

These are reading references. The app has no runtime dependency on them. See [README.md](README.md) for the current controls and export limits.
