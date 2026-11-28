# AnText

Android text/code editor built with Expo (expo-router). The editor itself is CodeMirror 6 running
inside a WebView; React Native and the WebView talk through `injectJavaScript` / `postMessage`.

- `app/` – screens (`index` home, `editor`, `settings`), `+native-intent.tsx` for file intents
- `src/storage.js` – reading/writing files (expo-file-system, Storage Access Framework)
- `src/textEncoding.js` – detects a file's encoding (UTF-8, UTF-16, Windows-1252) so it is saved back unchanged
- `src/components/EditorWebView.tsx` – React Native side of the editor bridge
- `src/components/editorHtml.ts` – builds the editor page; chunking helpers shared with the tests
- `editor-web/editor.js` – the editor page itself (runs in the WebView, not in React Native)
- `src/components/CodeMirrorBundle.ts` – **generated** by `npm run build:editor`, never edit by hand

## Commands

```sh
npm test              # Jest: UI of the screens, logic, storage (mocked file system), URL handling
npm run test:editor   # rebuilds the editor bundle, then Playwright tests of the editor page in Chromium
npm run test:all      # both
npx tsc --noEmit      # type check
npm run lint
```

First-time setup for the editor tests: `npx playwright install chromium`.

## Testing

Run `npm run test:all`, `npx tsc --noEmit` and `npm run lint` after every change, and add or adjust a
test for each behaviour you change.

- **Editor behaviour** (typing, dirty state, save, copy/cut/paste, line endings, large files, word wrap,
  syntax highlighting): `tests/editor-web/`. `harness.ts` loads the real editor HTML and plays the
  React Native side (`load`, `save`, `call('markSaved', v)`, `select`, `type`, `messagesOfType`).
  The tests use the generated bundle, which `test:editor` rebuilds first.
- **UI and operation** (buttons, dialogs, save flow, unsaved-changes prompt, menu, settings, opening
  files): `__tests__/ui/` with React Native Testing Library. The WebView is replaced by a fake editor,
  the router and `src/storage` are mocked. Find elements by their `accessibilityLabel` — every icon
  button needs one (also for screen readers).
- **Pure logic and storage**: `__tests__/` (Jest, preset `jest-expo/android`, config in `jest.config.js`).
  Native modules are mocked with `jest.mock`.
- **Visual check**: the screenshot test writes `test-results/**/editor-code-file.png`; open it to look at
  the result.
- **Not covered by automated tests** (needs a device or emulator): real file permissions and SAF dialogs,
  opening files from a file manager, the soft keyboard, layout and looks of the screens. Say so
  when a change touches these instead of claiming it is tested.

## Gotchas

- expo-router 58 ships its own copy of React Navigation: import navigation hooks, `ThemeProvider`,
  `DarkTheme` etc. from `expo-router`, not from `@react-navigation/*`.
- `useLocalSearchParams` already decodes params; do not `decodeURIComponent` file URIs again.
- When changing the bridge protocol, update both `editor-web/editor.js` and `EditorWebView.tsx`
  (and the harness if needed), then run `npm run build:editor`.
- React Native Testing Library is v14: `render`, `fireEvent` and `act` are async and must be awaited.
  Docs for the installed version: `node_modules/@testing-library/react-native/docs/`.
- Native modules without a Jest mock (AsyncStorage, ToastAndroid) are mocked in `jest.setup.js`.
- Never run `npm audit fix --force` or `npx expo install … -- --save-dev`: both have downgraded
  Expo 58 to 52 in this project. Install dev tools with `npm install --save-dev`.
- CI (`.github/workflows/build-apk.yml`) uses `npm ci`: dependencies must be added with npm so that
  `package-lock.json` stays in sync.
