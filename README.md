# Red Feather Dynasty

The repository root is a static website. GitHub Pages publishes `main` from `/`, including `index.html`, `lore.html`, `media.html`, and `vault.html`. The `CNAME` file targets `redfeatherdynasty.com`; the repository's Pages setting and DNS records must also point that domain at GitHub Pages. No build step is required for the static site.

## Local checks

Run the static link and asset check with Node.js 20 or newer:

```sh
node --test scripts/site-check.test.mjs
```

Serve the repository root to test the pages locally:

```sh
python3 -m http.server 8000
```

## Site configuration and connectors

`site-config.json` contains public site settings. `site-config.js` loads it to populate YouTube embeds and the configured Formspree endpoint. The pledge form reports success only after Formspree accepts the submission. Point `formspreeEndpoint` at an active form configured to receive submissions; do not put credentials or private keys in this public file.

Sveltia CMS is available at `/admin/` and is configured to edit `site-config.json` in `rfd-core/redfeatherdynasty`. Its GitHub backend still requires an authorized GitHub OAuth application and user access; repository configuration alone cannot grant that authorization.

## Deployment boundaries

GitHub Pages serves static files only. It does not run the Node service in `command-api/`. Until a secure API is deployed, wallet verification, protected vault downloads, vault creation actions, and Polygon USDC checkout are deliberately unavailable. Stripe checkout and the configured Formspree forms remain external services.

`ai.redfeatherdynasty.com` needs DNS, a Cloudflare Access application, and an origin route to the separately deployed Command API. Those Cloudflare account settings cannot be changed from this repository. Configure `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` on the API service to match the Access application.

The Command API stores its execution ledger, registry, and metrics as JSON files. Set `RFD_DATA_DIR` to a persistent mounted directory in production; an ephemeral container filesystem can lose this data on restart or redeploy. The API also needs a runtime that supports the Node dependencies in `command-api/`.

## Command API

The API source and its tests are under `command-api/`. From that directory, use the repository's package manager to run `npm test`, `npm run lint`, and `npm run build`. The service is separate from the GitHub Pages site and must be deployed to a Node-capable host.
