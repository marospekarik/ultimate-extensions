![The sidebar drawer opened by a swipe on a phone](screenshot.webp)

Swipe to open the drawers on a phone: a swipe right opens the sidebar, a swipe left opens the panels. Closing a drawer by swipe stays with the core.

A swipe counts when it moves more than 10 px sideways, clearly more than it moves up or down (ratio 1.5), and then goes past 64 px or faster than 0.4 px/ms. It is ignored when it starts in an input, a dialog or menu, a horizontally scrolling element, or while text is selected, and when a drawer is already open.

Personal extension: lives in `~/.ultimate/extensions/swipe-drawers/`. It replaces the open-by-swipe the fork had before v2 (`web/src/app/swipe.ts`) and does nothing on a tablet or desktop. Turn it off with `{ "extensions": { "disable": ["swipe-drawers"] } }`.
