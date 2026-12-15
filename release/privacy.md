# Privacy policy — Dark Passenger

Dark Passenger does not collect, send or share any data.

- **What it stores, and where:** for each site where it runs, the add-on keeps a small entry in your browser's local extension storage (`browser.storage.local`): the site's host name, the color mapping it learned for that site, whether the site has its own dark theme, your on/off choice and background adjustment for that site, the model version, and the date you last visited; plus one global setting: whether PDFs open in the dark viewer. This never leaves your computer.
- **Private windows:** nothing from a private window is written to storage. Themes there are built for the visit and kept in memory only, and they are forgotten when the last private window closes. Entries already saved from normal browsing may be read to theme the page.
- **How long:** entries not used for 30 days are deleted automatically. Removing the add-on deletes all of them.
- **Network:** all of the work (the color model and the per-site theme cache) stays on your device; the add-on sends nothing anywhere. The only things it downloads are: (1) its own color model, from inside the add-on package; (2) when you open a PDF from a web page, that same PDF again from the same address (with the site's usual cookies, exactly as Firefox's own viewer would, so PDFs behind a login open too), so the dark viewer can show it; (3) small logo images a page already loaded from another address (an image server), read once more from that same address, usually straight from Firefox's cache and without cookies, only to see whether they are dark and need a light backdrop; only images, at most 150 KB, shown at logo size or as a line of text (at most 600x160 pixels).
- **Page content:** the add-on reads the colors and layout of the pages you visit in order to theme them. It does not store or send the text of pages, form contents, passwords or browsing history. PDFs are shown and kept only in the open tab; password-protected PDFs are handed to Firefox's own viewer, and the add-on never asks for or sees PDF passwords.
- **No accounts, analytics, ads or third parties.**

In the manifest, the add-on declares Firefox's data-collection permission as `none`.
