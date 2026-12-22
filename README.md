# PDF Editor

Open a PDF, click any text and change it. Press Enter to break a line. It runs in the browser: files opened from your computer are never uploaded.

Live at https://pdfeditor.nvliquidation.com

Windows and Mac app that works offline: https://github.com/FTIJPI/pdf-editor/releases

## What it does

- Changes the real text in a PDF, in the file's own font when it has the letters, and in a close match when it doesn't
- Adds text, and erases words from scans, PNG and JPG files
- Reads the words in scans, PNG and JPG files on the device (Tesseract), so they can be retyped in a matching size, weight and color
- Moves, resizes, turns, deletes and adds pictures, with guides that line things up. Shift keeps a move straight and turns in 15° steps
- Turns, reorders, copies, deletes and adds pages, adds pages from another file, and saves chosen pages as a new file
- Crops pictures and pages, or trims the white edges around a label in one click
- Finds and replaces text across the whole file (Ctrl+F, Ctrl+H)
- Adds a signature drawn with a mouse, finger or pen, and remembers it on that device
- Copies, pastes and duplicates pictures (Ctrl+C, Ctrl+V, Ctrl+D)
- Opens many files at once. Page Up and Page Down switch between them
- In Chrome and Edge, opens a whole folder, saves edits back by itself, and keeps each original so it can be restored
- Prints 4×6 in labels at 300 dpi, in pure black and white so barcodes stay sharp
- Opens password-protected PDFs, and turns form fields into text
- Works on phones, and in 11 languages

## What it can't do

It doesn't reflow whole paragraphs across pages or sign documents. Reading scans works for English; the font family of scanned words is guessed (sans or typewriter), so pick Times by hand when the original was serif.

## Run it

```sh
npm install
npm test          # checks the editing engine and the pages it serves
npm run dev       # opens it on your computer
npm run deploy    # publishes it to your own Cloudflare account
```

Before you deploy, create a KV namespace with `npx wrangler kv namespace create LIB` and put its id in `wrangler.jsonc`. It keeps a copy of the engine, checked against a fixed SHA-256, so the page doesn't depend on a CDN.

If you publish a changed version, point the "Source code" link in `site/index.html` at your own code. The license asks for that.

## Optional extras

Add these to `"vars"` in `wrangler.jsonc`, then deploy. Leave them out and the buttons don't show.

- `DONATE_LINKS`: where people can donate, as `Name=https://address` pairs with `;` between them. Shows a Donate button.
- `DONATE_TO`: who the donations go to, shown before anyone pays.
- `GOOGLE_CLIENT_ID` and `GOOGLE_API_KEY`: let people open and save files in their own Google Drive. Both values are public. In [Google Cloud](https://console.cloud.google.com), make a project, turn on the Google Drive API and the Google Picker API, set up the consent screen with your site's address and its `/privacy` page, and add only the `drive.file` permission. Make an OAuth client of type "Web application" with your site as its JavaScript origin, and an API key limited to your site and those two APIs. The editor can then reach only the files a person picks, and those files never pass through your server.

If you run your own copy, read `site/privacy.html` and make it true for yours.

## Desktop app

`desktop/` wraps the same editor in Electron. It serves the page from inside the app, blocks the page from the internet, and saves edits into the files themselves.

```sh
cd desktop
npm install
npm start            # runs it
npm test             # drives the real app against real files
npm run installer    # makes the installer for the computer you are on
```

Raising the version in `desktop/package.json` on `main` makes GitHub build and test the Windows and Mac installers and publish them as a new release. Publishing a release by hand with a tag like `v1.2.0` does the same.

## How it is put together

| File | Job |
| --- | --- |
| `site/engine.js` | Reads, removes and draws text and pictures, and changes pages, with MuPDF, in a web worker |
| `site/ocr.js` | Reads words in pictures and scans with Tesseract, on the device |
| `site/app.js` | The page: selecting, typing, zoom, download, languages |
| `site/files.js` | Opening, folders, saving, renaming, printing |
| `site/drive.js` | Optional Google Drive, loaded only when it is set up |
| `site/desktop.js` | The desktop app's way to the files on the disk |
| `worker.js` | The small server: the page, its languages and the engine files |
| `words.txt` | Every language |

## Add or fix a language

Edit `words.txt`. Each language is a block whose lines match the English block one for one. To add one, copy the English block, change its first line to the language's code and name, and translate. `npm test` says which line is off. The translations have not all been checked by native speakers, so corrections are welcome.

## Add your own file source

`serve(req, env, add)` in `worker.js` can load one more script before `files.js`. If that script sets `window.plus`, the editor uses it as another place to open and save files.

## License

AGPL-3.0-or-later, see `LICENSE`. The engine is [MuPDF.js](https://github.com/ArtifexSoftware/mupdf.js) by Artifex, also AGPL-3.0. You may use, change and sell this, but anyone who uses your version, including over a network, must be able to get its source code. The interface font is Archivo, under the SIL Open Font License.
