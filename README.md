# Delf Studio Tools

Free, single-purpose web tools. Each tool lives in its own folder and runs entirely in the visitor's browser.

| Tool | Folder | What it does |
|---|---|---|
| PDF Optimiser | `pdf-optimiser/` | Makes large PDF files smaller, without uploading them |
| PDF Tools | `pdf-tools/` | Signs and fills in PDFs; rotates, merges, splits, reorders, numbers and watermarks pages; photos to PDF and PDF to images |
| Image Optimiser | `image-optimiser/` | Shrinks photos for email and web: compression levels, target file size, resize, batch rename, ZIP download |
| Image Cropper | `image-cropper/` | Crops to ratios, exact social sizes, circles or rounded corners, then optimises; queue for batches |
| Media Player | `mediaplayer/` | Searches and plays music from YouTube, SoundCloud, Vimeo, Audius, Archive.org and direct files; saved playlists, share links, visualizer, video mode |
| QR Code Generator | `qr-code-generator/` | Makes static QR codes (link, text, Wi-Fi, email, phone, WhatsApp, contact card) with colours, shapes and a logo |
| Email Click Heatmap | `email-click-heatmap/` | Specialised: tags links in Salesforce Marketing Cloud emails and draws a click heatmap from exported click data |
| Keyword Explorer | `keyword-explorer/` | Specialised: free autocomplete keyword ideas; with the visitor's own DataForSEO account adds volume, difficulty, CPC, trend, top 10 and Site Explorer |

`index.html` at the top level is the menu page that links to every tool. It has two groups: Everyday tools and Specialised tools.

## Adding a tool

1. Create a folder for it (for example `image-resizer/`) with its own `index.html`.
2. Add one list item for it in the top-level `index.html`, inside the group it belongs to.
3. Link its wordmark back to `../` so visitors can return to the menu.

## Image Optimiser

- `image-optimiser/index.html`: the page.
- `image-optimiser/js/engine.js`: decodes, resizes and re-encodes images with the browser's own canvas. No third-party code.
- `image-optimiser/js/worker.js`: runs the engine off the main thread where the browser supports it.
- `image-optimiser/js/app.js`: settings, the queue, renaming and downloads.

Output never carries the original's metadata (EXIF, GPS), because images are redrawn rather than copied.

## Image Cropper

- `image-cropper/index.html`: the page, including the list of crop presets (the `<select id="preset">` options).
- `image-cropper/js/app.js`: the crop frame, rotation and flips, the queue, renaming and downloads.
- `image-cropper/js/engine.js`: resizes and encodes the cropped picture (same approach as the Image Optimiser).

Exact-size presets follow platform recommendations checked in November 2026. To change one, edit its `value="s:WIDTH:HEIGHT"` and label in the preset list.

## Email Click Heatmap

- `email-click-heatmap/index.html`: the page, including the setup instructions, SQL and CloudPage tracker code shown to users.
- `email-click-heatmap/js/app.js`: the link tagger, click-data parser, bot filter and heatmap drawing.

The pasted email is previewed in a sandboxed frame with scripts removed. Tracking pixels are blanked in the preview so building a report never logs an open. The demo uses an invented school on example.com.

## Keyword Explorer

- `keyword-explorer/index.html`: the page, including the Connect data help and cost table.
- `keyword-explorer/js/app.js`: autocomplete collection, DataForSEO calls, the ideas table, Site Explorer and saved lists.

Two layers:

- **Free:** Google and YouTube autocomplete (JSONP from `suggestqueries.google.com`) and Amazon autocomplete (`completion.amazon.com`, which may be blocked in some browsers). Each search sends the keyword plus letters a to z, question words and common endings, three at a time.
- **Paid, the visitor's own account:** DataForSEO API v3. Endpoints used: `dataforseo_labs/google/keyword_overview/live` (overview and "get volume" for up to 700 keywords per call), `keyword_suggestions/live`, `related_keywords/live`, `ranked_keywords/live`, `domain_rank_overview/live`, `serp/google/organic/live/regular` and `appendix/user_data` (balance check).

The DataForSEO login is stored in `sessionStorage`, or `localStorage` when "Remember on this device" is ticked, and is only ever sent to `api.dataforseo.com`. There is no shared key in the code, so the public page costs the site owner nothing. Keyword lists live in `localStorage` under `ks-lists`. A link such as `keyword-explorer/?q=kyoto+hotels` starts a search straight away.

To add a country, add a line to `LOCATIONS` at the top of `app.js` with its DataForSEO `location_code` and Google `gl` code.

## Media Player

- `mediaplayer/index.html`: the whole tool in one file (page, styles and script).

Nothing is hosted. Songs play through each platform's official embed (YouTube IFrame API, SoundCloud Widget API, Vimeo Player API) or, for Audius, Archive.org and direct files, a plain `<video>` element.

- **Search:** Audius and Archive.org need no key. YouTube search needs the visitor's own YouTube Data API v3 key, Vimeo search their own access token (both entered in Settings, kept in `localStorage`). SoundCloud is links only, as its API is closed to new apps.
- **Playlists:** kept in `localStorage` under `delfstudio.mediaplayer.v1`. Edits stay unsaved until "Save playlist". Share links carry the playlist in the URL hash (`#pl=`), so no server is involved.
- **Visualizer:** Bars, Lines, Ripples and Speaker, drawn on a canvas. Audius, Archive.org and files that allow it get a live analyser (Web Audio). YouTube, SoundCloud and Vimeo keep their sound inside their own players, so those get a beat-driven ambient animation, labelled "Ambient visual".
- **View:** Music (default: full-size visualizer, embedded player shrinks to a 200 x 200 corner window, which keeps within YouTube's embed rules), Video (full video, slim visualizer strip below) and Split (video left, visualizer right; stacked on phones; on desktop the player widens to the full page and the playlist moves below). Songs with no video always show the full visualizer.

## QR Code Generator

- `qr-code-generator/index.html`: the page.
- `qr-code-generator/js/app.js`: builds the content for each code type, draws the code as SVG, and exports PNG and SVG.
- `qr-code-generator/vendor/qrcode.mjs`: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 by Kazuhiko Arase (MIT licence).

Codes are static: the content is stored in the code itself, so nothing passes through a server and nothing expires.

## PDF Tools

- `pdf-tools/index.html`: the page (layout, styles, copy).
- `pdf-tools/js/app.js`: page grid, page tools, and building the PDFs, ZIPs and images.
- `pdf-tools/js/editor.js`: the sign and fill-in screen (signature pad, text, dates, ticks, the PDF's own form boxes).
- `pdf-tools/vendor/`: [pdf-lib](https://pdf-lib.js.org/) 1.17.1 (MIT) writes the PDFs, [PDF.js](https://mozilla.github.io/pdf.js/) 4.10.38 legacy build (Apache 2.0) draws the previews and images, [SortableJS](https://sortablejs.github.io/Sortable/) 1.15.6 (MIT) handles dragging, and [fflate](https://github.com/101arrowz/fflate) 0.8.2 (MIT) makes the ZIPs.

## PDF Optimiser

- `pdf-optimiser/index.html`: the page (layout, styles, copy).
- `pdf-optimiser/js/app.js`: file handling, the queue, results and downloads.
- `pdf-optimiser/js/worker.js`: runs the compression off the main thread.
- `pdf-optimiser/vendor/gs.js`, `gs.wasm`: Ghostscript 10.06 compiled to WebAssembly, from [@okathira/ghostpdl-wasm](https://github.com/okathira/ghostpdl-wasm) 1.1.0.

There is no build step and no server code. Any static host works.

### Compression levels

| Level | Image resolution | Use for |
|---|---|---|
| Light | 200 dpi | Printing |
| Balanced | 150 dpi | Most files, on-screen reading |
| Maximum | 96 dpi | Smallest possible file |
| Custom size | Searched per file | Hitting a size limit, such as "under 5 MB" |

Custom size runs Ghostscript several times per file (best quality, smallest, then up to six tries in between) and keeps the largest result that fits under the target.

## Run it locally

```
python3 -m http.server 8000
```

Then open http://localhost:8000. Opening a page straight from disk will not work, because browsers block workers and WebAssembly on `file://`.

## Hosting

- GitHub Pages: Settings, Pages, deploy from the `main` branch, root folder. Live at https://tools.delfstudio.com (the `CNAME` file sets this; DNS is a `tools` CNAME to `delfwebx.github.io` in the delfstudio.com zone on Namecheap cPanel). delfstudio.com itself is the Shopify store, which redirects `/tools` and `/tools/mediaplayer` here.
- cPanel or other Apache hosting: upload every file, including `.htaccess`.

## Licence

Ghostscript is licensed under the GNU AGPL v3, and the PDF Optimiser ships it, so the whole project is published under the same licence (see `LICENSE`). Keep the source link in the page footer.
