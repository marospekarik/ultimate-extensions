Browse the community catalogue "Ultimate Extensions" and install, update, pin or remove extensions without leaving Ultimate.

The **Market** surface lists the catalogue with search, a category filter and the tabs All, Installed and Updates. A detail page shows screenshots, author, version, downloads, permissions in plain words, requirements and the source link.

- **Install** downloads the release, checks its sha256 against the catalogue, unpacks it into a temporary folder, checks it holds only `<id>/` with a matching `ultimate.json`, and moves it into `~/.ultimate/extensions/<id>/`. The extension turns on at once. A first install from a new author asks "Trust <author>?" first.
- **Update** appears when a newer version fits your Ultimate and the extension is not pinned or blocked. Nothing updates on its own. The old folder stays until the new one is in place.
- A row with an update shows an amber chip with the new version (`↑ 1.3.0`) and its own Update button. The Market icon in the sidebar shows the count.
- **Update all** sits above the list on the All and Updates tabs when there are updates. It updates one extension after another. A failure does not stop the rest. An update that asks "Update anyway?" for a fork is skipped and listed at the end, so you confirm it on its page. If you close the Market during a run, the run stops after the current extension.
- **Uninstall** and **Pin** work only on extensions the marketplace installed, recorded in `~/.ultimate/extensions.lock.json`.
- A **block list** (`blocked.json`, beside the catalogue) names extensions the registry took down. A blocked extension that you installed shows a red "Blocked" tag and a note with the reason, the date and a link to the report. The Market never deletes or turns off a blocked extension. You can uninstall it. The Market refuses to install or update a blocked extension.
- When a project's settings require an extension version (`extensions.require`) that this machine lacks, its Inbox item gets an **Install** or **Update** button. It opens the extension's Market page, where the usual checks run. If the catalogue has no version that meets the requirement, the item says so.
- Built-in names and folders you made by hand are never replaced.
- Two authors can use the same id. The first keeps it. A later one is listed as `<owner>-<id>`. The lock file and the install count use that name. It still installs into `~/.ultimate/extensions/<id>/`, because Ultimate loads an extension only from a folder with its own name. So only one of the two can be installed at a time.
- An extension without `ultimate.json` is fine: the registry infers it. Its permissions show as "Detected from the code", not "Declared".

- An extension can be **built for a fork** of Ultimate (`fork` in the catalogue). It shows a "not checked" tag, and Install or Update asks first when none of your git remotes names that fork.

Listings are not reviewed. Extensions run with your full rights.

The catalogue URL is a user setting: `{ "marketplace": { "catalogue": "https://…/catalogue/v1.json" } }` in `~/.ultimate/settings.json` (an absolute path or a `file://` URL works too). The default is `https://ultimate-extensions.pages.dev/catalogue/v1.json`; `stats.json` is read from the same base. The last good copy is cached and shown with its fetch time.

## Install count (opt in)

The Market asks once: "Count this install?" Nothing is sent before you say yes, and nothing is sent after a no.

- After a successful install or update, the Market sends one ping to `https://ultimate-extensions-installs.maros-pekarik.workers.dev/ping`.
- The ping holds four fields: the extension `id`, its `version`, a random `install` id and the `event` (`install` or `update`). It holds no project data and no user data.
- The install id is a random UUID in `~/.ultimate/marketplace-install-id`. It is made on first use.
- A failed ping never stops an install.
- To turn it off, use the "Count my installs" switch in the Market. You can also set `{ "marketplace": { "countInstalls": false } }` in `~/.ultimate/settings.json`. Delete the key to be asked again.
- `marketplace.installsUrl` replaces the ping URL (for tests).
- Details: https://ultimate-extensions.pages.dev/policy/#privacy

The list shows the install count when the counter has one, and the download count if not. The detail page shows both.
