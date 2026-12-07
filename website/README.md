# Pebble website

The site at https://pebble.mobasit.online: one static page, no build step, no third-party requests (fonts are self-hosted, no analytics). Vercel deploys this folder on every merge to `main`.

- `index.html`: the page. `css/tokens.css` and `css/components.css` come from the Basic Design System; `css/site.css` is the page layout.
- The download buttons use `https://github.com/basit-devBE/finance-tracker/releases/latest/download/pebble.apk`, which always serves the newest release. **For every new version:** attach the APK to the GitHub release as `pebble.apk`, then update the version, size and SHA-256 in `index.html`.
- Preview locally: `npx serve website` (or any static server) and open the printed address.
