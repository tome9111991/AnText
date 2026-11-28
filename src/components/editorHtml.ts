// Builds the HTML page that hosts the CodeMirror editor inside the WebView.
// Kept free of React Native imports so the exact same page can be loaded in a browser
// by the editor tests (tests/editor-web).
import { COLORS } from '../theme';
import { CODE_MIRROR_CORE, CODE_MIRROR_LANGUAGES } from './CodeMirrorBundle';
import { languageForFile } from './editorLanguages';

// Large strings are moved between React Native and the WebView in pieces.
// A single multi-megabyte injectJavaScript / postMessage call freezes or crashes the WebView.
export const CHUNK_SIZE = 256 * 1024;

// Split text into chunks without cutting a UTF-16 surrogate pair in half.
export const splitIntoChunks = (text: string, size: number): string[] => {
    const chunks: string[] = [];
    let start = 0;
    while (start < text.length) {
        let end = Math.min(start + size, text.length);
        if (end < text.length) {
            const code = text.charCodeAt(end - 1);
            if (code >= 0xd800 && code <= 0xdbff) end++;
        }
        chunks.push(text.slice(start, end));
        start = end;
    }
    return chunks;
};

/**
 * Reassembles messages from the WebView. Large payloads (save, copy all) arrive as
 * { type: 'chunk', id, kind, meta, index, total, data } messages. Returns the complete
 * message, or null while chunks are still missing.
 */
export function createChunkAssembler() {
    const pending = new Map<string, string[]>();
    return (data: any): any | null => {
        if (!data || data.type !== 'chunk') return data;
        const parts = pending.get(data.id) || [];
        parts[data.index] = data.data;
        pending.set(data.id, parts);
        if (parts.filter((p) => p !== undefined).length < data.total) return null;
        pending.delete(data.id);
        return { ...data.meta, type: data.kind, content: parts.join('') };
    };
}

export interface EditorHtmlOptions {
    fileName?: string;
    isWordWrap: boolean;
    showLineNumbers: boolean;
    isCodeFile: boolean;
    chunkSize?: number;
}

export function buildEditorHtml(options: EditorHtmlOptions): string {
    const language = languageForFile(options.fileName);
    const languageBundle = language ? CODE_MIRROR_LANGUAGES[language.group] : undefined;
    const config = {
        wordWrap: options.isWordWrap,
        lineNumbers: options.showLineNumbers,
        isCodeFile: options.isCodeFile,
        language: languageBundle ? language : null,
        colors: COLORS,
        chunkSize: options.chunkSize ?? CHUNK_SIZE,
    };
    // "<" is escaped so the JSON can never close the script tag.
    const configJson = JSON.stringify(config).replace(/</g, '\\u003c');

    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=0" />
    <style>
        body, html {
            margin: 0; padding: 0; width: 100%; height: 100%;
            background-color: ${COLORS.background}; color: ${COLORS.text};
            overflow: hidden;
            overscroll-behavior: none;
        }
        /* Large scrollbar thumb that is easy to grab with a finger, visible while scrolling */
        ::-webkit-scrollbar { width: 24px; height: 24px; }
        ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
        ::-webkit-scrollbar-thumb {
            background-color: transparent;
            border-radius: 12px;
            border: 6px solid transparent;
            background-clip: padding-box;
            min-height: 44px;
            min-width: 44px;
            transition: background-color 0.3s ease;
        }
        body.is-scrolling ::-webkit-scrollbar-thumb,
        ::-webkit-scrollbar-thumb:hover {
            background-color: ${COLORS.textHint}D9;
        }
        ::-webkit-scrollbar-thumb:active {
            background-color: ${COLORS.primary} !important;
        }
    </style>
</head>
<body>
    <script>window.__EDITOR_CONFIG__ = ${configJson};</script>
    <script>${CODE_MIRROR_CORE}</script>
    ${languageBundle ? `<script>${languageBundle}</script>` : ''}
</body>
</html>`;
}
