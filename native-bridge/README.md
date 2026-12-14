Connects Ultimate's pages to the Android app (`~/Projects/ultimate-android`), which shows them in a WebView and injects `window.UltimateNative`. Without that object the extension does nothing.

- **Push:** the app has no Web Push, so the page asks the app for a UnifiedPush subscription (`pushSubscribe` with the VAPID key from the push extension), hands it to the push extension's `subscribe` action, and reports presence so a visible app gets no notification. Answered notifications close through `closeNotifications`.
- **Share:** the app opens `/?share=native`. The page takes the share (`takeShare`), opens the project's @ultimate and puts the text in its composer and the files in as a drop. The app's "Note" choice does not use the page.

The port protocol is `{ id, call, args }` → `{ id, result }` or `{ id, error }`; `info` lists capabilities (`push`, `share`, `theme`). Personal extension, loads in every project. Needs the push extension enabled.

## Example

There is nothing to click. In the Android app's WebView, `window.UltimateNative` exists, so the page registers for push on start. In a desktop browser the extension does nothing, so there is no picture.
