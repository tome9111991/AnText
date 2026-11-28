import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';

import {
    getPendingFile, loadFileContentStr, pickFileAndRead, readFileFromUri, saveFileContent, saveNewFileContent,
} from '../src/storage';

jest.mock('expo-file-system/legacy', () => ({
    readAsStringAsync: jest.fn(),
    writeAsStringAsync: jest.fn(),
    StorageAccessFramework: {
        requestDirectoryPermissionsAsync: jest.fn(),
        createFileAsync: jest.fn(),
    },
}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));

const fs = FileSystem as jest.Mocked<typeof FileSystem>;
const saf = FileSystem.StorageAccessFramework as jest.Mocked<typeof FileSystem.StorageAccessFramework>;
const picker = DocumentPicker as jest.Mocked<typeof DocumentPicker>;

beforeEach(() => {
    jest.resetAllMocks();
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
        expect(fs.readAsStringAsync).not.toHaveBeenCalled();
    });

    it('reads the URI exactly as given (no decoding)', async () => {
        const uri = 'content://docs/document/primary%3ADownload%2Fa.txt';
        fs.readAsStringAsync.mockResolvedValue('hello');
        await expect(loadFileContentStr(uri)).resolves.toBe('hello');
        expect(fs.readAsStringAsync).toHaveBeenCalledWith(uri, { encoding: 'utf8' });
    });

    it('falls back to fetch when the file system cannot read the URI', async () => {
        fs.readAsStringAsync.mockRejectedValue(new Error('unsupported'));
        globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => 'from fetch' }) as any;
        await expect(loadFileContentStr('content://x/a.txt')).resolves.toBe('from fetch');
    });

    it('fails instead of showing an error page as file content', async () => {
        fs.readAsStringAsync.mockRejectedValue(new Error('unsupported'));
        globalThis.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404, text: async () => 'Not Found' }) as any;
        await expect(loadFileContentStr('content://x/a.txt')).rejects.toThrow('404');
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
    it('writes directly to the original URI when possible', async () => {
        fs.writeAsStringAsync.mockResolvedValue();
        await expect(saveFileContent('content://x/a.json', '{}', 'application/json', 'a.json')).resolves.toBe(true);
        expect(fs.writeAsStringAsync).toHaveBeenCalledWith('content://x/a.json', '{}', { encoding: 'utf8' });
        expect(saf.requestDirectoryPermissionsAsync).not.toHaveBeenCalled();
    });

    it('saves a copy with the original name when the direct write fails', async () => {
        fs.writeAsStringAsync.mockRejectedValueOnce(new Error('EACCES')).mockResolvedValueOnce();
        saf.requestDirectoryPermissionsAsync.mockResolvedValue({ granted: true, directoryUri: 'content://dir' });
        saf.createFileAsync.mockResolvedValue('content://dir/a.json');

        await expect(saveFileContent('content://x/a.json', '{}', 'application/json', 'a.json')).resolves.toBe('content://dir/a.json');
        expect(saf.createFileAsync).toHaveBeenCalledWith('content://dir', 'a.json', 'application/json');
        expect(fs.writeAsStringAsync).toHaveBeenLastCalledWith('content://dir/a.json', '{}', { encoding: 'utf8' });
    });

    it('fails when the user does not pick a folder', async () => {
        fs.writeAsStringAsync.mockRejectedValue(new Error('EACCES'));
        saf.requestDirectoryPermissionsAsync.mockResolvedValue({ granted: false });
        await expect(saveFileContent('content://x/a.txt', 'x')).rejects.toThrow('Permission denied');
        expect(saf.createFileAsync).not.toHaveBeenCalled();
    });
});

describe('saveNewFileContent', () => {
    it('creates the file in the chosen folder', async () => {
        saf.requestDirectoryPermissionsAsync.mockResolvedValue({ granted: true, directoryUri: 'content://dir' });
        saf.createFileAsync.mockResolvedValue('content://dir/Untitled.txt');
        fs.writeAsStringAsync.mockResolvedValue();

        await expect(saveNewFileContent('text')).resolves.toBe('content://dir/Untitled.txt');
        expect(saf.createFileAsync).toHaveBeenCalledWith('content://dir', 'Untitled.txt', 'text/plain');
        expect(fs.writeAsStringAsync).toHaveBeenCalledWith('content://dir/Untitled.txt', 'text', { encoding: 'utf8' });
    });
});
