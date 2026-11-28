// Loads the real editor page (the HTML EditorWebView.tsx renders) into Chromium and plays the
// React Native side: it sends content in chunks and collects the messages the editor posts.
// Android's WebView is Chromium as well, so this runs the same code as the app.
import { expect, type Page } from '@playwright/test';

import {
    buildEditorHtml, CHUNK_SIZE, createChunkAssembler, splitIntoChunks, type EditorHtmlOptions,
} from '../../src/components/editorHtml';

export type EditorMessage = { type: string; [key: string]: any };

// Stands in for window.ReactNativeWebView, which react-native-webview injects in the app.
const BRIDGE_MOCK = `<script>
    window.__messages = [];
    window.ReactNativeWebView = { postMessage: (m) => window.__messages.push(JSON.parse(m)) };
</script>`;

export class Editor {
    constructor(readonly page: Page, private readonly chunkSize: number) {}

    /** Every message the editor posted so far, with chunked payloads reassembled. */
    async messages(): Promise<EditorMessage[]> {
        const raw: unknown[] = await this.page.evaluate(() => (window as any).__messages);
        const assemble = createChunkAssembler();
        return raw.map(assemble).filter(Boolean);
    }

    async messagesOfType(type: string): Promise<EditorMessage[]> {
        return (await this.messages()).filter((m) => m.type === type);
    }

    async clearMessages() {
        await this.page.evaluate(() => { (window as any).__messages = []; });
    }

    /** Waits until a message of `type` (matching `where`, if given) was posted and returns the last one. */
    async waitForMessage(type: string, where: (m: EditorMessage) => boolean = () => true): Promise<EditorMessage> {
        let found: EditorMessage | undefined;
        await expect.poll(async () => {
            found = (await this.messagesOfType(type)).filter(where).pop();
            return found !== undefined;
        }, { message: `editor should post a "${type}" message` }).toBe(true);
        return found!;
    }

    /** Calls one of the window.* functions that React Native calls via injectJavaScript. */
    async call(fn: string, ...args: unknown[]) {
        await this.page.evaluate(([name, params]) => (window as any)[name as string](...(params as unknown[])), [fn, args] as const);
    }

    /** Loads text the same way EditorWebView.sendContent does. */
    async load(text: string) {
        await this.clearMessages();
        const chunks = splitIntoChunks(text, this.chunkSize);
        await this.page.evaluate((parts) => {
            const w = window as any;
            w.beginContent();
            for (const part of parts) w.appendContent(part);
            w.endContent();
        }, chunks);
        await this.waitForMessage('contentLoaded');
    }

    /** Triggers a save and returns { content, version } as React Native would receive it. */
    async save(): Promise<{ content: string; version: number }> {
        const before = (await this.messagesOfType('save')).length;
        await this.call('requestSave');
        await expect.poll(async () => (await this.messagesOfType('save')).length).toBe(before + 1);
        const msg = (await this.messagesOfType('save')).pop()!;
        return { content: msg.content, version: msg.version };
    }

    /** Text currently in the editor (with \n line breaks). */
    async text(): Promise<string> {
        return this.page.evaluate(() => (window as any).view.state.doc.toString());
    }

    /** Puts the cursor at `pos` (or selects from..to) and focuses the editor. */
    async select(from: number, to = from) {
        await this.page.evaluate(([a, b]) => {
            const view = (window as any).view;
            view.dispatch({ selection: { anchor: a, head: b } });
            view.focus();
        }, [from, to]);
    }

    /** Types like a user on the keyboard at the current cursor position. */
    async type(text: string) {
        await this.page.locator('.cm-content').focus();
        await this.page.keyboard.type(text);
    }

    /** The current dirty state as React Native sees it (the last 'dirty' message). */
    async isDirty(): Promise<boolean> {
        const last = (await this.messagesOfType('dirty')).pop();
        return !!last?.dirty;
    }
}

export async function openEditor(page: Page, options: Partial<EditorHtmlOptions> = {}): Promise<Editor> {
    const chunkSize = options.chunkSize ?? CHUNK_SIZE;
    const html = buildEditorHtml({
        isWordWrap: true,
        showLineNumbers: false,
        isCodeFile: false,
        ...options,
        chunkSize,
    }).replace('<body>', `<body>${BRIDGE_MOCK}`);

    const errors: string[] = [];
    page.on('pageerror', (err: Error) => errors.push(err.message));
    await page.setContent(html);

    const editor = new Editor(page, chunkSize);
    await editor.waitForMessage('ready');
    expect(errors, 'the editor page should load without script errors').toEqual([]);
    return editor;
}
