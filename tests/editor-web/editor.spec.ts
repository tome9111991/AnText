// Behaviour of the CodeMirror editor page (editor-web/editor.js) as React Native uses it.
// Run with `npm run test:editor` (rebuilds the bundle first).
import { expect, test } from '@playwright/test';

import { openEditor } from './harness';

test.describe('loading', () => {
    test('shows the loaded content and starts clean', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('first line\nsecond line');

        await expect(page.locator('.cm-line')).toHaveText(['first line', 'second line']);
        expect(await editor.isDirty()).toBe(false);
    });

    test('reloading replaces the text, clears dirty and the undo history', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('old');
        await editor.select(3);
        await editor.type('!');
        expect(await editor.isDirty()).toBe(true);

        await editor.load('new');
        await editor.call('editorUndo');
        expect(await editor.text()).toBe('new');
        expect(await editor.isDirty()).toBe(false);
    });
});

test.describe('dirty state and saving', () => {
    test('typing marks the document dirty, once', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('abc');
        await editor.select(3);
        await editor.type('def');

        expect(await editor.messagesOfType('dirty')).toEqual([{ type: 'dirty', dirty: true }]);
    });

    test('a successful save makes the document clean', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('abc');
        await editor.select(3);
        await editor.type('d');

        const { content, version } = await editor.save();
        expect(content).toBe('abcd');
        await editor.call('markSaved', version);
        await expect.poll(() => editor.isDirty()).toBe(false);
    });

    test('edits made while saving keep the document dirty', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('abc');
        await editor.select(3);
        await editor.type('d');

        const { version } = await editor.save();
        await editor.type('e'); // user keeps typing while the file is being written
        await editor.call('markSaved', version);

        const last = (await editor.messagesOfType('dirty')).pop();
        expect(last).toEqual({ type: 'dirty', dirty: true });

        const second = await editor.save();
        expect(second.content).toBe('abcde');
        await editor.call('markSaved', second.version);
        await expect.poll(() => editor.isDirty()).toBe(false);
    });

    test('a failed save (no markSaved) leaves the document dirty', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('abc');
        await editor.select(0);
        await editor.type('x');
        await editor.save();
        expect(await editor.isDirty()).toBe(true);
    });

    test('keeps Windows line endings when saving', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('a\r\nb\r\n');
        expect(await editor.text()).toBe('a\nb\n');

        await editor.select(1);
        await editor.page.keyboard.press('Enter');
        expect((await editor.save()).content).toBe('a\r\n\r\nb\r\n');
    });

    test('keeps Unix line endings when saving', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('a\nb');
        expect((await editor.save()).content).toBe('a\nb');
    });

    test('saves an empty document', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('');
        expect((await editor.save()).content).toBe('');
    });
});

test.describe('large content', () => {
    test('round-trips text in many chunks without breaking emoji', async ({ page }) => {
        // A tiny chunk size forces many chunks and chunk borders inside surrogate pairs.
        const editor = await openEditor(page, { chunkSize: 7 });
        const text = Array.from({ length: 50 }, (_, i) => `Zeile ${i} 😀 äöü ß 𝄞`).join('\n');
        await editor.load(text);
        expect(await editor.text()).toBe(text);

        const raw: any[] = await page.evaluate(() => (window as any).__messages);
        await editor.save();
        const chunks = (await page.evaluate(() => (window as any).__messages)).slice(raw.length);
        expect(chunks.length).toBeGreaterThan(10);
        expect((await editor.messagesOfType('save')).pop()!.content).toBe(text);
    });

    test('handles a 3 MB file', async ({ page }) => {
        const editor = await openEditor(page);
        const line = 'The quick brown fox jumps over the lazy dog. 0123456789\n';
        const text = line.repeat(Math.ceil((3 * 1024 * 1024) / line.length));
        await editor.load(text);
        expect(await page.evaluate(() => (window as any).view.state.doc.length)).toBe(text.length);
        expect((await editor.save()).content.length).toBe(text.length);
    });

    test('turns word wrap off for very long lines', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: true });
        await editor.load('x'.repeat(6000));

        await editor.waitForMessage('wrapAutoDisabled');
        await expect(page.locator('.cm-content')).not.toHaveClass(/cm-lineWrapping/);
    });

    test('keeps word wrap for normal files', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: true });
        await editor.load('short line\n'.repeat(100));

        expect(await editor.messagesOfType('wrapAutoDisabled')).toEqual([]);
        await expect(page.locator('.cm-content')).toHaveClass(/cm-lineWrapping/);
    });
});

test.describe('clipboard and toolbar actions', () => {
    test('copy without a selection posts nothing (would wipe the clipboard)', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('hello world');
        await editor.select(3);
        await editor.call('requestSelectionForCopy');
        expect(await editor.messagesOfType('copy')).toEqual([]);
    });

    test('copy sends the selected text', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('hello world');
        await editor.select(6, 11);
        await editor.call('requestSelectionForCopy');
        expect((await editor.waitForMessage('copy')).content).toBe('world');
        expect(await editor.text()).toBe('hello world');
    });

    test('copy all sends the whole document with its line endings', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('a\r\nb');
        await editor.call('requestCopyAll');
        expect((await editor.waitForMessage('copy')).content).toBe('a\r\nb');
    });

    test('cut sends the selection and removes it', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('hello world');
        await editor.select(0, 6);
        await editor.call('requestSelectionForCut');
        expect((await editor.waitForMessage('copy')).content).toBe('hello ');
        expect(await editor.text()).toBe('world');
        expect(await editor.isDirty()).toBe(true);
    });

    test('paste inserts at the cursor and replaces a selection', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('hello world');
        await editor.select(5);
        await editor.call('pasteText', ',');
        expect(await editor.text()).toBe('hello, world');

        await editor.select(7, 12);
        await editor.call('pasteText', 'there');
        expect(await editor.text()).toBe('hello, there');
    });

    test('clear all can be undone and redone', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('keep me');
        await editor.call('clearAll');
        expect(await editor.text()).toBe('');

        await editor.call('editorUndo');
        expect(await editor.text()).toBe('keep me');
        await editor.call('editorRedo');
        expect(await editor.text()).toBe('');
    });

    test('cursor buttons move the cursor by one character', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('abc');
        await editor.select(1);
        await editor.call('moveCursor', 1);
        await editor.call('moveCursor', 1);
        await editor.call('moveCursor', -1);
        expect(await page.evaluate(() => (window as any).view.state.selection.main.head)).toBe(2);
    });

    test('select all selects the whole document', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('one\ntwo');
        await editor.call('editorSelectAll');
        await editor.call('requestSelectionForCopy');
        expect((await editor.waitForMessage('copy')).content).toBe('one\ntwo');
    });
});

test.describe('view settings', () => {
    test('search panel opens and closes', async ({ page }) => {
        const editor = await openEditor(page);
        await editor.load('find the needle in the haystack');
        await editor.call('toggleSearch');
        await expect(page.locator('.cm-search')).toBeVisible();
        await editor.call('toggleSearch');
        await expect(page.locator('.cm-search')).toHaveCount(0);
    });

    test('line numbers can be turned on and off', async ({ page }) => {
        const editor = await openEditor(page, { showLineNumbers: false });
        await editor.load('a\nb\nc');
        await expect(page.locator('.cm-lineNumbers')).toHaveCount(0);

        await editor.call('setShowLineNumbers', true);
        await expect(page.locator('.cm-lineNumbers .cm-gutterElement', { hasText: '3' })).toBeVisible();

        await editor.call('setShowLineNumbers', false);
        await expect(page.locator('.cm-lineNumbers')).toHaveCount(0);
    });

    test('word wrap can be toggled', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load('text');
        await expect(page.locator('.cm-content')).not.toHaveClass(/cm-lineWrapping/);
        await editor.call('setWordWrap', true);
        await expect(page.locator('.cm-content')).toHaveClass(/cm-lineWrapping/);
    });
});

test.describe('code files', () => {
    test('highlights Python syntax', async ({ page }) => {
        const editor = await openEditor(page, { fileName: 'script.py', isCodeFile: true });
        await editor.load('def greet(name):\n    return "hi " + name  # comment\n');

        const keyword = page.locator('.cm-line span', { hasText: /^def$/ });
        await expect(keyword).toHaveCSS('color', 'rgb(199, 146, 234)'); // #C792EA
        const comment = page.locator('.cm-line span', { hasText: '# comment' });
        await expect(comment).toHaveCSS('font-style', 'italic');
    });

    test('plain text files are not highlighted', async ({ page }) => {
        const editor = await openEditor(page, { fileName: 'notes.txt' });
        await editor.load('def greet(name): return name');
        await expect(page.locator('.cm-line span')).toHaveCount(0);
    });

    test('closes brackets in code files only', async ({ page }) => {
        const code = await openEditor(page, { fileName: 'a.js', isCodeFile: true });
        await code.load('');
        await code.type('f(');
        expect(await code.text()).toBe('f()');

        const text = await openEditor(page, { fileName: 'a.txt' });
        await text.load('');
        await text.type('f(');
        expect(await text.text()).toBe('f(');
    });

    test('every language bundle loads without errors', async ({ page }) => {
        const files = ['a.js', 'a.tsx', 'a.json', 'a.py', 'a.html', 'a.css', 'a.md', 'a.xml', 'a.java', 'a.cpp',
            'a.rs', 'a.go', 'a.php', 'a.sql', 'a.yaml', 'a.sh', 'a.kt', 'a.toml', 'Dockerfile'];
        for (const fileName of files) {
            const editor = await openEditor(page, { fileName, isCodeFile: true });
            await editor.load('x = 1 // "s" # c\n');
            // Without a language the tree stays empty (length 0). Parsing can take a frame.
            await expect.poll(() => page.evaluate(() => {
                const { syntaxTree } = (window as any).__CM['@codemirror/language'];
                return syntaxTree((window as any).view.state).length > 0;
            }), { message: `${fileName} should get a syntax tree` }).toBe(true);
        }
    });
});

test('screenshot of a code file for visual review', async ({ page }, testInfo) => {
    const editor = await openEditor(page, { fileName: 'example.ts', isCodeFile: true, showLineNumbers: true });
    await editor.load([
        'import { useState } from "react";',
        '',
        '// Counts clicks',
        'export function Counter({ start = 0 }: { start?: number }) {',
        '    const [count, setCount] = useState(start);',
        '    return <button onClick={() => setCount(count + 1)}>{count}</button>;',
        '}',
    ].join('\n'));
    const path = testInfo.outputPath('editor-code-file.png');
    await page.screenshot({ path });
    await testInfo.attach('editor-code-file', { path, contentType: 'image/png' });
});
