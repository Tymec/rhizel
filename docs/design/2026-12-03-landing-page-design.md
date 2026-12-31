# Landing page (rhizel.app)

## Intent

`rhizel.app` is linked from the README and the repository page, so it should exist. A visitor is someone deciding whether to self-host Rhizel. More comes with 1.0.0.

## Goals

- One static page: what Rhizel is, a picture of it, how to run it, a link to GitHub.
- Quick: no JavaScript or external requests of its own. The one exception is the Cloudflare Web Analytics beacon (cookie-free).
- Dark and light following the system, with the app's default sage palette and font.
- Plain: SVG graphics, short sentences, no decoration that says nothing.

Not now: docs site, blog, theme switch, translations, hosted-cloud sign-up.

## Approaches

1. **Plain HTML and CSS in `site/`** (picked). A short script copies the logo, mockups and font from where they already live. Nothing to maintain twice.
2. A static site generator (Astro). Worth it with several pages, which we don't have.
3. A separate repository. Splits the assets from their source for no gain at this size.

## Shape

Header (logo, GitHub) → headline, one paragraph, two links → app mockup (the phone frame alone on narrow screens) → four short features → screenshots → quickstart → water safety and pre-1.0 notes → footer (license, contact).

Hosting: Cloudflare Workers static assets, deployed by hand with Wrangler. The mockups are the README's drawings; real screenshots (`docs/assets/screenshots/`) sit further down, under "In the app".
