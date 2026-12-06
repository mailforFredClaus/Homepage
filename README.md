# Homepage

A place to keep documents so they can be opened from any phone or computer. Whatever is in the [`files`](files) folder shows up on the site, folder by folder, with search.

The site is at **https://mailforfredclaus.github.io/Homepage/** (the capital H matters).

> **Everything here is public.** The repository and the site can be seen by anyone who has, or guesses, the address. Don't keep passwords, ID scans, bank details or anything else private here. Deleting a file later takes it off the site, but old copies stay in the repository's history.

## Adding, changing and removing files

On the site, tap the **+** button. It opens GitHub in the folder you were looking at, ready to:

- **Upload files** from your device,
- **Write a note** (a `.md` or `.txt` file you type right there), or
- **Rename or delete** what's already there.

Or do the same from this repository: open the `files` folder and use **Add file**.

About a minute after you save on GitHub, the site has the change. To make a folder, create a file and type the folder name, a slash, then the file name (`Recipes/Pancakes.md`); on a computer you can also drag a whole folder onto the upload page.

One file can be 100 MB at most, or 25 MB when uploading through the GitHub website.

## What opens where

- Notes (`.md`, `.txt`), tables (`.csv`) and other plain-text files are shown on the site itself, with an **Edit** button that opens the file on GitHub.
- PDFs, pictures, audio and video are opened by the browser.
- Web pages (`.html`) open as pages of their own, with a **Homepage** button to come back.
- Word, Excel and PowerPoint files are previewed on an iPhone and downloaded on a computer.

## Put it on your iPhone

1. Open the address above in Safari.
2. Tap **Share** (in iOS 26, tap **•••** first), then **Add to Home Screen**.

Any file you've opened once on a device can be opened again on that device with no signal.

## One-time setup

In this repository on GitHub: **Settings › Pages › Build and deployment › Source: GitHub Actions**. After that, every push to `main` publishes the site (see the **Actions** tab for progress).

## How it works

- `index.html`, `style.css`, `app.js`: the site.
- `tools/build-index.mjs`: lists everything in `files/` into `files.json`. GitHub runs it on every push (`.github/workflows/pages.yml`), so there's nothing to run by hand.
- `tools/import-doc/`: turns a Word export of a Claude doc into one self-contained web page (formulas, diagrams and code included). To use it, run `npm install` in that folder once, then `python3 tools/import-doc/convert.py IN.docx "files/Name.html"`. It needs Python with Pillow, and Node.js.
- `sw.js`: keeps copies of what you've opened, for when there's no signal.
- `vendor/marked.min.js`: [marked](https://github.com/markedjs/marked), which turns Markdown notes into formatted pages.

To preview on a computer with [Node.js](https://nodejs.org) installed:

```bash
node tools/build-index.mjs
```

```bash
node tools/serve.mjs
```

Then open http://localhost:8080.
