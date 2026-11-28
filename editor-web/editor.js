// CodeMirror 6 editor that runs inside the React Native WebView.
// Bundled by scripts/build-editor.mjs into src/components/CodeMirrorBundle.ts.
// Do not import this file from the app: it runs in the browser, not in React Native.
//
// Expects window.__EDITOR_CONFIG__ = { wordWrap, lineNumbers, language, isCodeFile, colors, chunkSize }
// Talks to React Native through window.ReactNativeWebView.postMessage (see EditorWebView.tsx).
//
// Languages are separate bundles (see scripts/build-editor.mjs). Only the one needed for the
// open file is loaded; it registers itself in window.__CM_LANGUAGES[group].

import * as cmAutocomplete from '@codemirror/autocomplete';
import * as cmLanguage from '@codemirror/language';
import * as cmState from '@codemirror/state';
import * as cmView from '@codemirror/view';
import * as lezerCommon from '@lezer/common';
import * as lezerHighlight from '@lezer/highlight';
import * as lezerLr from '@lezer/lr';

import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import {
    cursorCharLeft, cursorCharRight, defaultKeymap, history, historyKeymap,
    indentWithTab, redo, selectAll, undo,
} from '@codemirror/commands';
import {
    bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, syntaxHighlighting,
} from '@codemirror/language';
import { closeSearchPanel, highlightSelectionMatches, openSearchPanel, search, searchKeymap, searchPanelOpen } from '@codemirror/search';
import { Compartment, EditorState } from '@codemirror/state';
import {
    EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

// Shared with the language bundles, which must use the same module instances.
window.__CM = {
    '@codemirror/autocomplete': cmAutocomplete,
    '@codemirror/language': cmLanguage,
    '@codemirror/state': cmState,
    '@codemirror/view': cmView,
    '@lezer/common': lezerCommon,
    '@lezer/highlight': lezerHighlight,
    '@lezer/lr': lezerLr,
};

const config = window.__EDITOR_CONFIG__ || {};
const C = config.colors || {};
const CHUNK_SIZE = config.chunkSize || 256 * 1024;

// Lines longer than this are expensive to render wrapped. Without wrapping,
// CodeMirror 6 only draws the visible part of a long line.
const LONG_LINE_LIMIT = 5000;
// Above this size syntax highlighting is skipped to keep the editor responsive.
const MAX_HIGHLIGHT_SIZE = 5 * 1024 * 1024;

function post(msg) {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(msg));
}

// --- Theme -------------------------------------------------------------------

const editorTheme = EditorView.theme({
    '&': {
        height: '100%',
        backgroundColor: C.background,
        color: C.text,
        fontSize: '14px',
    },
    '.cm-scroller': {
        fontFamily: config.isCodeFile ? 'monospace' : 'sans-serif',
        lineHeight: '1.5',
    },
    '.cm-content': {
        caretColor: C.primary,
        padding: '4px 0',
    },
    '.cm-line': { padding: '0 6px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-gutters': {
        backgroundColor: C.surface,
        color: C.textHint,
        borderRight: `1px solid ${C.border}`,
    },
    '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,0.04)' },
    '.cm-activeLineGutter': { backgroundColor: C.surfaceHighlight, color: C.text },
    '.cm-foldPlaceholder': { backgroundColor: C.surfaceHighlight, border: 'none', color: C.textSecondary },
    '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
        backgroundColor: 'rgba(187,134,252,0.25)',
        outline: '1px solid rgba(187,134,252,0.5)',
    },
    '.cm-selectionMatch': { backgroundColor: 'rgba(3,218,198,0.18)' },
    '.cm-searchMatch': { backgroundColor: 'rgba(255,200,0,0.25)', outline: '1px solid rgba(255,200,0,0.5)' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgba(187,134,252,0.45)' },

    // Search panel, enlarged for touch.
    '.cm-panels': { backgroundColor: C.surface, color: C.text, fontFamily: 'sans-serif' },
    '.cm-panel.cm-search input[type=checkbox]': { width: '18px', height: '18px', verticalAlign: 'middle' },
    '.cm-panels.cm-panels-top': { borderBottom: `1px solid ${C.border}` },
    '.cm-panel.cm-search': { padding: '8px 36px 8px 8px', fontSize: '14px' },
    '.cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label': {
        fontSize: '14px',
        margin: '3px',
    },
    '.cm-textfield': {
        backgroundColor: C.background,
        color: C.text,
        border: `1px solid ${C.border}`,
        borderRadius: '6px',
        padding: '6px 8px',
        minWidth: '40%',
    },
    '.cm-textfield:focus': { borderColor: C.primary, outline: 'none' },
    '.cm-button': {
        backgroundImage: 'none',
        backgroundColor: C.surfaceHighlight,
        color: C.text,
        border: `1px solid ${C.border}`,
        borderRadius: '6px',
        padding: '6px 10px',
    },
    '.cm-button:active': { backgroundColor: C.primary, color: '#000' },
    '.cm-panel.cm-search [name=close]': {
        color: C.textSecondary,
        fontSize: '24px',
        padding: '4px 10px',
        top: '4px',
        right: '0',
    },
}, { dark: true });

const highlightStyle = HighlightStyle.define([
    { tag: [t.keyword, t.moduleKeyword, t.controlKeyword, t.operatorKeyword], color: '#C792EA' },
    { tag: [t.definitionKeyword, t.modifier], color: '#C792EA' },
    { tag: [t.string, t.special(t.string), t.regexp], color: '#C3E88D' },
    { tag: [t.number, t.bool, t.null, t.atom], color: '#F78C6C' },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: '#6A737D', fontStyle: 'italic' },
    { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#82AAFF' },
    { tag: [t.definition(t.variableName), t.definition(t.propertyName)], color: '#EEFFFF' },
    { tag: [t.typeName, t.className, t.namespace], color: '#FFCB6B' },
    { tag: [t.propertyName, t.attributeName], color: '#B2CCD6' },
    { tag: [t.tagName, t.angleBracket], color: '#F07178' },
    { tag: [t.operator, t.punctuation, t.separator], color: '#89DDFF' },
    { tag: [t.meta, t.annotation, t.processingInstruction], color: '#FFCB6B' },
    { tag: t.invalid, color: '#FF5370' },
    { tag: t.heading, color: '#82AAFF', fontWeight: 'bold' },
    { tag: t.strong, fontWeight: 'bold' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.strikethrough, textDecoration: 'line-through' },
    { tag: [t.link, t.url], color: '#89DDFF', textDecoration: 'underline' },
    { tag: t.quote, color: '#B3B3B3', fontStyle: 'italic' },
    { tag: t.monospace, color: '#C3E88D' },
]);

// --- State ---------------------------------------------------------------------

const wrapCompartment = new Compartment();
const lineNumbersCompartment = new Compartment();
const languageCompartment = new Compartment();

let wordWrap = !!config.wordWrap;
let showLineNumbers = !!config.lineNumbers;
let lineSeparator = '\n';
let isDirty = false;
// Counts document changes. A save reports the version it captured, so edits made while
// the save was still running keep the document marked as dirty (see window.markSaved).
let docVersion = 0;
let language; // resolved lazily, after the language bundle has run

function getLanguage() {
    if (language === undefined) {
        language = null;
        const spec = config.language;
        const factory = spec && window.__CM_LANGUAGES && window.__CM_LANGUAGES[spec.group];
        if (factory) {
            try {
                language = factory(spec.options || {});
            } catch (e) {
                console.error('Failed to load language', e);
            }
        }
    }
    return language;
}

const lineNumberExtensions = () => (showLineNumbers ? [lineNumbers(), highlightActiveLineGutter(), foldGutter()] : []);

function buildExtensions(highlight) {
    return [
        history(),
        highlightSpecialChars(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        bracketMatching(),
        indentOnInput(),
        config.isCodeFile ? closeBrackets() : [],
        syntaxHighlighting(highlightStyle, { fallback: true }),
        search({ top: true }),
        keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...foldKeymap,
            indentWithTab,
        ]),
        EditorState.tabSize.of(4),
        wrapCompartment.of(wordWrap ? EditorView.lineWrapping : []),
        lineNumbersCompartment.of(lineNumberExtensions()),
        languageCompartment.of(highlight && getLanguage() ? getLanguage() : []),
        EditorView.contentAttributes.of({ autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }),
        editorTheme,
        EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            docVersion++;
            if (!isDirty) {
                isDirty = true;
                post({ type: 'dirty', dirty: true });
            }
        }),
    ];
}

const view = new EditorView({
    state: EditorState.create({ doc: '', extensions: buildExtensions(false) }),
    parent: document.body,
});
window.view = view;

// Fade-in scrollbar while scrolling (styled in EditorWebView.tsx).
let scrollTimeout;
view.scrollDOM.addEventListener('scroll', () => {
    document.body.classList.add('is-scrolling');
    clearTimeout(scrollTimeout);
    scrollTimeout = setTimeout(() => document.body.classList.remove('is-scrolling'), 800);
}, { passive: true });

// --- Helpers -------------------------------------------------------------------

function longestLine(text) {
    let max = 0, prev = 0, idx;
    while ((idx = text.indexOf('\n', prev)) !== -1) {
        if (idx - prev > max) max = idx - prev;
        prev = idx + 1;
    }
    return Math.max(max, text.length - prev);
}

// Send the document to React Native in chunks, without first building one huge string.
function postDocument(kind, meta) {
    const doc = view.state.doc;
    const id = Date.now() + '-' + Math.random();
    const chunks = [];
    let pos = 0;
    while (pos < doc.length) {
        let end = Math.min(pos + CHUNK_SIZE, doc.length);
        if (end < doc.length) {
            const code = doc.sliceString(end - 1, end).charCodeAt(0);
            if (code >= 0xd800 && code <= 0xdbff) end++;
        }
        chunks.push(doc.sliceString(pos, end, lineSeparator));
        pos = end;
    }
    if (chunks.length === 0) chunks.push('');
    for (let i = 0; i < chunks.length; i++) {
        post({ type: 'chunk', id, kind, meta, index: i, total: chunks.length, data: chunks[i] });
    }
}

function selectedText() {
    const { state } = view;
    return state.selection.ranges
        .filter((r) => !r.empty)
        .map((r) => state.doc.sliceString(r.from, r.to, lineSeparator))
        .join(lineSeparator);
}

// --- API used by React Native --------------------------------------------------

let incoming = [];
window.beginContent = () => { incoming = []; };
window.appendContent = (chunk) => { incoming.push(chunk); };
window.endContent = () => {
    const content = incoming.join('');
    incoming = [];

    // Keep the file's line endings when saving (CodeMirror stores \n internally).
    const firstNewline = content.indexOf('\n');
    lineSeparator = firstNewline > 0 && content[firstNewline - 1] === '\r' ? '\r\n' : '\n';

    if (wordWrap && longestLine(content) > LONG_LINE_LIMIT) {
        wordWrap = false;
        post({ type: 'wrapAutoDisabled' });
    }

    // A fresh state also resets the undo history.
    view.setState(EditorState.create({
        doc: content,
        extensions: buildExtensions(content.length <= MAX_HIGHLIGHT_SIZE),
    }));
    isDirty = false;
    docVersion = 0;
    post({ type: 'contentLoaded' });
};

window.setWordWrap = (wrap) => {
    if (wrap === wordWrap) return;
    wordWrap = wrap;
    view.dispatch({ effects: wrapCompartment.reconfigure(wrap ? EditorView.lineWrapping : []) });
};

window.setShowLineNumbers = (show) => {
    if (show === showLineNumbers) return;
    showLineNumbers = show;
    view.dispatch({ effects: lineNumbersCompartment.reconfigure(lineNumberExtensions()) });
};

window.requestSave = () => {
    postDocument('save', { version: docVersion });
};

// Called by React Native once the content of `version` was written successfully.
window.markSaved = (version) => {
    isDirty = docVersion !== version;
    post({ type: 'dirty', dirty: isDirty });
};

window.requestCopyAll = () => postDocument('copy');

window.requestSelectionForCopy = () => {
    const text = selectedText();
    // Without a selection, copying '' would wipe the clipboard.
    if (!text) return;
    post({ type: 'copy', content: text });
};

window.requestSelectionForCut = () => {
    const text = selectedText();
    if (!text) return;
    view.dispatch(view.state.replaceSelection(''), { userEvent: 'delete.cut' });
    post({ type: 'copy', content: text });
};

window.pasteText = (text) => {
    view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true });
    view.focus();
};

window.clearAll = () => {
    // A normal change, so it can be undone.
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '' }, userEvent: 'delete' });
};

window.moveCursor = (direction) => {
    if (direction < 0) cursorCharLeft(view); else cursorCharRight(view);
    view.focus();
};

window.editorUndo = () => undo(view);
window.editorRedo = () => redo(view);

window.editorSelectAll = () => {
    selectAll(view);
    view.focus();
};

window.toggleSearch = () => {
    if (searchPanelOpen(view.state)) {
        closeSearchPanel(view);
        view.focus();
    } else {
        openSearchPanel(view);
    }
};

// Deferred so the language bundle (the next script tag) has run first.
setTimeout(() => post({ type: 'ready' }), 0);
