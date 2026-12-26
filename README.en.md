# hevilking's Browser Home

[简体中文](README.md) | **English** | [Changelog](CHANGELOG.md)

A simple, lightweight, and highly customizable browser start page extension.

## Features

- **Custom backgrounds**: A local image library and online wallpaper sources (Bing daily wallpapers and Picsum), with adjustable blur, brightness, saturation, and other filters.
- **Multiple search engines**: Google, Bing, Baidu, and DuckDuckGo, with search suggestions and history.
- **Shortcut management**: Add shortcuts, edit or delete them from a right-click menu, drag to reorder, import, and export, with search filtering and duplicate URL detection.
- **Chinese and English interface**: Simplified Chinese by default, with English available in Settings. Translations cover forms, messages, and accessibility labels.
- **Minimal and fast**: Built with plain HTML, CSS, and JavaScript for fast loading.

## Interface language

- Click the gear icon to open **Settings**, then choose **简体中文** or **English** under **General → Language** at the top. The interface uses Simplified Chinese on first use and remembers your saved choice afterward.
- The entire page previews the selected language immediately, without a reload. Click **Save** to keep it; cancelling or closing settings restores the previous language. **Reset defaults** also previews the interface in Chinese.
- Changing the language preserves your search text, cursor position, shortcut names, image file names, and unsaved settings. Language, shortcut appearance, and background preferences are saved together; if saving fails, you can retry or cancel.
- UI text is maintained in `js/i18n/zh-CN.js` and `js/i18n/en.js`. Messages support parameters and plural forms, with missing translations falling back to Chinese.

## Background and appearance

- Click the gear icon to open the settings drawer, organized into background source, auto rotation, appearance, and local library sections. Advanced adjustments are collapsed by default.
- Changes are previewed live and saved only when you click **Save**. Cancelling or closing settings restores the previous values and wallpaper. Clicking outside the drawer does not close it while there are unsaved changes.
- Auto rotation pauses during previews, and adjusting filters keeps the current image. Rotation and image filter controls appear only for image background modes.
- Sliders and numeric inputs stay in sync. Rotation offers preset intervals and a custom interval in seconds; solid colors support hexadecimal values, and gradients offer six presets.
- **Reset defaults** previews the default settings first. Click **Save** to keep them.
- Adding or deleting library images is saved immediately and independently of the settings draft, so cancelling settings does not undo these operations. Images stay on this device, with limits of 8 MB per image, 80 MB in total, and 30 images.

## Switching search engines

- The search bar and shortcut area share a light frosted surface, subtle white borders, and soft shadows for a consistent floating appearance. The search bar highlights its border on focus. History and suggestions open at the full width of the bar.
- Click the current engine on the left side of the search box to open the dropdown, then click an option to switch immediately. Click outside or click the trigger again to close it.
- Your selected engine is remembered automatically. Switching preserves the search text and cursor selection, then returns focus to the input so you can continue searching.
- The engine menu, search history, and suggestions are shown one at a time. Switching engines refreshes suggestions for the newly selected engine.
- Turn search history on or off under **Settings → General**. Changes are saved immediately and are kept when you cancel settings. Turning it off preserves existing records, and you can enable it again at any time.

## Shortcut actions and reordering

- Under **Settings → Shortcuts**, choose **Standard (60 px)** or **Prominent (72 px)** folder size; Prominent is the default. Folders always occupy one cell and preserve the number of columns, with names aligned within each row.
- Adjust the shortcut area width with a slider or enter a percentage from **40% to 100%** in 1% steps. The default is **55% of the available window width**, so you can find a width that feels comfortable. Compact areas retain enough room for the controls, and narrow screens use the full available width. Appearance changes preview instantly and persist after saving. Cancelling or closing restores the previous settings; **Reset defaults** also resets appearance. Previous width presets are automatically converted to percentages.
- Adjust the shortcut area's maximum height with a slider or enter a percentage from **30% to 100%** in 1% steps, with **95%** as the default. It uses the available space below the search bar while preserving the bottom page spacing. The area shrinks naturally with fewer items and scrolls internally when there are more. Previous settings receive the default maximum height automatically.
- Right-click a website card to open an actions menu next to the pointer, then choose **Edit**, **Move to…**, or **Delete**. Click outside the menu, press Esc, or scroll the list to close it.
- With a card focused, press Shift+F10 or the Menu key to open the same menu; use the arrow keys to choose, Enter to confirm, and Esc to return focus to the card.
- Adding and editing shortcuts use the same dark form. You can cancel or click the backdrop to close it. The name field receives focus when the form opens, and focus returns to the original location when it closes.
- Hover over or click the reorder icon at the top right to see mouse instructions in a tooltip. Click it again or click outside to close the tooltip.
- Hold the left mouse button to drag a card, then release to place it. A placeholder shows the drop position as you move. You can drag across rows, drop in empty space after the last card, and scroll automatically near the edges.
- On touchscreens, press and hold for about 250 milliseconds before dragging. Holding still for about 500 milliseconds opens the edit, move, and delete menu. Swiping before the long press completes still scrolls the list.
- Releasing the mouse outside the list cancels reordering. A temporary status appears beside the heading while you drag. After reordering, a floating **Undo** prompt appears at the bottom of the page for 5 seconds without taking up space in the card layout. Hovering over or focusing **Undo** pauses the dismissal timer.
- Reordering is paused while the shortcut search contains a query, and the tooltip explains why. Click **×** in the search field to clear it. Edit, move, and delete actions still affect the correct website while filtering.

## Folders and organization

- Click **+** to add a shortcut or create a folder. Folder names use an in-page form that supports cancellation and retrying after a failed save.
- Choose **Move to…** from a website's context menu to move it to Home, an existing folder, or a new folder created in the same action. The add and edit forms also include a **Location** selector.
- Folder cards use a tabbed outline, preview their first four website icons, and show a website count in a badge. The panel opens near its folder, usually below it, and moves above when space is limited. On narrow screens it uses the shortcut area's width.
- The panel surface expands from the folder icon while its contents fade in at their normal size. The close button or Esc returns it to the icon; switching folders continues from the current panel position.
- The open folder stays highlighted while Home scrolling and background websites are temporarily disabled. Clicking the background only closes the folder and preserves Home nodes and scroll position. The toolbar, menus, forms, and Undo remain available.
- Add, edit, delete, and reorder websites inside the open folder. Folders support one level under Home; nested folders are not supported.
- Drop near a card's edge to reorder. Hold over the center of a folder for about 400 milliseconds, then release after the highlighted move hint appears. **Move to…** provides the same operation without dragging.
- Folder menus offer renaming and **Dissolve and keep websites**. Dissolving puts the websites back at the folder's original Home position. Moves and dissolves have a 5-second **Undo** prompt; undo never overwrites newer data from another page.
- Search includes all websites and identifies their folder. Searching temporarily hides the open folder; clearing search restores it and its scroll position.
- Import and export retain the existing `name/url` format. Export includes every website but does not preserve folder structure. Imported websites are added to Home.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for the change history of each release.

## Installation

### Local installation

1. Clone this repository, or download and extract it locally.
2. Open your browser's extension management page.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the project's root directory.

### Online installation

Install [hevilking's Browser Home](https://microsoftedge.microsoft.com/addons/detail/hdhnemiamgpfghgnlkmkolojlhekmimd) from the extension store.

## Automated tests

Test dependencies are used only during development. The browser extension runs without Node.js or npm packages.

```powershell
npm ci
npm run test:browser:install
npm test
npm run test:browser
```

Run `npm run test:browser -- --artifacts test-results/browser` to save screenshots locally. Test artifacts are ignored by Git.

## License

This project is open source under the [MIT License](LICENSE).
