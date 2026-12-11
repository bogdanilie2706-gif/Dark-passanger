# Privacy policy — Dark Passenger

Dark Passenger does not collect, send or share any data.

- **What it stores, and where:** for each site where it runs, the add-on keeps a small entry in your browser's local extension storage (`browser.storage.local`): the site's host name, the color mapping it learned for that site, whether the site has its own dark theme, your on/off choice and background adjustment for that site, the model version, and the date you last visited; plus one global setting: whether PDFs open in the dark viewer. This never leaves your computer.
- **How long:** entries not used for 30 days are deleted automatically. Removing the add-on deletes all of them.
- **Network:** the add-on makes no requests of its own. The color model is part of the add-on package. When you open a PDF from a web page, the dark viewer downloads that same PDF from the same address (with the site's usual cookies, exactly as Firefox's viewer would); Small logo images that a page loaded from another address (an image server) are read once more from that same address, usually straight from Firefox's cache and without cookies, only to see whether they are dark and need a light backdrop. Nothing is sent anywhere else.
- **Page content:** the add-on reads the colors and layout of the pages you visit in order to theme them. It does not store or send the text of pages, form contents, passwords or browsing history. PDFs are shown and kept only in the open tab; password-protected PDFs are handed to Firefox's own viewer, and the add-on never asks for or sees PDF passwords.
- **No accounts, analytics, ads or third parties.**

In the manifest, the add-on declares Firefox's data-collection permission as `none`.
