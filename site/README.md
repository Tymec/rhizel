# rhizel.app

The landing page: plain HTML and CSS. The only script is Cloudflare Web Analytics (cookie-free), on the live page only, not in the app. [Design](../docs/design/2026-12-03-landing-page-design.md).

```sh
./site/build.sh                          # writes site/dist
cd site && pnpm dlx wrangler@4 deploy    # maintainer only
```

A push to `main` that changes the page or its assets deploys it ([workflow](../.github/workflows/site.yml)).
It needs the repository secrets `CLOUDFLARE_API_TOKEN` (the "Edit Cloudflare Workers" token template) and
`CLOUDFLARE_ACCOUNT_ID`.
