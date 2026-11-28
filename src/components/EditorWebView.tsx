import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { COLORS } from '../theme';
import { CODE_MIRROR_CORE, CODE_MIRROR_LANGUAGES } from './CodeMirrorBundle';
import { languageForFile } from './editorLanguages';

// The editor itself is CodeMirror 6, running inside this WebView.
// Its source is in editor-web/editor.js; rebuild the bundle with `npm run build:editor`.

interface Props {
    initialContent: string;
    fileName?: string;
    isWordWrap: boolean;
    showLineNumbers: boolean;
    isCodeFile: boolean;
    onDirty: () => void;
    onSaveRequested: (content: string) => void;
    onCopyContent: (content: string) => void;
    /** Called when word wrap was turned off automatically because the file has extremely long lines. */
    onWordWrapAutoDisabled?: () => void;
}

// Large strings are moved between React Native and the WebView in pieces.
// A single multi-megabyte injectJavaScript / postMessage call freezes or crashes the WebView.
const CHUNK_SIZE = 256 * 1024;

// Split text into chunks without cutting a UTF-16 surrogate pair in half.
const splitIntoChunks = (text: string, size: number): string[] => {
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

export interface EditorWebViewRef {
    requestSave: () => void;
    setContent: (text: string) => void;
    undo: () => void;
    redo: () => void;
    copyAll: () => void;
    selectAll: () => void;
    clear: () => void;
    moveCursorLeft: () => void;
    moveCursorRight: () => void;
    pasteText: (text: string) => void;
    copySelection: () => void;
    cutSelection: () => void;
    toggleSearch: () => void;
}

// react-native-webview declares `class WebView<P = undefined>` with props `WebViewProps & P`;
// with the default P that collapses to `never`, so the type parameter is given explicitly.
type WebViewInstance = WebView<object>;

export const EditorWebView = forwardRef<EditorWebViewRef, Props>((props, ref) => {
    const webviewRef = useRef<WebViewInstance>(null);
    const [isReady, setIsReady] = useState(false);
    const [isContentLoading, setIsContentLoading] = useState(true);
    const incomingChunks = useRef<Map<string, string[]>>(new Map());

    const run = (script: string) => {
        webviewRef.current?.injectJavaScript(`${script}; true;`);
    };

    const sendContent = (text: string) => {
        if (!webviewRef.current) return;
        setIsContentLoading(true);
        run('window.beginContent()');
        for (const chunk of splitIntoChunks(text || '', CHUNK_SIZE)) {
            run(`window.appendContent(${JSON.stringify(chunk)})`);
        }
        run('window.endContent()');
    };

    useEffect(() => {
        if (isReady) run(`window.setWordWrap(${props.isWordWrap})`);
    }, [props.isWordWrap, isReady]);

    useEffect(() => {
        if (isReady) run(`window.setShowLineNumbers(${props.showLineNumbers})`);
    }, [props.showLineNumbers, isReady]);

    useEffect(() => {
        if (isReady && props.initialContent !== undefined) {
            sendContent(props.initialContent);
        }
        // Only once the WebView is ready; later reloads go through setContent().
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isReady]);

    useImperativeHandle(ref, () => ({
        requestSave: () => run('window.requestSave()'),
        setContent: (text: string) => sendContent(text),
        undo: () => run('window.editorUndo()'),
        redo: () => run('window.editorRedo()'),
        copyAll: () => run('window.requestCopyAll()'),
        selectAll: () => run('window.editorSelectAll()'),
        clear: () => run('window.clearAll()'),
        moveCursorLeft: () => run('window.moveCursor(-1)'),
        moveCursorRight: () => run('window.moveCursor(1)'),
        pasteText: (text: string) => run(`window.pasteText(${JSON.stringify(text)})`),
        copySelection: () => run('window.requestSelectionForCopy()'),
        cutSelection: () => run('window.requestSelectionForCut()'),
        toggleSearch: () => run('window.toggleSearch()'),
    }));

    const onMessage = (event: any) => {
        try {
            let data = JSON.parse(event.nativeEvent.data);

            // Reassemble large payloads that were sent in chunks.
            if (data.type === 'chunk') {
                const parts = incomingChunks.current.get(data.id) || [];
                parts[data.index] = data.data;
                incomingChunks.current.set(data.id, parts);
                if (parts.filter(p => p !== undefined).length < data.total) return;
                incomingChunks.current.delete(data.id);
                data = { type: data.kind, content: parts.join('') };
            }

            if (data.type === 'ready') {
                setIsReady(true);
            } else if (data.type === 'contentLoaded') {
                setIsContentLoading(false);
            } else if (data.type === 'wrapAutoDisabled') {
                props.onWordWrapAutoDisabled?.();
            } else if (data.type === 'dirty') {
                props.onDirty();
            } else if (data.type === 'save') {
                props.onSaveRequested(data.content);
            } else if (data.type === 'copy') {
                props.onCopyContent(data.content);
            }
        } catch (e) {
            console.error("WebView message parse error", e);
        }
    };

    // The HTML is built once; later setting changes are sent with injectJavaScript.
    const initialSettings = useRef({
        isWordWrap: props.isWordWrap,
        showLineNumbers: props.showLineNumbers,
        isCodeFile: props.isCodeFile,
        fileName: props.fileName,
    }).current;

    const htmlContent = useMemo(() => {
        const language = languageForFile(initialSettings.fileName);
        const languageBundle = language ? CODE_MIRROR_LANGUAGES[language.group] : undefined;
        const config = {
            wordWrap: initialSettings.isWordWrap,
            lineNumbers: initialSettings.showLineNumbers,
            isCodeFile: initialSettings.isCodeFile,
            language: languageBundle ? language : null,
            colors: COLORS,
            chunkSize: CHUNK_SIZE,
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
    }, [initialSettings]);

    return (
        <View style={styles.container}>
            <WebView<object>
                ref={webviewRef}
                originWhitelist={['*']}
                source={{ html: htmlContent }}
                onMessage={onMessage}
                bounces={false}
                scrollEnabled={false}
                showsHorizontalScrollIndicator={false}
                showsVerticalScrollIndicator={false}
                overScrollMode="never"
                keyboardDisplayRequiresUserAction={false}
                hideKeyboardAccessoryView={true}
                textZoom={100}
            />
            {(!isReady || isContentLoading) && (
                <View style={styles.loadingContainer}>
                    <ActivityIndicator size="large" color={COLORS.primary} />
                </View>
            )}
        </View>
    );
});

EditorWebView.displayName = 'EditorWebView';

const styles = StyleSheet.create({
    container: {
        flex: 1,
        position: 'relative',
    },
    loadingContainer: {
        ...StyleSheet.absoluteFill,
        backgroundColor: COLORS.background,
        justifyContent: 'center',
        alignItems: 'center',
    }
});
