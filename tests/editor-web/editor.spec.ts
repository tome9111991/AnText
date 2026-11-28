// Behaviour of the CodeMirror editor page (editor-web/editor.js) as React Native uses it.
// Run with `npm run test:editor` (rebuilds the bundle first).
import { expect, test, type Page } from '@playwright/test';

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
        // The key press can still be in flight; saving before it lands would miss the new line.
        await expect.poll(() => editor.text()).toBe('a\n\nb\n');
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

test.describe('scrollbars', () => {
    // Many long lines without word wrap: both scrollbars are needed.
    const bigText = Array.from({ length: 400 }, (_, i) => `line ${i} ` + 'x'.repeat(400)).join('\n');
    const scrollTop = (page: Page) => page.evaluate(() => (window as any).view.scrollDOM.scrollTop);
    const PRIMARY = 'rgb(187, 134, 252)'; // COLORS.primary
    const GREY = 'rgba(117, 117, 117, 0.85)'; // COLORS.textHint + D9
    // Read once, without retrying: toHaveCSS would wait until the scroll fade is over.
    const colorOf = (page: Page, selector: string) =>
        page.evaluate((sel) => getComputedStyle(document.querySelector(sel)!).backgroundColor, selector);

    test('shows a scrollbar over the text edge for each axis that overflows', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load('short');
        await expect(page.locator('.scroll-thumb-v')).toBeHidden();
        await expect(page.locator('.scroll-thumb-h')).toBeHidden();

        await editor.load(bigText);
        await expect(page.locator('.scroll-thumb-v')).toBeVisible();
        await expect(page.locator('.scroll-thumb-h')).toBeVisible();
        // The bars lie over the text, which keeps the full width and height.
        const viewport = page.viewportSize()!;
        const scroller = (await page.locator('.cm-scroller').boundingBox())!;
        expect(scroller.width).toBeCloseTo(viewport.width, 0);
        expect(scroller.height).toBeCloseTo(viewport.height, 0);
        const vTrack = (await page.locator('.scroll-track-v').boundingBox())!;
        const hTrack = (await page.locator('.scroll-track-h').boundingBox())!;
        expect(vTrack.x + vTrack.width).toBeCloseTo(viewport.width, 0);
        expect(vTrack.width).toBe(24);
        expect(hTrack.y + hTrack.height).toBeCloseTo(viewport.height, 0);
        expect(hTrack.height).toBe(24);
        // The two tracks do not overlap in the corner.
        expect(vTrack.y + vTrack.height).toBeLessThanOrEqual(hTrack.y + 0.5);

        await editor.call('setWordWrap', true);
        await expect(page.locator('.scroll-thumb-h')).toBeHidden();
        await expect(page.locator('.scroll-thumb-v')).toBeVisible();
    });

    test('fills the corner, so that the tracks reach the screen edge', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load(bigText);
        const corner = page.locator('.scroll-corner');
        await expect(corner).toBeVisible();
        const box = (await corner.boundingBox())!;
        const vTrack = (await page.locator('.scroll-track-v').boundingBox())!;
        const hTrack = (await page.locator('.scroll-track-h').boundingBox())!;
        // Exactly below the vertical track and right of the horizontal one: one closed L.
        expect(box.x).toBeCloseTo(vTrack.x, 0);
        expect(box.y).toBeCloseTo(vTrack.y + vTrack.height, 0);
        expect(box.x).toBeCloseTo(hTrack.x + hTrack.width, 0);
        expect(box.y).toBeCloseTo(hTrack.y, 0);
        await expect(corner).toHaveCSS('pointer-events', 'none');

        const trackColor = 'rgba(255, 255, 255, 0.06)';
        const transparent = 'rgba(0, 0, 0, 0)';
        // Only one direction scrolls: that track plus the corner, down to the screen edge.
        await page.evaluate(() => { (window as any).view.scrollDOM.scrollTop = 500; });
        await expect(page.locator('.scroll-track-v')).toHaveCSS('background-color', trackColor);
        await expect(corner).toHaveCSS('background-color', trackColor);
        await expect(page.locator('.scroll-track-h')).toHaveCSS('background-color', transparent);
        await expect(corner).not.toHaveClass(/is-visible/, { timeout: 3000 });

        await page.evaluate(() => { (window as any).view.scrollDOM.scrollLeft = 500; });
        await expect(page.locator('.scroll-track-h')).toHaveCSS('background-color', trackColor);
        await expect(corner).toHaveCSS('background-color', trackColor);
        await expect(page.locator('.scroll-track-v')).toHaveCSS('background-color', transparent);

        // Diagonal: both tracks and the corner, in the same colour.
        await page.evaluate(() => (window as any).view.scrollDOM.scrollBy(200, 200));
        await expect(page.locator('.scroll-track-v')).toHaveCSS('background-color', trackColor);
        await expect(page.locator('.scroll-track-h')).toHaveCSS('background-color', trackColor);
        await expect(corner).toHaveCSS('background-color', trackColor);
        await expect(corner).not.toHaveClass(/is-visible/, { timeout: 3000 });
        await expect(corner).toHaveCSS('background-color', transparent);

        // Only one bar left: no corner.
        await editor.call('setWordWrap', true);
        await expect(corner).toBeHidden();
    });

    test('dragging the thumb scrolls and colours it only while held', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load(bigText);
        const thumb = page.locator('.scroll-thumb-v');
        await expect(thumb).toBeVisible();
        const box = (await thumb.boundingBox())!;

        // Grabbable while faded out, without scrolling first.
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        expect(await colorOf(page, '.scroll-thumb-v')).toBe(PRIMARY);
        await page.mouse.move(box.x + box.width / 2, box.y + 300, { steps: 5 });
        expect(await scrollTop(page)).toBeGreaterThan(0);
        // Scrolling while dragging must not turn it grey.
        expect(await colorOf(page, '.scroll-thumb-v')).toBe(PRIMARY);
        // Held still for longer than the fade: stays visible and coloured.
        await page.waitForTimeout(1200);
        expect(await colorOf(page, '.scroll-thumb-v')).toBe(PRIMARY);
        await page.mouse.up();

        await expect(thumb).not.toHaveClass(/is-dragging/);
        await expect(thumb).not.toHaveCSS('background-color', PRIMARY);
        // The thumb follows the scroll position.
        expect((await thumb.boundingBox())!.y).toBeGreaterThan(box.y);
    });

    test('a touch drag colours the thumb and scrolls', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load(bigText);
        const thumb = page.locator('.scroll-thumb-v');
        await expect(thumb).toBeVisible();
        const box = (await thumb.boundingBox())!;
        const x = box.x + box.width / 2;
        const touch = (type: string, y: number) => thumb.dispatchEvent(type, {
            pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true,
        });

        await touch('pointerdown', box.y + 10);
        expect(await colorOf(page, '.scroll-thumb-v')).toBe(PRIMARY);
        await touch('pointermove', box.y + 200);
        expect(await scrollTop(page)).toBeGreaterThan(0);
        expect(await colorOf(page, '.scroll-thumb-v')).toBe(PRIMARY);
        await touch('pointerup', box.y + 200);
        await expect(thumb).not.toHaveClass(/is-dragging/);
    });

    test('a cancelled touch does not leave the thumb coloured', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load(bigText);
        const thumb = page.locator('.scroll-thumb-h');
        await expect(thumb).toBeVisible();
        const box = (await thumb.boundingBox())!;

        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await expect(thumb).toHaveClass(/is-dragging/);
        // What Android sends when the system takes over the gesture.
        await thumb.dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse' });
        await expect(thumb).not.toHaveClass(/is-dragging/);
        await page.mouse.up();

        // Losing focus mid-drag ends it as well.
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await expect(thumb).toHaveClass(/is-dragging/);
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        await expect(thumb).not.toHaveClass(/is-dragging/);
        await page.mouse.up();
    });

    test('tapping the track beside the thumb scrolls by a page', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load(bigText);
        const track = page.locator('.scroll-track-v');
        const box = (await track.boundingBox())!;
        // Sent to the track directly: a real tap only reaches it while it is visible, which
        // 'scrolling fades the thumb in and out again' checks.
        const tap = (y: number) => track.dispatchEvent('pointerdown', {
            pointerId: 3, pointerType: 'touch', isPrimary: true, button: 0, clientX: box.x + 12, clientY: y,
        });
        await tap(box.y + box.height - 10);
        await expect.poll(() => scrollTop(page)).toBeGreaterThan(box.height / 2);
        const after = await scrollTop(page);
        await tap(box.y + 5);
        await expect.poll(() => scrollTop(page)).toBeLessThan(after);
    });

    // A finger on the text: touch events on the scroller, with the scrolling done as the browser would.
    const finger = (page: Page, type: 'touchstart' | 'touchend' | 'touchcancel') => page.evaluate((t) => {
        const target = (window as any).view.scrollDOM as HTMLElement;
        const touch = new Touch({ identifier: 1, target, clientX: 100, clientY: 300 });
        const down = t === 'touchstart';
        target.dispatchEvent(new TouchEvent(t, {
            bubbles: true, touches: down ? [touch] : [], targetTouches: down ? [touch] : [], changedTouches: [touch],
        }));
    }, type);
    const scrollBy = async (page: Page, top: number, left: number) => {
        await page.evaluate(([t, l]) => (window as any).view.scrollDOM.scrollBy(l, t), [top, left]);
        // The scroll event fires with the next frame.
        await page.evaluate(() => new Promise(requestAnimationFrame));
        await page.evaluate(() => new Promise(requestAnimationFrame));
    };

    test('scrolling with a finger on the text colours the bar of that direction', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load(bigText);

        await finger(page, 'touchstart');
        await scrollBy(page, 300, 0);
        expect(await colorOf(page, '.scroll-thumb-v')).toBe(PRIMARY);
        expect(await colorOf(page, '.scroll-thumb-h')).not.toBe(PRIMARY);
        // Held still for longer than the fade: stays visible and coloured.
        await page.waitForTimeout(1200);
        expect(await colorOf(page, '.scroll-thumb-v')).toBe(PRIMARY);

        await finger(page, 'touchend');
        // Fades from the primary colour back to grey.
        await expect(page.locator('.scroll-thumb.is-panning')).toHaveCount(0);
        // Still moving after the finger was lifted (fling): grey, not coloured.
        await scrollBy(page, 300, 0);
        expect(await colorOf(page, '.scroll-thumb-v')).not.toBe(PRIMARY);
        await expect(page.locator('.scroll-thumb-v')).toHaveCSS('background-color', GREY);

        await finger(page, 'touchstart');
        await scrollBy(page, 0, 200);
        expect(await colorOf(page, '.scroll-thumb-h')).toBe(PRIMARY);
        expect(await colorOf(page, '.scroll-thumb-v')).not.toBe(PRIMARY);
        await finger(page, 'touchend');
        await expect(page.locator('.scroll-thumb.is-panning')).toHaveCount(0);
    });

    test('a cancelled touch on the text does not leave a bar coloured', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load(bigText);
        await finger(page, 'touchstart');
        await scrollBy(page, 200, 200);
        expect(await colorOf(page, '.scroll-thumb-v')).toBe(PRIMARY);
        expect(await colorOf(page, '.scroll-thumb-h')).toBe(PRIMARY);
        await finger(page, 'touchcancel');
        await expect(page.locator('.scroll-thumb.is-panning')).toHaveCount(0);

        // Losing focus ends it as well.
        await finger(page, 'touchstart');
        await scrollBy(page, 200, 0);
        await expect(page.locator('.scroll-thumb-v')).toHaveClass(/is-panning/);
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        await expect(page.locator('.scroll-thumb.is-panning')).toHaveCount(0);
    });

    test('lifting the text finger ends the colour while another finger rests on a thumb', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load(bigText);
        await finger(page, 'touchstart');
        await scrollBy(page, 200, 0);
        await expect(page.locator('.scroll-thumb-v')).toHaveClass(/is-panning/);

        // The text finger goes up; a second finger is still on the horizontal thumb. Its own
        // touchend would go to the thumb, so the scroller never hears about it.
        await page.evaluate(() => {
            const scroller = (window as any).view.scrollDOM as HTMLElement;
            const thumb = document.querySelector('.scroll-thumb-h')!;
            const lifted = new Touch({ identifier: 1, target: scroller, clientX: 100, clientY: 300 });
            const resting = new Touch({ identifier: 2, target: thumb, clientX: 50, clientY: 800 });
            scroller.dispatchEvent(new TouchEvent('touchend', {
                bubbles: true, touches: [resting], targetTouches: [], changedTouches: [lifted],
            }));
        });
        await expect(page.locator('.scroll-thumb.is-panning')).toHaveCount(0);
        // Scrolling now (e.g. a fling) stays grey.
        await scrollBy(page, 200, 0);
        await expect(page.locator('.scroll-thumb.is-panning')).toHaveCount(0);
    });

    test('scrolling without a finger on the text keeps the bars grey', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load(bigText);
        await scrollBy(page, 300, 100);
        expect(await colorOf(page, '.scroll-thumb-v')).not.toBe(PRIMARY);
        expect(await colorOf(page, '.scroll-thumb-h')).not.toBe(PRIMARY);
        await expect(page.locator('.scroll-thumb-v')).toHaveCSS('background-color', GREY);
        await expect(page.locator('.scroll-thumb-h')).toHaveCSS('background-color', GREY);
    });

    test('only the bar of the scrolling direction fades in', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load(bigText);
        const vTrack = page.locator('.scroll-track-v');
        const hTrack = page.locator('.scroll-track-h');

        await scrollBy(page, 300, 0);
        await expect(vTrack).toHaveClass(/is-visible/);
        await expect(hTrack).not.toHaveClass(/is-visible/);
        await expect(page.locator('.scroll-thumb-h')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(vTrack).not.toHaveClass(/is-visible/, { timeout: 3000 });

        await scrollBy(page, 0, 300);
        await expect(hTrack).toHaveClass(/is-visible/);
        await expect(vTrack).not.toHaveClass(/is-visible/);
        await expect(hTrack).not.toHaveClass(/is-visible/, { timeout: 3000 });

        // Going diagonal brings in the other bar as well.
        await scrollBy(page, 300, 0);
        await scrollBy(page, 100, 100);
        await expect(vTrack).toHaveClass(/is-visible/);
        await expect(hTrack).toHaveClass(/is-visible/);
    });

    test('scrolling fades the thumb in and out again', async ({ page }) => {
        const editor = await openEditor(page, { isWordWrap: false });
        await editor.load(bigText);
        const thumb = page.locator('.scroll-thumb-v');
        const track = page.locator('.scroll-track-v');
        await page.evaluate(() => { (window as any).view.scrollDOM.scrollTop = 500; });
        await expect(track).toHaveClass(/is-visible/);
        await expect(thumb).toHaveCSS('background-color', GREY);
        await expect(track).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(track).not.toHaveClass(/is-visible/, { timeout: 3000 });
        // Track and thumb fade out together; the track then lets taps through to the text.
        await expect(thumb).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(track).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(track).toHaveCSS('pointer-events', 'none');
        await expect(thumb).toHaveCSS('pointer-events', 'auto');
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
