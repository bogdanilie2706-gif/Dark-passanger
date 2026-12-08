# extension

Firefox MV3 WebExtension (plain JS, no bundler).

    npm install
    npm test        # node:test unit tests
    npm run lint    # web-ext lint
    npm start       # run in Firefox via web-ext

Or load manually: Firefox -> `about:debugging` -> This Firefox -> Load Temporary Add-on -> select `manifest.json`.

Detect native dark themes: unit tests in `test/detect.test.js`; live check with `cd ../collector && node detect-check.js [urls|files...]`.
