import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { COLORS } from '../theme';
import { buildEditorHtml, CHUNK_SIZE, createChunkAssembler, splitIntoChunks } from './editorHtml';

// The editor itself is CodeMirror 6, running inside this WebView.
// Its source is in editor-web/editor.js; rebuild the bundle with `npm run build:editor`.

interface Props {
    initialContent: string;
    fileName?: string;
    isWordWrap: boolean;
    showLineNumbers: boolean;
    isCodeFile: boolean;
    /** Reports whether the document differs from the last saved/loaded state. */
    onDirtyChange: (dirty: boolean) => void;
    /** `version` must be passed to markSaved() once the content was written. */
    onSaveRequested: (content: string, version: number) => void;
    onCopyContent: (content: string) => void;
    /** Called when word wrap was turned off automatically because the file has extremely long lines. */
    onWordWrapAutoDisabled?: () => void;
}

export interface EditorWebViewRef {
    requestSave: () => void;
    markSaved: (version: number) => void;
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
    const [assembleChunks] = useState(createChunkAssembler);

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
        markSaved: (version: number) => run(`window.markSaved(${Number(version)})`),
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
            // Large payloads arrive in chunks; null until all of them are there.
            const data = assembleChunks(JSON.parse(event.nativeEvent.data));
            if (!data) return;

            if (data.type === 'ready') {
                setIsReady(true);
            } else if (data.type === 'contentLoaded') {
                setIsContentLoading(false);
            } else if (data.type === 'wrapAutoDisabled') {
                props.onWordWrapAutoDisabled?.();
            } else if (data.type === 'dirty') {
                props.onDirtyChange(!!data.dirty);
            } else if (data.type === 'save') {
                props.onSaveRequested(data.content, data.version);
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

    const htmlContent = useMemo(() => buildEditorHtml(initialSettings), [initialSettings]);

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
