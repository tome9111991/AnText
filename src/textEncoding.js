// Text encodings of opened files. A file is decoded with the encoding it was detected in and saved
// back in the same encoding, so opening and saving a file never changes bytes nobody edited.
//
// Detection: a byte order mark decides (UTF-8, UTF-16 LE/BE); otherwise valid UTF-8 is UTF-8 and
// anything else is Windows-1252, the usual encoding of older Windows/Latin-1 text files.

export const ENCODING_LABELS = {
    'utf-8': 'UTF-8',
    'utf-8-bom': 'UTF-8 with BOM',
    'utf-16le': 'UTF-16 LE',
    'utf-16be': 'UTF-16 BE',
    'windows-1252': 'Windows-1252',
};

/** Thrown when the text contains a character the file's encoding cannot store. */
export class UnencodableTextError extends Error {
    constructor(encoding, character) {
        super(`${ENCODING_LABELS[encoding] ?? encoding} cannot store the character "${character}"`);
        this.name = 'UnencodableTextError';
        this.encoding = encoding;
        this.character = character;
    }
}

/** Thrown when a file is not text at all (database, image, archive, encrypted data, ...). */
export class BinaryFileError extends Error {
    constructor() {
        super('The file is not a text file');
        this.name = 'BinaryFileError';
    }
}

// Control characters that do not occur in text files (tab, line feed, form feed, carriage return
// and escape do: ANSI colours in logs). Text has none or very few of them; binary data many.
const isBinaryControl = (b) => b < 0x20 ? b !== 0x09 && b !== 0x0A && b !== 0x0C && b !== 0x0D && b !== 0x1B : b === 0x7F;

/**
 * Like most editors: a NUL byte or many control characters in the first 8 KB mean binary data.
 * UTF-16 files are exempt, half of their bytes are NUL.
 */
export function looksBinary(bytes, encoding) {
    if (encoding === 'utf-16le' || encoding === 'utf-16be') return false;
    const sample = bytes.subarray(0, 8192);
    let controls = 0;
    for (let i = 0; i < sample.length; i++) {
        if (sample[i] === 0) return true;
        if (isBinaryControl(sample[i])) controls++;
    }
    return controls > sample.length * 0.1;
}

// Windows-1252 bytes 0x80-0x9F as in the WHATWG Encoding Standard. The five bytes Windows leaves
// undefined (0x81, 0x8D, 0x8F, 0x90, 0x9D) map to the C1 control with the same number, so every byte
// sequence decodes and encodes back unchanged, even if a file was guessed wrong.
const CP1252_HIGH = [
    0x20AC, 0x0081, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008D, 0x017D, 0x008F,
    0x0090, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x009D, 0x017E, 0x0178,
];
const CP1252_ENCODE = new Map(CP1252_HIGH.map((code, i) => [code, 0x80 + i]));

const UTF8_BOM = [0xEF, 0xBB, 0xBF];

export function detectEncoding(bytes) {
    if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return 'utf-8-bom';
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return 'utf-16le';
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return 'utf-16be';
    return isValidUtf8(bytes) ? 'utf-8' : 'windows-1252';
}

/** Strict UTF-8 check: no overlong forms, no surrogates, nothing above U+10FFFF. */
export function isValidUtf8(bytes) {
    const n = bytes.length;
    let i = 0;
    while (i < n) {
        const b = bytes[i];
        if (b < 0x80) { i++; continue; }
        let extra;
        let min = 0x80;
        let max = 0xBF; // allowed range of the first continuation byte
        if (b >= 0xC2 && b <= 0xDF) extra = 1;
        else if (b >= 0xE0 && b <= 0xEF) {
            extra = 2;
            if (b === 0xE0) min = 0xA0; // overlong
            if (b === 0xED) max = 0x9F; // surrogates
        } else if (b >= 0xF0 && b <= 0xF4) {
            extra = 3;
            if (b === 0xF0) min = 0x90; // overlong
            if (b === 0xF4) max = 0x8F; // above U+10FFFF
        } else return false;
        if (i + extra >= n) return false; // truncated at the end of the file
        const c1 = bytes[i + 1];
        if (c1 < min || c1 > max) return false;
        for (let k = 2; k <= extra; k++) {
            const c = bytes[i + k];
            if (c < 0x80 || c > 0xBF) return false;
        }
        i += extra + 1;
    }
    return true;
}

// String.fromCharCode in slices: one call per code unit is slow, one call for everything overflows the stack.
function codeUnitsToString(units, length) {
    const SLICE = 8192;
    let s = '';
    for (let i = 0; i < length; i += SLICE) {
        s += String.fromCharCode.apply(null, units.subarray(i, Math.min(i + SLICE, length)));
    }
    return s;
}

// Decodes bytes that are valid UTF-8 (checked by isValidUtf8) without TextDecoder.
export function decodeUtf8Fallback(bytes) {
    const units = new Uint16Array(bytes.length);
    let n = 0;
    for (let i = 0; i < bytes.length;) {
        const b = bytes[i];
        let cp;
        if (b < 0x80) { cp = b; i += 1; }
        else if (b < 0xE0) { cp = ((b & 0x1F) << 6) | (bytes[i + 1] & 0x3F); i += 2; }
        else if (b < 0xF0) { cp = ((b & 0x0F) << 12) | ((bytes[i + 1] & 0x3F) << 6) | (bytes[i + 2] & 0x3F); i += 3; }
        else {
            cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3F) << 12) | ((bytes[i + 2] & 0x3F) << 6) | (bytes[i + 3] & 0x3F);
            i += 4;
        }
        if (cp > 0xFFFF) {
            cp -= 0x10000;
            units[n++] = 0xD800 | (cp >> 10);
            units[n++] = 0xDC00 | (cp & 0x3FF);
        } else {
            units[n++] = cp;
        }
    }
    return codeUnitsToString(units, n);
}

function decodeUtf8(bytes) {
    if (typeof TextDecoder === 'function') {
        try {
            // ignoreBOM: the BOM was already cut off; a second one belongs to the text.
            return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
        } catch {
            // Engine without (this) TextDecoder support: decode in JavaScript.
        }
    }
    return decodeUtf8Fallback(bytes);
}

function decodeUtf16(bytes, littleEndian) {
    const count = bytes.length >> 1;
    const units = new Uint16Array(count);
    for (let i = 0; i < count; i++) {
        const lo = bytes[2 * i + (littleEndian ? 0 : 1)];
        const hi = bytes[2 * i + (littleEndian ? 1 : 0)];
        units[i] = (hi << 8) | lo;
    }
    // An odd trailing byte cannot be a character.
    return codeUnitsToString(units, count) + (bytes.length % 2 ? '�' : '');
}

function decodeWindows1252(bytes) {
    const units = new Uint16Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        units[i] = b >= 0x80 && b <= 0x9F ? CP1252_HIGH[b - 0x80] : b;
    }
    return codeUnitsToString(units, bytes.length);
}

export function decodeText(bytes, encoding) {
    switch (encoding) {
        case 'utf-8': return decodeUtf8(bytes);
        case 'utf-8-bom': return decodeUtf8(bytes.subarray(3));
        case 'utf-16le': return decodeUtf16(bytes.subarray(2), true);
        case 'utf-16be': return decodeUtf16(bytes.subarray(2), false);
        case 'windows-1252': return decodeWindows1252(bytes);
        default: throw new Error(`Unknown encoding: ${encoding}`);
    }
}

function characterAt(text, i) {
    return String.fromCodePoint(text.codePointAt(i));
}

function encodeUtf16(text, littleEndian) {
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes[0] = littleEndian ? 0xFF : 0xFE;
    bytes[1] = littleEndian ? 0xFE : 0xFF;
    for (let i = 0; i < text.length; i++) {
        const unit = text.charCodeAt(i);
        bytes[2 + 2 * i + (littleEndian ? 0 : 1)] = unit & 0xFF;
        bytes[2 + 2 * i + (littleEndian ? 1 : 0)] = unit >> 8;
    }
    return bytes;
}

function encodeWindows1252(text) {
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        let b;
        if (code < 0x80 || (code >= 0xA0 && code <= 0xFF)) b = code;
        else b = CP1252_ENCODE.get(code);
        if (b === undefined) throw new UnencodableTextError('windows-1252', characterAt(text, i));
        bytes[i] = b;
    }
    return bytes;
}

/** Encodes the text for saving; throws UnencodableTextError if the encoding cannot store it. */
export function encodeText(text, encoding) {
    switch (encoding) {
        case 'utf-8': return new TextEncoder().encode(text);
        case 'utf-8-bom': {
            const body = new TextEncoder().encode(text);
            const bytes = new Uint8Array(3 + body.length);
            bytes.set(UTF8_BOM);
            bytes.set(body, 3);
            return bytes;
        }
        case 'utf-16le': return encodeUtf16(text, true);
        case 'utf-16be': return encodeUtf16(text, false);
        case 'windows-1252': return encodeWindows1252(text);
        default: throw new Error(`Unknown encoding: ${encoding}`);
    }
}
