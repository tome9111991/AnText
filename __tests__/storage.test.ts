import * as DocumentPicker from 'expo-document-picker';
import { Directory, File } from 'expo-file-system';

import { createDocumentAsync, isSaveDialogAvailable } from '../modules/save-document';

import {
    getPendingFile, loadFile, pickFileAndRead, readFileFromUri, saveFileContent, saveNewFileContent,
} from '../src/storage';
import { BinaryFileError, UnencodableTextError } from '../src/textEncoding';

// A fake file system: file bytes by URI, plus the URIs the app has no write access to.
let files: Record<string, Uint8Array>;
let readOnly: Set<string>;
let openModes: string[];

jest.mock('expo-file-system', () => ({
    FileMode: { ReadOnly: 'r', WriteOnly: 'w', Append: 'wa', Truncate: 'wt', ReadWrite: 'rw' },
    File: jest.fn(),
    Directory: { pickDirectoryAsync: jest.fn() },
}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('../modules/save-document', () => ({ createDocumentAsync: jest.fn(), isSaveDialogAvailable: jest.fn() }));

const MockFile = File as unknown as jest.Mock;
const pickDirectory = Directory.pickDirectoryAsync as jest.Mock;
const picker = DocumentPicker as jest.Mocked<typeof DocumentPicker>;
const saveDialog = createDocumentAsync as jest.Mock;
const hasSaveDialog = isSaveDialogAvailable as jest.Mock;

function fakeFile(uri: string) {
    return {
        uri,
        bytes: async () => {
            if (!(uri in files)) throw new Error(`Unable to open input stream for URI: ${uri}`);
            return files[uri];
        },
        open: (mode: string) => {
            openModes.push(mode);
            if (readOnly.has(uri)) throw new Error('SecurityException: no write permission');
            if (mode === 'wt') files[uri] = new Uint8Array();
            return {
                writeBytes: async (bytes: Uint8Array) => { files[uri] = new Uint8Array([...files[uri], ...bytes]); },
                close: jest.fn(),
            };
        },
    };
}

const utf8 = (text: string) => new TextEncoder().encode(text);
const textOf = (uri: string) => new TextDecoder().decode(files[uri]);

// The system "Save as" dialog: the user saves the file as savedName in dirUri.
function saveAs(dirUri: string, savedName?: string) {
    saveDialog.mockImplementation(async (fileName: string) => {
        const name = savedName ?? fileName;
        const uri = `${dirUri}/${name}`;
        files[uri] = new Uint8Array();
        return { uri, name };
    });
}

// Expo Go, without the SaveDocument module: the folder picker.
function pickFolder(dirUri: string) {
    hasSaveDialog.mockReturnValue(false);
    const createFile = jest.fn((name: string) => {
        const uri = `${dirUri}/${name}`;
        files[uri] = new Uint8Array();
        return fakeFile(uri);
    });
    pickDirectory.mockResolvedValue({ uri: dirUri, createFile });
    return createFile;
}

beforeEach(() => {
    jest.resetAllMocks();
    files = {};
    readOnly = new Set();
    openModes = [];
    MockFile.mockImplementation((uri: string) => fakeFile(uri));
    hasSaveDialog.mockReturnValue(true);
    getPendingFile(); // clear state left over from other tests
    // storage.js logs every failure; keep the test output readable.
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
});

describe('loadFile', () => {
    it('returns an empty UTF-8 text for new files', async () => {
        await expect(loadFile('new')).resolves.toEqual({ text: '', encoding: 'utf-8' });
        await expect(loadFile('')).resolves.toEqual({ text: '', encoding: 'utf-8' });
        expect(MockFile).not.toHaveBeenCalled();
    });

    it('reads the URI exactly as given (no decoding)', async () => {
        const uri = 'content://com.android.externalstorage.documents/document/primary%3ADownload%2Fa.txt';
        files[uri] = utf8('hello');
        await expect(loadFile(uri)).resolves.toEqual({ text: 'hello', encoding: 'utf-8' });
        expect(MockFile).toHaveBeenCalledWith(uri);
    });

    it('reads files from other providers such as Downloads', async () => {
        const uri = 'content://com.android.providers.downloads.documents/document/1193';
        files[uri] = utf8('from Downloads');
        await expect(loadFile(uri)).resolves.toEqual({ text: 'from Downloads', encoding: 'utf-8' });
    });

    it('detects files that are not UTF-8', async () => {
        files['content://x/latin1.txt'] = new Uint8Array([0x47, 0x72, 0xFC, 0xDF, 0x65]); // "Grüße" in Windows-1252
        await expect(loadFile('content://x/latin1.txt')).resolves.toEqual({ text: 'Grüße', encoding: 'windows-1252' });
    });

    it('refuses binary files such as a KeePass database', async () => {
        files['content://x/db.kdbx'] = new Uint8Array([0x03, 0xD9, 0xA2, 0x9A, 0x67, 0xFB, 0x4B, 0xB5, 0x01, 0x00, 0x04, 0x00, 0x8F, 0x13]);
        await expect(loadFile('content://x/db.kdbx')).rejects.toBeInstanceOf(BinaryFileError);
        expect(console.error).not.toHaveBeenCalled(); // expected outcome, Expo Go would show it as a red error
    });

    it('fails when the file cannot be read', async () => {
        await expect(loadFile('content://x/missing.txt')).rejects.toThrow('Unable to open input stream');
    });
});

describe('opening files', () => {
    it('returns null when the picker is cancelled', async () => {
        picker.getDocumentAsync.mockResolvedValue({ canceled: true, assets: null } as any);
        await expect(pickFileAndRead()).resolves.toBeNull();
        expect(getPendingFile()).toBeNull();
    });

    it('stores the picked file as pending file, which can be taken once', async () => {
        picker.getDocumentAsync.mockResolvedValue({
            canceled: false,
            assets: [{ uri: 'content://x/1', name: 'a.py', mimeType: 'text/x-python' }],
        } as any);
        const expected = { uri: 'content://x/1', name: 'a.py', mimeType: 'text/x-python' };
        await expect(pickFileAndRead()).resolves.toEqual(expected);
        expect(getPendingFile()).toEqual(expected);
        expect(getPendingFile()).toBeNull();
    });

    it('the picker only offers text and code files', async () => {
        picker.getDocumentAsync.mockResolvedValue({ canceled: true, assets: null } as any);
        await pickFileAndRead();
        const { type } = picker.getDocumentAsync.mock.calls[0][0] as { type: string[] };
        expect(type).toEqual(expect.arrayContaining([
            'text/*', 'application/json', 'application/xml', 'application/javascript',
            'application/octet-stream', // unknown extensions (.kt, .toml, Dockerfile, ...)
            'video/mp2t', // .ts on Android
        ]));
        expect(type).not.toContain('*/*');
        for (const binary of ['image/', 'audio/', 'application/pdf', 'application/zip']) {
            expect(type.filter((t) => t.startsWith(binary) && t !== 'image/svg+xml')).toEqual([]);
        }
    });

    it('derives the file name from an intent URI', async () => {
        const file = await readFileFromUri('content://docs/document/primary%3ADownload%2Fnotes.md');
        expect(file).toEqual({ uri: 'content://docs/document/primary%3ADownload%2Fnotes.md', name: 'notes.md', mimeType: 'text/plain' });
    });

    it('survives malformed escape sequences in the URI', async () => {
        const file = await readFileFromUri('content://x/bad%E0%A4%A');
        expect(file.name).toBe('Opened File');
    });
});

describe('saveFileContent', () => {
    it('overwrites the original file in truncate mode', async () => {
        const uri = 'content://com.android.providers.downloads.documents/document/7';
        files[uri] = utf8('a much longer old content');
        await expect(saveFileContent(uri, '{}', 'a.json')).resolves.toEqual({ uri, name: 'a.json' });
        expect(textOf(uri)).toBe('{}');
        expect(openModes).toEqual(['wt']); // plain "w" leaves old bytes behind on some providers
        expect(saveDialog).not.toHaveBeenCalled();
    });

    it('writes UTF-8 by default', async () => {
        files['content://x/u.txt'] = new Uint8Array();
        await saveFileContent('content://x/u.txt', 'Grüße 👋');
        expect(textOf('content://x/u.txt')).toBe('Grüße 👋');
    });

    it('opening and saving keeps the encoding and every byte', async () => {
        const original = new Uint8Array([0x47, 0x72, 0xFC, 0xDF, 0x65, 0x0D, 0x0A, 0x80, 0x81]);
        files['content://x/old.txt'] = original;
        const { text, encoding } = await loadFile('content://x/old.txt');
        await saveFileContent('content://x/old.txt', text, 'old.txt', encoding);
        expect([...files['content://x/old.txt']]).toEqual([...original]);
    });

    it('does not touch the file when the encoding cannot store the text', async () => {
        files['content://x/old.txt'] = new Uint8Array([0x61]);
        await expect(saveFileContent('content://x/old.txt', 'a→', 'old.txt', 'windows-1252'))
            .rejects.toBeInstanceOf(UnencodableTextError);
        expect([...files['content://x/old.txt']]).toEqual([0x61]);
        expect(openModes).toEqual([]);
        expect(saveDialog).not.toHaveBeenCalled();
    });

    it('saves a copy via the save dialog when the direct write fails', async () => {
        readOnly.add('content://x/a.json');
        saveAs('content://dir');

        await expect(saveFileContent('content://x/a.json', '{}', 'a.json'))
            .resolves.toEqual({ uri: 'content://dir/a.json', name: 'a.json' });
        expect(saveDialog).toHaveBeenCalledWith('a.json');
        expect(textOf('content://dir/a.json')).toBe('{}');
    });

    it('resolves null when the user cancels the save dialog', async () => {
        readOnly.add('content://x/a.txt');
        saveDialog.mockResolvedValue(null);
        await expect(saveFileContent('content://x/a.txt', 'x')).resolves.toBeNull();
    });
});

describe('saveNewFileContent', () => {
    it('creates the file via the save dialog, which can save anywhere (also in Download)', async () => {
        saveAs('content://com.android.providers.downloads.documents/tree/downloads');

        await expect(saveNewFileContent('text')).resolves.toEqual({
            uri: 'content://com.android.providers.downloads.documents/tree/downloads/Untitled.txt',
            name: 'Untitled.txt',
        });
        expect(saveDialog).toHaveBeenCalledWith('Untitled.txt');
        expect(textOf('content://com.android.providers.downloads.documents/tree/downloads/Untitled.txt')).toBe('text');
        expect(pickDirectory).not.toHaveBeenCalled();
    });

    it('returns the name the user gave the file in the dialog', async () => {
        saveAs('content://dir', 'script.py');
        await expect(saveNewFileContent('print(1)')).resolves.toEqual({ uri: 'content://dir/script.py', name: 'script.py' });
        expect(textOf('content://dir/script.py')).toBe('print(1)');
    });

    it('resolves null and writes nothing when the user cancels the save dialog', async () => {
        saveDialog.mockResolvedValue(null);
        await expect(saveNewFileContent('text')).resolves.toBeNull();
        expect(openModes).toEqual([]);
    });

    it('falls back to the folder picker without the save dialog (Expo Go)', async () => {
        const createFile = pickFolder('content://dir');
        await expect(saveNewFileContent('text')).resolves.toEqual({ uri: 'content://dir/Untitled.txt', name: 'Untitled.txt' });
        expect(createFile).toHaveBeenCalledWith('Untitled.txt', 'application/octet-stream');
        expect(textOf('content://dir/Untitled.txt')).toBe('text');
        expect(saveDialog).not.toHaveBeenCalled();
    });

    it('resolves null when no folder is picked in the fallback', async () => {
        hasSaveDialog.mockReturnValue(false);
        pickDirectory.mockRejectedValue(new Error('The file picker was cancelled by the user'));
        await expect(saveNewFileContent('text')).resolves.toBeNull();
    });
});
