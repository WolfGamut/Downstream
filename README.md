# Downstream Dev 0.2

Open **Start Downstream Dev.cmd** on Windows. The address is [127.0.0.1 on port 8769](http://127.0.0.1:8769/). The previous version runs separately on port 8768. Keep the server window open while editing or exporting. If a connection is blocked, check the firewall.

The app runs locally with Node.js and a browser supporting WebGL 2. No package installation is needed. Images, masks and settings are held in browser memory. Reloading the page clears them. A backup of the app does not save an editing session.

## Classic

1. Choose an image in the side panel or drop it onto the preview. Drop two images together or select **Two images** to make an A → B → A loop. B is center-cropped to match A if needed.
2. Try **Soft**, **Classic** or **Strong** to adjust the four sorting controls as a group. These presets preserve your selection, sort key, timing and effects.
3. Click **Peak** to pause near the middle of the current transition's movement. Click again to restore the previous time and playback state. Editing on a paused hold opens Peak automatically.
4. Hold **Compare** to see the images moving without sorting, stagger, masks or effects at the same point on the timeline.
5. Scrub to pause. Space toggles playback. The arrow keys step by 1/30 second when a form control is not focused. Gray sections of the timeline are holds. Colored sections are travel.
6. Click **1:1** to inspect one preview pixel per screen pixel, including on high-DPI displays. Scroll to inspect a larger preview. Click again to fit the window. This changes only the display of the preview, which is capped at 960 pixels on its long side.

Classic starts at 1 px width, 85% distortion, 30% streak length and 25% stagger with Ease in/out. Each column has its own sorting boundaries and timing at 1 px. For motion closer to the early prototype, use 5 px.

## Sorting controls

| Control | Action |
| --- | --- |
| Distortion | Moves pixels toward their sorted positions. At zero the image still travels with the selected stagger. |
| Streak length | Caps each sorted run as a fraction of the image height. |
| Sort width | Groups 1–64 columns for sorting and stagger. The value counts pixels in each rendered frame. A 1 px sort stays one column wide in a full-resolution export. |
| Column stagger | Delays groups of columns while the image moves down. |
| Selection & order | Sets the sort key, brightness cutoffs and spatial region. |

Double-click a sorting slider to restore its default. **Reset** restores the four sliders, brightness order and the full brightness range. Undo and redo on the Pixel sort row cover those settings with Ctrl+Z and Ctrl+Y or Ctrl+Shift+Z. Masks and experimental effects have their own undo controls.

Brightness cutoffs and transparency split vertical runs independently in each column. **Show eligible pixels** highlights runs of at least two pixels in teal, including runs already in order. The percentages measure eligibility before spatial masking. The guide includes the spatial mask when it applies to sorting. Preview guides stay out of saved frames and videos.

**Region** controls where the result appears. Choose a circular focus, highlights, shadows, edges or paint a mask on the image. **Move mask with image** follows the conveyor and uses the same strokes on both photos. Use **Done** or Escape to finish painting.

## Timing

Travel time and hold are per image. **Edit curve** opens the Bézier editor. Drag the handles, use arrow keys or enter time and distance from 0 to 1. The speed graph shows how quickly the image moves. Reset curve restores Ease in/out. Custom curves change when Peak occurs. Stagger gives each group a slightly different peak.

## Experimental

Effects start off. Open **Experimental** to see six thumbnails rendered from your images. Pick a thumbnail, use a preset or adjust the mixers. **Off** disables continuous effects and scheduled events. A zero amount or density mutes the effects.

**Add event** schedules an effect during travel and activates it even when starting from Off. Drag its block below the timeline or use the start and duration fields. Events scale with the loop. **Events only** silences the continuous mix. Up to 12 events can overlap. Events on a hold have no effect.

## Export

- **Save frame** downloads a PNG at preview resolution, up to 960 pixels on the long edge.
- **Export video** defaults to MP4 with H.264 at image A's original resolution. WebM with VP9, 24/30/60 fps, two quality levels and smaller dimensions are available. Odd image sizes are padded by one pixel as needed for encoding.
- Export regenerates the sort at the requested size and renders every frame. The preview fits the window, so a preview pixel can span several screen pixels. Larger exports have more columns at the same sort width, and can look finer than the preview. GPU size and memory limits apply. The maximum supported dimensions are 16,384 pixels per side and 100 megapixels.
- The local server verifies the FFmpeg executable against `tools/ffmpeg-provenance.json` before encoding. The Windows distribution is in `tools/` and is included in the runnable backup. Git excludes the binary distribution, generated previews and temporary videos. A fresh Git checkout needs the same verified distribution in the tools folder.
- Export uses a same-origin loopback service with a session token. Temporary files in `.exports/` are removed after completion or cancellation. Abandoned jobs expire after 15 minutes while the server is running. Abrupt shutdowns can leave files behind.

## Checks

Run `npm run check` and `npm test` from this directory. The tests include real MP4 and WebM encoding and decoding with the local executables.
