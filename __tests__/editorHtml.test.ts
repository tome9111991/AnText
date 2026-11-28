import { buildEditorHtml, createChunkAssembler, splitIntoChunks } from '../src/components/editorHtml';

// A high surrogate without its low half, or the other way round.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe('splitIntoChunks', () => {
    it('returns no chunks for empty text', () => {
        expect(splitIntoChunks('', 4)).toEqual([]);
    });

    it('splits into pieces that join back to the original', () => {
        const text = 'abcdefghij';
        const chunks = splitIntoChunks(text, 3);
        expect(chunks).toEqual(['abc', 'def', 'ghi', 'j']);
        expect(chunks.join('')).toBe(text);
    });

    it('never cuts a surrogate pair (emoji) in half', () => {
        const text = 'ab😀cd😀😀e'; // each 😀 is two UTF-16 code units
        for (let size = 1; size <= 6; size++) {
            const chunks = splitIntoChunks(text, size);
            expect(chunks.join('')).toBe(text);
            for (const chunk of chunks) {
                expect(chunk).not.toMatch(LONE_SURROGATE);
            }
        }
    });
});

describe('createChunkAssembler', () => {
    it('passes normal messages through', () => {
        const assemble = createChunkAssembler();
        expect(assemble({ type: 'dirty', dirty: true })).toEqual({ type: 'dirty', dirty: true });
    });

    it('reassembles chunks in any order and merges meta', () => {
        const assemble = createChunkAssembler();
        const base = { type: 'chunk', id: 'x', kind: 'save', meta: { version: 7 }, total: 3 };
        expect(assemble({ ...base, index: 2, data: 'c' })).toBeNull();
        expect(assemble({ ...base, index: 0, data: 'a' })).toBeNull();
        expect(assemble({ ...base, index: 1, data: 'b' })).toEqual({ type: 'save', version: 7, content: 'abc' });
    });

    it('keeps interleaved transfers apart', () => {
        const assemble = createChunkAssembler();
        assemble({ type: 'chunk', id: '1', kind: 'save', index: 0, total: 2, data: 'A' });
        assemble({ type: 'chunk', id: '2', kind: 'copy', index: 0, total: 2, data: 'X' });
        expect(assemble({ type: 'chunk', id: '2', kind: 'copy', index: 1, total: 2, data: 'Y' })).toEqual({ type: 'copy', content: 'XY' });
        expect(assemble({ type: 'chunk', id: '1', kind: 'save', index: 1, total: 2, data: 'B' })).toEqual({ type: 'save', content: 'AB' });
    });

    it('handles an empty document sent as one empty chunk', () => {
        const assemble = createChunkAssembler();
        expect(assemble({ type: 'chunk', id: 'e', kind: 'save', meta: { version: 0 }, index: 0, total: 1, data: '' }))
            .toEqual({ type: 'save', version: 0, content: '' });
    });
});

describe('buildEditorHtml', () => {
    const base = { isWordWrap: true, showLineNumbers: false, isCodeFile: false };

    const configOf = (html: string) => {
        const match = html.match(/window\.__EDITOR_CONFIG__ = (.*?);<\/script>/);
        return JSON.parse(match![1]);
    };

    it('embeds the settings as config', () => {
        const config = configOf(buildEditorHtml({ ...base, showLineNumbers: true, fileName: 'a.py', isCodeFile: true }));
        expect(config).toMatchObject({ wordWrap: true, lineNumbers: true, isCodeFile: true, language: { group: 'python' } });
    });

    it('includes only the language bundle that is needed', () => {
        const plain = buildEditorHtml({ ...base, fileName: 'notes.txt' });
        const python = buildEditorHtml({ ...base, fileName: 'a.py' });
        expect(configOf(plain).language).toBeNull();
        expect(plain.match(/<script>/g)).toHaveLength(2); // config + core
        expect(python.match(/<script>/g)).toHaveLength(3); // config + core + python
    });

    it('cannot be broken out of the script tag by a file name', () => {
        const html = buildEditorHtml({ ...base, fileName: '</script><img src=x onerror=alert(1)>.js' });
        expect(html).not.toContain('</script><img');
        expect(configOf(html).language).toEqual({ group: 'javascript' });
    });
});
