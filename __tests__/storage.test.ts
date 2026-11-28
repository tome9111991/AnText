import * as DocumentPicker from 'expo-document-picker';
import { Directory, File } from 'expo-file-system';

import {
    getPendingFile, loadFileContentStr, pickFileAndRead, readFileFromUri, saveFileContent, saveNewFileContent,
} from '../src/storage';

// A fake file system: file contents by URI, plus the URIs the app has no write access to.
let files: Record<string, string>;
let readOnly: Set<string>;
let openModes: string[];

jest.mock('expo-file-system', () => ({
    FileMode: { ReadOnly: 'r', WriteOnly: 'w', Append: 'wa', Truncate: 'wt', ReadWrite: 'rw' },
    File: jest.fn(),
    Directory: { pickDirectoryAsync: jest.fn() },
}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));

const MockFile = File as unknown as jest.Mock;
const pickDirectory = Directory.pickDirectoryAsync as jest.Mock;
const picker = DocumentPicker as jest.Mocked<typeof DocumentPicker>;

function fakeFile(uri: string) {
    return {
        uri,
        text: async () => {
            if (!(uri in files)) throw new Error(`Unable to open input stream for URI: ${uri}`);
            return files[uri];
        },
        open: (mode: string) => {
            openModes.push(mode);
            if (readOnly.has(uri)) throw new Error('SecurityException: no write permission');
            if (mode === 'wt') files[uri] = '';
            return {
                writeBytes: async (bytes: Uint8Array) => { files[uri] += new TextDecoder().decode(bytes); },
                close: jest.fn(),
            };
        },
    };
}

function pickFolder(dirUri: string) {
    const createFile = jest.fn((name: string) => {
        const uri = `${dirUri}/${name}`;
        files[uri] = '';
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
    getPendingFile(); // clear state left over from other tests
    // storage.js logs every failure; keep the test output readable.
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
});

describe('loadFileContentStr', () => {
    it('returns an empty string for new files', async () => {
        await expect(loadFileContentStr('new')).resolves.toBe('');
        await expect(loadFileContentStr('')).resolves.toBe('');
        expect(MockFile).not.toHaveBeenCalled();
    });

    it('reads the URI exactly as given (no decoding)', async () => {
        const uri = 'content://com.android.externalstorage.documents/document/primary%3ADownload%2Fa.txt';
        files[uri] = 'hello';
        await expect(loadFileContentStr(uri)).resolves.toBe('hello');
        expect(MockFile).toHaveBeenCalledWith(uri);
    });

    it('reads files from other providers such as Downloads', async () => {
        const uri = 'content://com.android.providers.downloads.documents/document/1193';
        files[uri] = 'from Downloads';
        await expect(loadFileContentStr(uri)).resolves.toBe('from Downloads');
    });

    it('fails when the file cannot be read', async () => {
        await expect(loadFileContentStr('content://x/missing.txt')).rejects.toThrow('Unable to open input stream');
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
        files[uri] = 'a much longer old content';
        await expect(saveFileContent(uri, '{}', 'application/json', 'a.json')).resolves.toBe(true);
        expect(files[uri]).toBe('{}');
        expect(openModes).toEqual(['wt']); // plain "w" leaves old bytes behind on some providers
        expect(pickDirectory).not.toHaveBeenCalled();
    });

    it('writes UTF-8', async () => {
        files['content://x/u.txt'] = '';
        await saveFileContent('content://x/u.txt', 'Grüße 👋');
        expect(files['content://x/u.txt']).toBe('Grüße 👋');
    });

    it('saves a copy with the original name when the direct write fails', async () => {
        readOnly.add('content://x/a.json');
        const createFile = pickFolder('content://dir');

        await expect(saveFileContent('content://x/a.json', '{}', 'application/json', 'a.json')).resolves.toBe('content://dir/a.json');
        expect(createFile).toHaveBeenCalledWith('a.json', 'application/json');
        expect(files['content://dir/a.json']).toBe('{}');
    });

    it('fails when the user does not pick a folder', async () => {
        readOnly.add('content://x/a.txt');
        pickDirectory.mockRejectedValue(new Error('The file picker was cancelled by the user'));
        await expect(saveFileContent('content://x/a.txt', 'x')).rejects.toThrow('Permission denied');
    });
});

describe('saveNewFileContent', () => {
    it('creates the file in the chosen folder', async () => {
        const createFile = pickFolder('content://dir');

        await expect(saveNewFileContent('text')).resolves.toBe('content://dir/Untitled.txt');
        expect(createFile).toHaveBeenCalledWith('Untitled.txt', 'text/plain');
        expect(files['content://dir/Untitled.txt']).toBe('text');
    });

    it('fails when the user does not pick a folder', async () => {
        pickDirectory.mockRejectedValue(new Error('The file picker was cancelled by the user'));
        await expect(saveNewFileContent('text')).rejects.toThrow('Permission denied');
    });
});
