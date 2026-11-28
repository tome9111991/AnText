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
            if (update.geometryChanged) scheduleBarUpdate();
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

// --- Scrollbars ------------------------------------------------------------------
// Large, finger-friendly scrollbars (styled in editorHtml.ts), laid over the right and bottom edge
// of the text. They are entirely our own elements: the native scrollbars are hidden, their
// :active state got stuck on touch.
//
// Each bar fades in on its own, only while its direction scrolls, and out again afterwards, so
// the bars never take space from the text. Scrolling diagonally shows both. The thumb turns the primary colour while dragged, and while a finger on the text
// scrolls in its direction. Dragging the thumb scrolls, tapping the visible track pages.

const BAR_SIZE = 24;
const MIN_THUMB = 44;
const FADE_DELAY = 800;
const scroller = view.scrollDOM;
let drag = null; // { bar, pointerId, startCoord, startScroll, ratio }
let fingerDown = false; // a finger is on the text (not on a scrollbar)
let lastScroll = { top: 0, left: 0 };

function createBar(vertical) {
    const axis = vertical ? 'v' : 'h';
    const track = document.createElement('div');
    track.className = `scroll-track scroll-track-${axis} is-hidden`;
    track.setAttribute('aria-hidden', 'true');
    const thumb = document.createElement('div');
    thumb.className = `scroll-thumb scroll-thumb-${axis}`;
    track.appendChild(thumb);
    document.body.appendChild(track);

    const bar = { vertical, track, thumb, metrics: null, fadeTimer: 0 };
    thumb.addEventListener('pointerdown', (e) => startDrag(e, bar));
    thumb.addEventListener('pointermove', moveDrag);
    thumb.addEventListener('pointerup', endDrag);
    thumb.addEventListener('pointercancel', endDrag);
    thumb.addEventListener('lostpointercapture', endDrag);
    track.addEventListener('pointerdown', (e) => {
        if (e.target !== track || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.preventDefault();
        pageTowards(bar, vertical ? e.clientY : e.clientX);
    });
    return bar;
}

const vBar = createBar(true);
const hBar = createBar(false);

// The square where the two tracks meet. The tracks stop short of it (so that a thumb does not
// jump when the other bar appears); it is shown with either of them, so that a single track still
// reaches the screen edge and two of them form one closed L.
const corner = document.createElement('div');
corner.className = 'scroll-corner is-hidden';
corner.setAttribute('aria-hidden', 'true');
document.body.appendChild(corner);

// --- Fading ---

const isVisible = (bar) => bar.track.classList.contains('is-visible');
const isHeld = (bar) => (drag && drag.bar === bar) || bar.thumb.classList.contains('is-panning');

function updateCorner() {
    corner.classList.toggle('is-visible', isVisible(vBar) || isVisible(hBar));
}

// Shows the bar and fades it out FADE_DELAY after the last call, unless it is held by then
// (dragged, or a finger on the text scrolls its direction); releasing it calls this again.
function showBar(bar) {
    bar.track.classList.add('is-visible');
    updateCorner();
    clearTimeout(bar.fadeTimer);
    bar.fadeTimer = setTimeout(() => {
        if (isHeld(bar)) return;
        bar.track.classList.remove('is-visible');
        updateCorner();
    }, FADE_DELAY);
}

// --- Geometry ---

const overflows = (vertical) => (vertical
    ? scroller.scrollHeight > scroller.clientHeight
    : scroller.scrollWidth > scroller.clientWidth);

// Geometry of one axis. Where both directions overflow, each track stops short of the corner.
function axisMetrics(vertical) {
    const visible = vertical ? scroller.clientHeight : scroller.clientWidth;
    const total = vertical ? scroller.scrollHeight : scroller.scrollWidth;
    const maxScroll = total - visible;
    const track = visible - (overflows(!vertical) ? BAR_SIZE : 0);
    if (maxScroll <= 0 || track <= 0) return null;
    const length = Math.min(track, Math.max(MIN_THUMB, (track * visible) / total));
    const scroll = vertical ? scroller.scrollTop : scroller.scrollLeft;
    const offset = ((track - length) * Math.min(scroll, maxScroll)) / maxScroll;
    return { track, length, offset, maxScroll };
}

// Places an element by its edges, so that neighbours (tracks and corner) share the same edge.
function placeBox(el, left, top, right, bottom) {
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.width = `${right - left}px`;
    el.style.height = `${bottom - top}px`;
}

// Writes only, no layout reads: updateBars() measures everything first, so that scrolling does
// not force the browser to lay out the page again between the two bars.
function placeBar(bar, rect) {
    const m = bar.metrics;
    if (!m) {
        bar.track.classList.add('is-hidden');
        if (drag && drag.bar === bar) endDrag();
        return;
    }
    const right = rect.left + rect.clientWidth;
    const bottom = rect.top + rect.clientHeight;
    const s = bar.thumb.style;
    if (bar.vertical) {
        placeBox(bar.track, right - BAR_SIZE, rect.top, right, rect.top + m.track);
        s.transform = `translateY(${m.offset}px)`;
        s.width = '100%';
        s.height = `${m.length}px`;
    } else {
        placeBox(bar.track, rect.left, bottom - BAR_SIZE, rect.left + m.track, bottom);
        s.transform = `translateX(${m.offset}px)`;
        s.width = `${m.length}px`;
        s.height = '100%';
    }
    bar.track.classList.remove('is-hidden');
}

function updateBars() {
    const { left, top } = scroller.getBoundingClientRect();
    const rect = { left, top, clientWidth: scroller.clientWidth, clientHeight: scroller.clientHeight };
    vBar.metrics = axisMetrics(true);
    hBar.metrics = axisMetrics(false);
    placeBar(vBar, rect);
    placeBar(hBar, rect);
    const both = vBar.metrics && hBar.metrics;
    if (both) {
        const right = rect.left + rect.clientWidth;
        const bottom = rect.top + rect.clientHeight;
        placeBox(corner, right - BAR_SIZE, bottom - BAR_SIZE, right, bottom);
    }
    corner.classList.toggle('is-hidden', !both);
}

let updateFrame = 0;
function scheduleBarUpdate() {
    if (updateFrame) return;
    updateFrame = requestAnimationFrame(() => {
        updateFrame = 0;
        updateBars();
    });
}

// --- Tapping the track and dragging the thumb ---

function pageTowards(bar, coord) {
    // Measured now: the last scroll event may not have updated bar.metrics yet.
    const m = axisMetrics(bar.vertical);
    if (!m) return;
    const rect = bar.track.getBoundingClientRect();
    const thumbStart = (bar.vertical ? rect.top : rect.left) + m.offset;
    const page = m.track * 0.9 * (coord < thumbStart ? -1 : 1);
    scroller.scrollBy(bar.vertical ? { top: page } : { left: page });
    showBar(bar);
}

function startDrag(e, bar) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Keeps the editor from handling the touch (no panning, no focus or selection change).
    e.preventDefault();
    e.stopPropagation();
    if (drag) endDrag();
    const m = axisMetrics(bar.vertical);
    if (!m) return;
    drag = {
        bar,
        pointerId: e.pointerId,
        startCoord: bar.vertical ? e.clientY : e.clientX,
        startScroll: bar.vertical ? scroller.scrollTop : scroller.scrollLeft,
        ratio: m.track > m.length ? m.maxScroll / (m.track - m.length) : 0,
    };
    try {
        bar.thumb.setPointerCapture(e.pointerId);
    } catch (err) {
        // The pointer is already gone; the drag still ends on pointerup/pointercancel.
    }
    bar.thumb.classList.add('is-dragging');
    showBar(bar);
}

function moveDrag(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    const delta = (drag.bar.vertical ? e.clientY : e.clientX) - drag.startCoord;
    const target = drag.startScroll + delta * drag.ratio;
    if (drag.bar.vertical) scroller.scrollTop = target; else scroller.scrollLeft = target;
}

// Every way a drag can end lands here, so the thumb never stays in the dragging colour.
function endDrag(e) {
    if (!drag || (e && e.pointerId !== undefined && e.pointerId !== drag.pointerId)) return;
    const { bar, pointerId } = drag;
    drag = null;
    bar.thumb.classList.remove('is-dragging');
    try {
        if (bar.thumb.hasPointerCapture(pointerId)) bar.thumb.releasePointerCapture(pointerId);
    } catch (err) {
        // Nothing to release.
    }
    showBar(bar);
}

// --- Scrolling with a finger on the text ---
// Touch events, not pointer events: the browser cancels the pointer as soon as it starts
// scrolling, but keeps sending touch events until the finger is lifted.

function endPanning() {
    fingerDown = false;
    for (const bar of [vBar, hBar]) {
        if (!bar.thumb.classList.contains('is-panning')) continue;
        bar.thumb.classList.remove('is-panning');
        showBar(bar);
    }
}

// Only fingers on the text count: one still resting on a scrollbar thumb ends elsewhere, and its
// touchend never reaches the scroller.
function onFingerUp(e) {
    if (![...e.touches].some((touch) => scroller.contains(touch.target))) endPanning();
}

scroller.addEventListener('touchstart', () => { fingerDown = true; }, { passive: true });
scroller.addEventListener('touchend', onFingerUp, { passive: true });
scroller.addEventListener('touchcancel', onFingerUp, { passive: true });

window.addEventListener('blur', () => { endDrag(); endPanning(); });
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    endDrag();
    endPanning();
});

// Shows the bar of each direction that moved; diagonal scrolling shows both.
scroller.addEventListener('scroll', () => {
    const top = scroller.scrollTop;
    const left = scroller.scrollLeft;
    const panning = fingerDown && !drag;
    if (top !== lastScroll.top) {
        if (panning) vBar.thumb.classList.add('is-panning');
        showBar(vBar);
    }
    if (left !== lastScroll.left) {
        if (panning) hBar.thumb.classList.add('is-panning');
        showBar(hBar);
    }
    lastScroll = { top, left };
    updateBars();
}, { passive: true });
window.addEventListener('resize', scheduleBarUpdate);
if (window.ResizeObserver) {
    const observer = new ResizeObserver(scheduleBarUpdate);
    observer.observe(scroller);
    observer.observe(view.contentDOM);
}
scheduleBarUpdate();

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
