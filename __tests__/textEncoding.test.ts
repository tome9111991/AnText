import {
    decodeText, decodeUtf8Fallback, detectEncoding, encodeText, isValidUtf8, looksBinary, UnencodableTextError,
} from '../src/textEncoding';

const bytes = (...values: number[]) => new Uint8Array(values);
const utf8 = (text: string) => new TextEncoder().encode(text);
const roundTrip = (data: Uint8Array) => {
    const encoding = detectEncoding(data);
    return encodeText(decodeText(data, encoding), encoding);
};

// Deterministic pseudo-random bytes, biased towards bytes that occur in UTF-8 sequences.
function randomBytes(seed: number, length: number) {
    let state = seed;
    const next = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state; };
    const interesting = [0x00, 0x41, 0x7F, 0x80, 0x8F, 0x90, 0x9F, 0xA0, 0xBF, 0xC0, 0xC2, 0xDF, 0xE0, 0xED, 0xEF, 0xF0, 0xF4, 0xF5, 0xFF];
    return Uint8Array.from({ length }, () => (next() % 3 === 0 ? next() & 0xFF : interesting[next() % interesting.length]));
}

describe('detectEncoding', () => {
    it('recognizes byte order marks', () => {
        expect(detectEncoding(bytes(0xEF, 0xBB, 0xBF, 0x61))).toBe('utf-8-bom');
        expect(detectEncoding(bytes(0xFF, 0xFE, 0x61, 0x00))).toBe('utf-16le');
        expect(detectEncoding(bytes(0xFE, 0xFF, 0x00, 0x61))).toBe('utf-16be');
    });

    it('takes valid UTF-8 (and ASCII, and empty files) as UTF-8', () => {
        expect(detectEncoding(utf8('Grüße 👋 → ✓'))).toBe('utf-8');
        expect(detectEncoding(utf8('plain ascii'))).toBe('utf-8');
        expect(detectEncoding(bytes())).toBe('utf-8');
    });

    it('takes anything else as Windows-1252', () => {
        expect(detectEncoding(bytes(0x47, 0x72, 0xFC, 0xDF, 0x65))).toBe('windows-1252'); // Grüße
        expect(detectEncoding(bytes(0x80))).toBe('windows-1252'); // € on its own
    });
});

describe('looksBinary', () => {
    const check = (data: Uint8Array) => looksBinary(data, detectEncoding(data));
    // Start of a KeePass 2 database: signature, version, then encrypted/random data.
    const keepass = new Uint8Array([0x03, 0xD9, 0xA2, 0x9A, 0x67, 0xFB, 0x4B, 0xB5, 0x01, 0x00, 0x04, 0x00, ...randomBytes(7, 200)]);

    it('detects binary data such as databases and encrypted files', () => {
        expect(check(keepass)).toBe(true);
        expect(check(bytes(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00))).toBe(true); // PNG
        expect(check(utf8('text with a NUL \u0000 byte'))).toBe(true);
    });

    it('detects binary data without NUL bytes by its many control characters', () => {
        const noNul = randomBytes(3, 400).map((b) => b || 1);
        expect(check(noNul)).toBe(true);
    });

    it('leaves text files alone, including tabs, form feeds, ANSI colours and UTF-16', () => {
        expect(check(utf8('a\tb\r\nc\fd \u001b[31mred\u001b[0m 👋'))).toBe(false);
        expect(check(bytes(0x47, 0x72, 0xFC, 0xDF, 0x65, 0x0D, 0x0A))).toBe(false); // Windows-1252
        expect(check(encodeText('UTF-16 text', 'utf-16le'))).toBe(false);
        expect(check(bytes())).toBe(false);
    });

    it('tolerates a few stray control characters in text', () => {
        expect(check(utf8(`${'normal text '.repeat(20)}\u0007\u0008`))).toBe(false);
    });
});

describe('isValidUtf8', () => {
    it('rejects overlong forms, surrogates, values above U+10FFFF and cut-off sequences', () => {
        expect(isValidUtf8(bytes(0xC0, 0xAF))).toBe(false);
        expect(isValidUtf8(bytes(0xE0, 0x80, 0xAF))).toBe(false);
        expect(isValidUtf8(bytes(0xED, 0xA0, 0x80))).toBe(false);
        expect(isValidUtf8(bytes(0xF4, 0x90, 0x80, 0x80))).toBe(false);
        expect(isValidUtf8(bytes(0xF5, 0x80, 0x80, 0x80))).toBe(false);
        expect(isValidUtf8(bytes(0xE2, 0x82))).toBe(false);
        expect(isValidUtf8(bytes(0xF4, 0x8F, 0xBF, 0xBF))).toBe(true);
    });

    it('agrees with a strict TextDecoder on random bytes', () => {
        const strict = new TextDecoder('utf-8', { fatal: true });
        for (let seed = 1; seed <= 2000; seed++) {
            const data = randomBytes(seed, 1 + (seed % 12));
            let valid = true;
            try { strict.decode(data); } catch { valid = false; }
            expect([seed, isValidUtf8(data)]).toEqual([seed, valid]);
        }
    });
});

describe('Windows-1252', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);

    it('decodes every byte like the Encoding Standard', () => {
        // (Node's and Jest's TextDecoder treat windows-1252 as Latin-1, so they cannot serve as reference.)
        const high = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';
        const identity = (from: number, to: number) => String.fromCharCode(...Array.from({ length: to - from }, (_, i) => from + i));
        expect(decodeText(all, 'windows-1252')).toBe(identity(0x00, 0x80) + high + identity(0xA0, 0x100));
    });

    it('encodes every byte back unchanged, also the five undefined ones', () => {
        expect([...encodeText(decodeText(all, 'windows-1252'), 'windows-1252')]).toEqual([...all]);
    });

    it('refuses characters it cannot store, naming the whole character', () => {
        expect(() => encodeText('a→b', 'windows-1252')).toThrow(UnencodableTextError);
        try {
            encodeText('ok 👋', 'windows-1252');
        } catch (error) {
            expect(error).toMatchObject({ encoding: 'windows-1252', character: '👋' });
        }
        expect.assertions(2);
    });
});

describe('round trips', () => {
    it('keeps every byte of files in all supported encodings', () => {
        const text = 'Grüße 👋\r\nline 2\n';
        const samples = [
            utf8(text),
            new Uint8Array([0xEF, 0xBB, 0xBF, ...utf8(text)]),
            encodeText(text, 'utf-16le'),
            encodeText(text, 'utf-16be'),
            bytes(0x47, 0x72, 0xFC, 0xDF, 0x65, 0x0D, 0x0A),
        ];
        for (const sample of samples) {
            expect([...roundTrip(sample)]).toEqual([...sample]);
        }
    });

    it('keeps random bytes unchanged, whatever they were detected as', () => {
        for (let seed = 1; seed <= 500; seed++) {
            const data = randomBytes(seed, 40);
            expect([seed, ...roundTrip(data)]).toEqual([seed, ...data]);
        }
    });

    it('writes the byte order mark for UTF-16 and UTF-8 with BOM', () => {
        expect([...encodeText('a', 'utf-16le')]).toEqual([0xFF, 0xFE, 0x61, 0x00]);
        expect([...encodeText('a', 'utf-16be')]).toEqual([0xFE, 0xFF, 0x00, 0x61]);
        expect([...encodeText('a', 'utf-8-bom')]).toEqual([0xEF, 0xBB, 0xBF, 0x61]);
        expect(decodeText(bytes(0xFF, 0xFE, 0x3D, 0xD8, 0x4B, 0xDC), 'utf-16le')).toBe('👋');
    });
});

describe('UTF-8 without TextDecoder', () => {
    it('the JavaScript decoder gives the same text as TextDecoder', () => {
        const text = 'ASCII, Grüße, €, → ✓, 👋🏽, 𝄞 and a long tail '.repeat(500); // longer than one slice
        const data = utf8(text);
        expect(decodeUtf8Fallback(data)).toBe(text);
    });

    it('is used when the engine has no TextDecoder', () => {
        const original = globalThis.TextDecoder;
        // @ts-expect-error: simulate an engine without TextDecoder
        delete globalThis.TextDecoder;
        try {
            expect(decodeText(utf8('Grüße 👋'), 'utf-8')).toBe('Grüße 👋');
        } finally {
            globalThis.TextDecoder = original;
        }
    });
});
