# text-size

Bigger text on touch screens (17px folded, 18px unfolded), a "Text size" command to pick 14-22px, and a 70ch cap on chat prose on wide screens.

The chosen size is global: it lives in `~/.ultimate/text-size.json` as `{ "phone": 19, "tablet": null, "desktop": null }` and every open project polls it every 2 s. The key is the device type: `phone` (touch, narrower than 45rem), `tablet` (touch, wider) or `desktop` (fine pointer), so a phone and a desktop keep different sizes. `null` is the default for that screen. "Reset to default" sets it back to `null`. `localStorage` keeps the last applied size so the first paint is right.
