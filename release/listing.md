# AMO listing text (copy into the Developer Hub form)

**Name:** Dark Passenger

**Summary** (≤ 250 characters):
Automatic dark theme for light websites and PDFs, learned from real designer-made dark themes. Keeps brand colors, readable text and photos; remembered per site, runs on your device.

**Categories:** Appearance · Accessibility

**Tags:** dark mode, dark theme, night mode, accessibility, eye strain

**Description:**

Dark Passenger gives websites a dark theme when they don't have one of their own.

Instead of inverting colors, it uses a small model trained on how real designers turned light sites into dark ones: page and card backgrounds get dark shades that fit the site's own palette, brand and accent colors keep their hue, and text is made light enough to pass WCAG contrast.

- **Leaves real dark themes alone.** If a site already has a dark theme (or is already dark), Dark Passenger stays off and lets the designers' version show.
- **One theme per site, remembered.** The first visit learns the site's colors; later visits are dark while the page loads, without a white flash.
- **Readable text.** Text is checked against the background it's actually shown on; long paragraphs get extra contrast.
- **Images stay as they are.** Photos are never inverted; small dark icons and logos on transparent backgrounds are lightened so they stay visible.
- **Dark PDFs.** PDFs you open from a web page show in a dark viewer: pages are darkened with their colors' hue kept (charts still read the same), photos are untouched, text can be selected and searched (Ctrl+F), and Save/Print give you the original file. One switch in the toolbar popup turns it off; a button opens the PDF in Firefox's own viewer.
- **Your adjustments.** From the toolbar button: turn the theme off for a site, make its background darker or lighter, or regenerate the theme.
- **Private by design.** Everything runs inside your browser: the color model ships with the add-on and site themes are cached on your device. No account, no tracking, nothing is sent anywhere. It only re-reads things the page already uses: the PDF you opened, and small logos or text pictures to check if they're dark.

Themes you haven't used for 30 days are deleted automatically. In private windows nothing is saved: the theme is built for the visit and forgotten when you close the last private window.

**Screenshots** (1280×800, public pages only, no text added to the images; paste the captions into each screenshot's caption field):
- `screenshots/wikipedia-light.png`: "Wikipedia as it normally looks."
- `screenshots/wikipedia-dark-passenger.png`: "The same page with Dark Passenger: dark shades that fit the site, links keep their blue."
- `screenshots/scikit-learn-dark-passenger.png`: "Documentation without a dark theme of its own: code, links and logos stay readable."

**Support / homepage:** (owner: add a URL or email, or leave empty)

**License:** (owner: choose one, e.g. MIT)

**Version notes (0.2.0):** Dark PDF viewer (switch "Dark PDFs" in the popup). Small brand buttons keep their color; fewer white flashes while a page loads.

**Version notes (0.1.0):** First public version.
