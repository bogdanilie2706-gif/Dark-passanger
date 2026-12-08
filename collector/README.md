# collector
Node + Playwright: renders sites light/dark and collects color pairs.

## Setup
```
cd collector
npm install
npx playwright install firefox chromium
```

## Render a site (light + dark screenshots and meta.json into `out/<host>/`)
```
node render.js https://developer.mozilla.org/en-US/ [--browser firefox|chromium|both] [--out dir] [--width 1280] [--height 800] [--full]
```

## Morning report (gallery + 👍/👎 ratings) into `reports/<date>/`
```
node report.js --browser chromium [--date YYYY-MM-DD]
```
Publish the folder as a private claude.ai artifact and declare the `db` capability; ratings land in the `ratings` collection (`<date>__<site>` docs).

Tests: `npm test`

## Check native-dark detection (Chromium, dark scheme)
```
node detect-check.js [urls-or-html-files...]
```
