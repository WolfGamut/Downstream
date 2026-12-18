# Downstream Beta 0.9.1

Turn one or two images into a looping pixel sort animation. Choose how the pixels move, paint a mask to isolate part of the image, then save an MP4, WebM, GIF or still frame. Editing and rendering happen on your PC.

**[Download Downstream for Windows x64](https://github.com/WolfGamut/Downstream/releases/download/v0.9.1-beta/Downstream-Beta-0.9.1-Windows-x64.zip)** · [Release notes and SHA-256](https://github.com/WolfGamut/Downstream/releases/tag/v0.9.1-beta)

1. Extract the whole ZIP to a writable folder and double-click **Downstream.exe**. Node.js is included.
2. Use the built-in samples or choose your own images. For animation exports, approve the optional FFmpeg download or follow the manual instructions in the included Guide.md.
3. Save your project before closing the tab. Double-click the orange tray icon to reopen Downstream. Right-click it and choose **Quit Downstream** to stop the local server.

The portable app needs a WebGL 2 browser. Its launcher is unsigned, so Windows may display a warning. The instructions below use paths relative to the source checkout. In the portable ZIP, the tools folder is inside `app`.

## Run from source

Open **Start Downstream Dev.cmd** on Windows. The address is [127.0.0.1 on port 8769](http://127.0.0.1:8769/). Keep the server window open while editing or exporting. If a connection is blocked, check the firewall.

The app runs locally with Node.js and a browser supporting WebGL 2. No package installation is needed. Use **Project → Save project** before reloading or closing the page. The browser keeps unsaved edits in memory. See [project.md](project.md) for the roadmap.

## Windows tray build

The portable ZIP bundles Node.js and its full license. Extract the whole ZIP to a writable folder, then launch **Downstream.exe**. The portable editor runs on this PC at [127.0.0.1 on port 8770](http://127.0.0.1:8770/), separately from Dev. Closing a browser tab leaves the tray server running. Save your project before closing a tab. Double-click the orange tray icon or run the EXE again to open the editor. Right-click the tray icon and choose **Quit Downstream** to stop the local server and cancel active exports or setup. Browser tabs stay open.

To build the ZIP from source, extract the [official Windows x64 Node.js LTS ZIP](https://nodejs.org/en/download) and verify its SHA-256 against the supplied SHASUMS256.txt before running the build. In PowerShell, run `./windows/Build.ps1 -NodeFolder 'C:\path\to\node-v26.15.1-win-x64'`. The builder uses the Windows .NET Framework C# compiler, includes only the runtime and its notices from that folder and writes a fresh folder, ZIP and SHA-256 file under `artifacts`. No FFmpeg binaries, test images, project backups or development history are packaged. The portable version keeps its tools in `app\tools` and includes a guide with the adjusted paths.

## First run and privacy

**The one-time FFmpeg download is the only internet access Downstream needs.** The editor talks to a local server at `127.0.0.1` on this PC. Your images, projects and exports stay here. There are no analytics, online version checks or background downloads.

If FFmpeg is missing, choose **Download & install** to let Downstream fetch Gyan’s Windows x64 Essentials 9.0.2 ZIP (109 MiB) from GitHub. The request goes from Node.js to `github.com` and `release-assets.githubusercontent.com` via HTTPS. GitHub sees the normal download request, including your IP address. Downstream verifies the ZIP with SHA-256 before extraction using Windows tar, verifies the executables, and installs them in this copy of the app. No administrator access or PATH changes are needed. Once installed, all exports work offline.

Choose **Skip for now** to edit, preview and save PNG frames offline. This browser remembers your choice. You can return through **Export → Set up FFmpeg** for MP4, WebM and GIF.

### Manual or offline setup

1. [Download FFmpeg 9.0.2 Essentials for Windows x64 (ZIP)](https://github.com/GyanD/codexffmpeg/releases/download/9.0.2/ffmpeg-9.0.2-essentials_build.zip). You can use another computer and copy the ZIP by USB. [FFmpeg lists Gyan](https://ffmpeg.org/download.html) as a Windows build provider. Other versions will fail verification.
2. To check the ZIP, run `Get-FileHash .\ffmpeg-9.0.2-essentials_build.zip -Algorithm SHA256` in PowerShell in the download folder. The expected hash is `60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba`. Stop if it differs.
3. Use **Extract All**. Copy the extracted `ffmpeg-9.0.2-essentials_build` folder containing `bin` into the app’s `tools` folder. The final path relative to the launcher should be `tools\ffmpeg-9.0.2-essentials_build\bin\ffmpeg.exe`. Avoid nesting two identically named folders.
4. In setup, expand **Install manually or offline** and click **Verify local installation**, or restart the launcher. This check needs no internet access. If an existing copy fails verification, move that folder aside before trying again. Setup does not overwrite it.

## Find your controls

Use the image thumbnails at the top to replace A or B. Choose **One image** or **Two images** beside them. You can still drop one or two photos on the preview.

The four tabs stay in view while you edit. Their second lines show the current method, selection, loop length and effects. An orange dot marks a setting that differs from its starting value. Switching tabs leaves the edit intact and finishes temporary preview tools. When a tab has focus, use Left, Right, Home or End to switch tabs.

- **Sort** opens the current method. Click its name or thumbnail to see all five methods. Choose one to return to the sliders. Escape closes the gallery. Classic’s middle preset is now called **Default**.
- **Selection → Pixels** sets brightness, saturation, target color and edge restrictions. **Region & mask** controls where the result appears. A teal dot shows which group is active. When no pixels qualify, click **Inspect pixels** below the preview.
- **Timing** sets travel, holds, movement and curves. Click the summary above the timeline to jump here. **Render preview** appears beside it for Gravity, Reconstruction and Advection.
- **FX → Mix** controls the experimental looks. **FX → Events** schedules them. Click an event on the timeline to open its controls, including when the sidebar is hidden.

Downstream prepares the FX shader the first time you open Mix or load an edit with active effects. After a shader change, this can take several seconds. While **Preparing FX…** is visible, you can keep editing the sort. Save frame, Render preview and Export become available when the effects are ready or you turn them off. You can still save the project.

When picking a color, editing a mask or placing points, use the tools above the preview. Press Escape or click **Done** or **Cancel** to finish. On narrow windows, the same tabs appear below playback.

## Color selection

**Selection → Pixels** decides which pixels can move. **Sort by** in Classic sets their order. **Heaviest** in Gravity sets which pixels fall fastest. On a flat illustration, whole bands can already be in order or share the same saturation.

- **Show eligible pixels** marks allowed areas in teal. **Show changes** marks visible differences from the clean frame in orange, including FX. Scrub to Peak or play to see them. Both guides stay out of saved frames and exports.
- **Balance colors** uses HSL lightness and saturation across the five methods. In Classic brightness or saturation sorting and in Gravity, it also varies the priority of vivid hues by strip. This gives already ordered colors a chance to trade places. It leaves the source RGB values intact. The option starts off, including in older projects.
- **Min saturation** excludes muted pixels before sorting. **Region & mask → Saturated colors** limits the finished effect to colorful areas of the original image. Choose **Entire image** when color should spread beyond its original shape.

For the transparent wolf, try **Classic → Transparency → Stop at edges**, **Sort by → Saturation**, **Balance colors** and **Min saturation → 50%**. Use **Sort through** to let the streaks travel outside the silhouette.

## Projects

- **Save project** downloads one `.downstream` file. It stores the original imported image bytes, settings, seeds, curves, strokes, events, playhead and named variations. Built-in samples are regenerated locally. Image B is included when the current edit or a variation uses two images. Treat a project like the original photos when sharing it, including their metadata.
- **Open project** validates the file and decodes the images before applying the edit. It opens paused at the saved time. Try [Incoming edges.downstream](<examples/Incoming edges.downstream>) to compare incoming and same-image edges, Classic and in-place sorting.
- **Add** saves a named variation in this session. Restore it from the Project menu. The 24 available slots share the current photos, so replacing A or B replaces it for every variation. Save a separate project before changing photos to preserve the previous set.
- **Restore previous edit** switches back after opening a project, restoring a variation or removing one. This one-step recovery stays in memory. Importing a replacement image clears it. Save again to keep your changes. Undo stacks and export options are session controls.

## Sorting methods

Open [Three methods.downstream](<examples/Three methods.downstream>) in **Project → Open project**. Use the Project menu to restore each variation and press Play. Gravity and Crystallization run in place for three seconds each. Reconstruction runs a six-second two-image loop.

The five thumbnails use the same center crop and default method settings. Change images to refresh them. Selection and timing apply to all methods. Classic has its own streak, width, stagger, contour and ordering controls.

- **Gravity** lets highlights, shadows or saturated colors fall through the rest of the photo. Choose **Heaviest** to change which colors move most. Use **Distortion** to adjust their reach and **Cohesion** to keep neighboring colors together. **Protect edges** creates barriers at changes in color.
- **Crystallization** places growth points near details and sorts the colors within each cell into facets and rings. Raise **Seeds** for smaller crystals. **New seeds** changes their distribution. **Growth delay** controls how long the outer edges wait before forming. Scrub halfway to Peak to see the difference. At 100% distortion the completed pattern at Peak stays the same.
- **Reconstruction** pairs pixels across two images by color, brightness, nearby detail and position. Each pair moves toward its destination while its colors change. New edits use Migration to introduce the destination colors along the strands. Selecting one image returns to Classic.
- **Advection** carries colors along currents shaped by brightness, color and opacity. A single image flows back into place. Two images share the currents and exchange color along the folds.

### Try Advection

Choose **Sort → current method → Advection**. Press **Peak** to tune the shape, then play the loop to see the currents turn as the image reforms. Open [Advection.downstream](examples/Advection.downstream) to compare **One image**, **Broad currents**, **Fine curls** and **Two images** in the Project menu.

| Control | What changes |
| --- | --- |
| Distortion | How far colors travel. At zero, a pair blends in place. |
| Turbulence | How strongly the currents stir the image. |
| Viscosity | Higher values slow the flow and keep larger patches together. |
| Detail | Higher values make smaller curls and thinner filaments. |
| Seed | Shuffle the currents or enter a previous number to reproduce them. |

**Sort through** lets the silhouette move into clear space. **Stop at edges** keeps the original opacity at each position while moving color inside it. For one image, **Timing → Movement → Down** adds conveyor travel. For two images, the transition happens in place. With independent timing, the currents keep turning during **Linger**.

Advection samples the original image for each frame. Some samples can repeat or disappear as the flow stretches them. At extreme settings thin details can flicker. Raise Viscosity or reduce Detail for a smoother result. Use **Render preview** if live playback skips frames.

### Try Gravity

Open [Gravity.downstream](examples/Gravity.downstream) in **Project → Open project**. It opens on Flow. Click **Render preview** for smooth playback. The Project menu includes all four behaviors, two additional point setups, a two-image transition and Original.

| Behavior | What moves |
| --- | --- |
| Settle | Heavy colors collect in layers along the chosen direction. |
| Erode | Details separate near edges first. Raise Erosion to reach deeper into flat areas. |
| Flow | Colors drift between columns or rows along curved paths. Raise Viscosity for wider bends and less scattering. |
| Attract | Colors sort toward one or two points. Move A → B animates a single point between the two handles. |
| Original | The earlier sort and its symmetrical release. Existing Gravity edits open with this behavior. |

**Attract** opens the point handles. Click the photo to move the nearest point or drag a handle. Release to recalculate. Arrow keys nudge a focused handle, and Shift makes larger moves. **Done** or Escape hides the handles. **Place points** brings them back. They stay out of exported frames.

In the four new behaviors, the image breaks apart and reforms in sections as the remaining pixels keep falling. With one photo, **Timing → Movement → In place** keeps the frame fixed. With two photos, **Collapse & rebuild** introduces the second image through the falling bands. **Down** is available in either mode. The two settings are remembered separately.

### Try Reconstruction

Open [Color migration.downstream](<examples/Color migration.downstream>) with **Project → Open project** and click **Render preview**. Switch **Color** between **Migration** and **Original** at the same point in the loop to compare. The project also includes **Sharp exchange** and **Horizontal wash**. [Reconstruction.downstream](examples/Reconstruction.downstream) keeps the original color treatment. To use your photos, replace A and B. For a single-photo loop in this method, load the same photo into both slots.

| Control | What changes |
| --- | --- |
| Stretch | Length of the sorted runs and how far highlights pull away from shadows. At zero the pairs still move between images. |
| Sort width | How many neighboring columns or rows share the same timing and run boundaries. Width is measured in output pixels. |
| Cohesion | How closely neighboring strands move together. Higher settings favor nearby matches and smoother changes across strands. |
| Locality | Low values favor color matches across the image. High values keep more detail near its original location. |
| Direction | Sends highlights down, up, left or right as the pairs travel. |
| Color | Migration brings color along the strands. Original changes the brightest destinations first. Both use the same pixel matches and motion. |
| Color spread | At 0% all strands center their change at the same time. Raise it to let strands start and finish at different times. |
| Color blending | At 0% each moving pixel uses either its source or destination color. Raise it for softer transitions. This applies before masks, effects and video encoding. |

Migration uses the sort direction and width. Adjacent strands influence the timing of the change. Long trips tend to pick up color earlier. Short trips blend more slowly. The two color sliders only appear in Migration. Changing color settings clears the playback cache and preserves the motion.

**Transition curve** controls the whole trip. With independent timing, **Peak time** places the strongest stretch, **Linger** holds that frame and **Arrival curve** controls the rest of the trip. Keep Linger at 0% for continuous motion. Use **Compare** to see a simple blend of both photos. Reconstruction edits saved in 0.6.0 open with Original. Earlier tile sizes map to Locality and the old Resemblance value is retired.

**Render preview** builds both legs locally at about 24 fps and starts playback. Scrub to review, then choose **Clear preview** to return to live rendering. Edits discard the cache. The cached frames use up to 160 MiB and scale down for longer loops. **Save frame** uses the live preview resolution and **Export** recalculates each frame at the requested size. Cached frames stay out of project files.

The match is approximate. Distinct shapes can break up when several regions share a color. Each eligible source address occurs once per Reconstruction frame before masks and effects. Neighboring pixels can trade places when paths cross. Gravity and Reconstruction can skip frames during live playback. At large export sizes both need extra memory. Choose a smaller size if the full-size job runs out of memory.

## Try contour sorting

Open [Contours.downstream](examples/Contours.downstream) in **Project → Open project**. The file opens at peak distortion. Compare **Straight**, **Protect edges** and **Follow contours** in the Project menu. They use the same image, time, 1 px width and zero stagger. **Streak range** demonstrates softer changes in length. Restore **Downward loop** and press Play for a two-photo transition.

For your own image, start with **Movement → In place**, **Column stagger → 0%** and **Peak**. Raise **Follow contours** from 0% to 80% and look at a sloping edge or a curve. Add movement once you like the shapes.

## Classic

1. Choose an image in the header or drop it onto the preview. Drop two images together or select **Two images** to make an A → B → A loop. B is center-cropped to match A if needed.
2. Try **Soft**, **Default** or **Strong** to adjust the four original sliders together and turn off Progressive, Follow contours and Streak range. These presets preserve your selection, sort key, timing and effects.
3. Click **Peak** to pause at the chosen peak of the current transition. Click again to restore the previous time and playback state. Editing on a paused hold opens Peak automatically.
4. Hold **Compare** to see the images moving without sorting, stagger, masks or effects at the same point on the timeline.
5. Scrub to pause. Space toggles playback. The arrow keys step by 1/30 second when a form control is not focused. Gray sections of the timeline are holds. Colored sections are travel.
6. Click **1:1** to inspect one preview pixel per screen pixel, including on high-DPI displays. Scroll to inspect a larger preview. Click again to fit the window. This changes only the display of the preview, which is capped at 960 pixels on its long side.

Classic starts at 1 px width, 85% distortion, 30% streak length and 25% stagger with Ease in/out. Each column has its own sorting boundaries and timing at 1 px. For motion closer to the early prototype, use 5 px.

## Classic sorting controls

| Control | Action |
| --- | --- |
| Distortion | Moves pixels toward their sorted positions. In Classic the stagger is independent. |
| Progressive | As Distortion rises, more sections of the image sort, streaks lengthen, soft edge stops release and stagger increases. At 100% it reaches the manual settings. |
| Streak length | Caps each sorted run as a fraction of the image height. |
| Sort width | Groups 1–64 columns for sorting and stagger. The value counts pixels in each rendered frame. A 1 px sort stays one column wide in a full-resolution export. |
| Column stagger | Offsets when each column starts sorting or moving. Follow contours smooths neighboring delays to keep the curves visible. |
| Stagger seed | Click **Shuffle** for new column delays or enter a number from 0 to 999999 to repeat a pattern. Zero restores the original timing. Projects and variations remember the seed. |
| Follow contours | Steers each downward sorting path along the photo's local brightness contours. At 0% the original vertical sort and stagger are unchanged. Flat regions still sort vertically. |
| Transparency | Appears for transparent images. **Sort through** lets pixels move into clear areas. **Stop at edges** keeps the original cutout boundary and partial opacity during sorting. |
| Selection | Combines brightness, saturation, target color and edge stops. Region controls where the effect appears. |
| Order & length | Choose brightness, hue or saturation. Descending reverses the key and preserves ties. Mirror fills each streak from both ends. |
| Streak range | Sets the lower end of a length range. The upper end is the main Streak length slider. Nearby paths get similar lengths. Shuffle changes this pattern and any partial Progressive coverage. At Off, use Classic lengths. |

The percentages are relative to image height. A range of **8–30%** gives neighboring streaks target lengths between 8% and 30%. Image borders, path breaks, selection and edge stops can shorten them. Progressive scales the range with Distortion.

**Legacy spacing** only appears for projects with the old settings active. Gap left whole columns unsorted, which produced alternating lines at 1 px. Length variation shortened runs independently. Use **Order & length → Clear** to remove both. Undo restores them.

Double-click a sorting slider to restore its default. **Reset** restores the Classic sliders, selection filters, edge settings, pattern and order. The spatial region, effects and timing stay as set. Undo and redo beside the method name cover sorting and pixel selection with Ctrl+Z and Ctrl+Y or Ctrl+Shift+Z. Masks and experimental effects have their own undo controls.

New edits use **Sort through**. Earlier projects and variations open with **Stop at edges**. In Classic, brightness cutoffs and **Protect edges** can still split a streak in either mode. Use **Preserve transparency** in GIF export to keep the background clear.

**Show eligible pixels** highlights visible artwork in teal. In Classic, it includes runs of at least two pixels, even if they are already in order. The percentages measure the share of visible pixels eligible before spatial masking. The guide includes the spatial mask when it applies to sorting. Preview guides stay out of saved frames and animations.

**Pick A** or **Pick B** shows the clean fitted image. Click the preview to sample a color or press Escape to cancel. **Tolerance** ranges from an exact RGB match to every color. **Min saturation** excludes grays and muted tones. Colors sampled from a downscaled preview can differ from the original pixels, so adjust tolerance for full-size exports.

**Protect edges** splits streaks at changes in color or opacity before sorting. Raise it to detect finer edges. With two photos, choose **Detect edges in → Other image** to let B shape A's streaks and vice versa. The **Edges** region applies the finished effect only around outlines.

**Region** controls where the result appears. Choose a circular focus, highlights, shadows, edges or paint a mask on the image. **Move mask with image** follows the conveyor and uses the same strokes on both photos. In Reconstruction the mask stays fixed, and areas outside it still take on the destination’s colors. Use **Done** or Escape to finish painting.

## Timing

Travel time and hold are per image. **Edit curve** opens the Bézier editor. Drag the handles, use arrow keys or enter time and distance from 0 to 1. The speed graph shows how quickly the image moves. Reset curve restores Ease in/out. Custom curves change when Peak occurs. Stagger gives each group a slightly different peak.

**Distortion timing → Independent** separates distortion from the movement curve. **Peak time** places the strongest moment within each streak's duration. **Linger** holds it at full strength for a fraction of that duration. The orange interval on the timeline represents a column with an average delay. **Delay movement** allows sorting to start before travel, with a blue marker on the graph. All three controls use percentages of the transition and leave the clean holds intact.

Single photos start **In place**. Choose **Movement → Down** for the conveyor. Two images move down in Classic and Crystallization. Gravity offers both movement styles, and Reconstruction moves matched pixels in both axes. Switching back to one image restores its movement choice.

## Experimental

Effects start off. Open **FX → Mix** to see six thumbnails rendered from your images. Pick a thumbnail, use a preset or adjust the mixers. **Off** disables continuous effects and scheduled events. A zero amount or density mutes the effects.

**Add event** schedules an effect during travel and activates it even when starting from Off. Drag its block below the timeline or use the start and duration fields. Events scale with the loop. **Events only** silences the continuous mix. Up to 12 events can overlap. Events on a hold have no effect.

## Export

- **Save frame** downloads a PNG at preview resolution, up to 960 pixels on the long edge.
- **Export** defaults to MP4 with H.264 at image A's original resolution. MP4 and WebM (VP9) support 24, 30 or 60 fps. They pad odd dimensions by one pixel as needed.
- **Export → Format → GIF** repeats the full animation indefinitely, including the holds and both transitions for two images. It starts at 20 fps with the long side capped at 640 px. Choose 10, 20, 25 or 50 fps. **Original photo** keeps the exact dimensions, including odd widths and heights.
- **Preserve transparency** is on by default for GIF. Start with a PNG or WebP that has transparent areas. Pixels below 50% opacity become transparent. All others become opaque. The preview still shows the dark background. Turn this option off to include that background in the GIF. Opaque photos keep their backgrounds.
- GIF **High** uses up to 256 palette entries per frame with ordered dithering. **Smaller** uses up to 128 without dithering. For smaller files, try 320 px or 10 fps. The editor remembers GIF and video choices separately until you reload.
- Export regenerates the sort at the requested size and renders every frame. The preview fits the window, so a preview pixel can span several screen pixels. Larger exports have more columns at the same sort width, and can look finer than the preview. Contours are traced again at export resolution, so their exact paths can change. They need one extra four-byte texture per pixel per photo. GPU size and memory limits apply. The maximum supported dimensions are 16,384 pixels per side and 100 megapixels.
- The local server verifies the FFmpeg executable against `tools/ffmpeg-provenance.json` before encoding. Git excludes the binary distribution, generated previews and temporary exports. See [first-run setup](#first-run-and-privacy) for a fresh checkout.
- Export uses a same-origin loopback service with a session token. Temporary files in `.exports/` are removed after completion or cancellation. Abandoned jobs expire after 15 minutes while the server is running. Abrupt shutdowns can leave files behind.

## Checks

Run `npm run check` and `npm test` from this directory. The tests include real MP4, WebM and GIF encoding and decoding with the local executables.

For the optional UI check, run `node --test tests/inspector.browser.cjs` with Playwright available to Node and Chrome installed. It uses the built-in images and a temporary local server. It checks reloads, FX preparation, tab navigation, scroll positions, mask editing, the method picker and opening event controls from the timeline.
