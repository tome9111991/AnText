# AnText 📝

AnText is a minimalist, distraction-free text and code editor for Android, built with **React Native** and **Expo**. The project's goal is to provide a clean and focused environment for reading and editing text files directly on your device.

## ✨ Features

- **Distraction-Free Design:** A minimalist UI that keeps the focus on the text.
- **File Management:** Open and edit any text or code files from local storage.
- **Secure Saving:** Support for the Android Storage Access Framework (SAF) to securely write files back.
- **Syntax Highlighting:** Per-language highlighting for common code and config files.
- **Dark Design:** A dark theme that is easy on the eyes.

## 🚀 Getting Started

### Prerequisites

Make sure you have [Node.js](https://nodejs.org/) installed.

### Installation

1. Clone (or download) this repository.
2. Install dependencies:
   ```bash
   npm install
   ```

### Running the App

Start the Expo development server:

```bash
npx expo start
```

You can then open the app via the **Expo Go** app on your smartphone (by scanning the QR code) or in an Android emulator (`npm run android`). Opening files from a file manager only works in a built APK.

## 🛠 Tech Stack

- **Framework:** [Expo](https://expo.dev/) / React Native
- **Navigation:** [Expo Router](https://docs.expo.dev/router/introduction/) (File-based Routing)
- **Language:** TypeScript / JavaScript
- **Icons:** Expo Vector Icons (Ionicons)
- **Editor:** [CodeMirror 6](https://codemirror.net/) running in a WebView

## 📁 Project Structure

- `/app`: Contains the screens (Home, Editor, Settings) and the root layout.
- `/src`: Core logic for file access (`storage.js`), the theme, settings and UI components such as the editor menu.
- `/editor-web`: Source of the CodeMirror 6 editor that runs inside the WebView.

### Editor bundle

The editor in `/editor-web` is bundled with esbuild into `src/components/CodeMirrorBundle.ts`
(a core bundle plus one small bundle per language, only the one for the open file is loaded).
After changing anything in `/editor-web` or updating `@codemirror/*` packages, rebuild it:

```bash
npm run build:editor
```

## 📝 License

This project is licensed under the [MIT License](LICENSE.md).
