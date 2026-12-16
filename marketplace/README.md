Browse the community catalogue "Ultimate Extensions" and install, update, pin or remove extensions without leaving Ultimate.

The **Market** surface lists the catalogue with search, a category filter and the tabs All, Installed and Updates. A detail page shows screenshots, author, version, downloads, permissions in plain words, requirements and the source link.

- **Install** downloads the release, checks its sha256 against the catalogue, unpacks it into a temporary folder, checks it holds only `<id>/` with a matching `ultimate.json`, and moves it into `~/.ultimate/extensions/<id>/`. The extension turns on at once. A first install from a new author asks "Trust <author>?" first.
- **Update** appears when a newer version fits your Ultimate and the extension is not pinned. Nothing updates on its own. The old folder stays until the new one is in place.
- **Uninstall** and **Pin** work only on extensions the marketplace installed, recorded in `~/.ultimate/extensions.lock.json`.
- Built-in names and folders you made by hand are never replaced.

Listings are not reviewed. Extensions run with your full rights.

The catalogue URL is a user setting: `{ "marketplace": { "catalogue": "https://…/catalogue/v1.json" } }` in `~/.ultimate/settings.json` (an absolute path or a `file://` URL works too). The default is `https://ultimate-extensions.pages.dev/catalogue/v1.json`; `stats.json` is read from the same base. The last good copy is cached and shown with its fetch time.
