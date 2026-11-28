import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, FileMode } from 'expo-file-system';

import { createDocumentAsync, isSaveDialogAvailable } from '../modules/save-document';
import { BinaryFileError, decodeText, detectEncoding, encodeText, looksBinary } from './textEncoding';

let PendingFile = null;

export const setPendingFile = (fileData) => {
    PendingFile = fileData;
};

export const getPendingFile = () => {
    const file = PendingFile;
    PendingFile = null;
    return file;
};

// Reads a file and detects its encoding: { text, encoding }. Pass the encoding to the save
// functions so the file is written back the way it was.
export const loadFile = async (uri) => {
    try {
        if (!uri || uri === 'new') return { text: '', encoding: 'utf-8' };
        // Do NOT decodeURIComponent here, it destroys important path encoded segments from Android DocumentPicker
        const bytes = await new File(uri).bytes();
        const encoding = detectEncoding(bytes);
        // Editing binary data as text would damage it (e.g. line endings get normalized).
        if (looksBinary(bytes, encoding)) throw new BinaryFileError();
        return { text: decodeText(bytes, encoding), encoding };
    } catch (error) {
        // A binary file is an expected outcome the editor shows itself, not an error worth logging.
        if (!(error instanceof BinaryFileError)) console.error('Error in loadFile:', error);
        throw error;
    }
};

// What the file picker shows: text and code files. Hides images, audio, video, PDFs, archives, APKs
// and office documents.
// - application/octet-stream: Android does not know many code extensions (.kt, .toml, .env,
//   Dockerfile, .gitignore, ...) and reports them as octet-stream; without it they would be hidden.
// - video/mp2t: Android maps .ts (TypeScript) to MPEG transport stream.
export const PICKABLE_MIME_TYPES = [
    'text/*',
    'application/octet-stream',
    'application/json', 'application/ld+json', 'application/manifest+json', 'application/geo+json',
    'application/x-ipynb+json',
    'application/xml', 'application/xhtml+xml', 'application/rss+xml', 'application/atom+xml',
    'application/gpx+xml', 'application/vnd.google-earth.kml+xml', 'image/svg+xml',
    'application/javascript', 'application/x-javascript', 'application/ecmascript',
    'application/typescript', 'application/x-typescript', 'video/mp2t',
    'application/x-python', 'application/x-python-code',
    'application/x-sh', 'application/x-shellscript', 'application/x-csh',
    'application/x-php', 'application/x-httpd-php', 'application/x-ruby', 'application/x-perl',
    'application/sql', 'application/x-sql',
    'application/yaml', 'application/x-yaml', 'application/toml',
    'application/csv', 'application/x-tex', 'application/x-latex', 'application/x-subrip',
    'application/x-desktop', 'application/x-wine-extension-ini',
];

export const pickFileAndRead = async () => {
    try {
        const result = await DocumentPicker.getDocumentAsync({
            type: PICKABLE_MIME_TYPES,
            copyToCacheDirectory: false, // Prevents creating duplicate cache files for huge files
        });

        if (result.canceled) {
            return null;
        }

        const file = result.assets[0];

        const fileData = {
            uri: file.uri,
            name: file.name,
            mimeType: file.mimeType,
        };
        setPendingFile(fileData);

        return fileData;
    } catch (error) {
        console.error('Error reading file:', error);
        throw error;
    }
};

export const readFileFromUri = async (uri) => {
    let name = 'Opened File';
    try {
        const decoded = decodeURIComponent(uri);
        const parts = decoded.split('/');
        const lastPart = parts[parts.length - 1];
        if (lastPart) name = lastPart;
    } catch {
        // Malformed escape sequence: keep the default name.
    }

    const fileData = {
        uri: uri,
        name: name,
        mimeType: 'text/plain',
    };
    setPendingFile(fileData);

    return fileData;
};


// Overwrites the file. Truncate mode ("wt") matters for content:// URIs: with plain "w" some
// providers (Downloads, media, cloud) keep the old bytes past the new end when the text got shorter.
const writeBytes = async (uri, bytes) => {
    const handle = new File(uri).open(FileMode.Truncate);
    try {
        await handle.writeBytes(bytes);
    } finally {
        handle.close();
    }
};

// Asks the user where to save and creates the (empty) file there: { uri, name }, or null when the
// user cancels. The name can differ from fileName: the user may rename the file in the dialog.
const createFileForSaving = async (fileName) => {
    if (isSaveDialogAvailable()) return createDocumentAsync(fileName);

    // Expo Go has no SaveDocument module: fall back to the folder picker, which Android 11+ does
    // not allow for Download and the storage root ("Can't use this folder").
    let directory;
    try {
        directory = await Directory.pickDirectoryAsync();
    } catch {
        return null; // cancelled
    }
    // octet-stream keeps the name as given; a concrete type can make providers append an extension.
    const file = directory.createFile(fileName, 'application/octet-stream');
    return { uri: file.uri, name: fileName };
};

// Both save functions resolve { uri, name } of the written file, or null when the user cancelled
// the save dialog (nothing was written). They encode first: if the encoding cannot store the text
// (UnencodableTextError), nothing has been written or asked yet.
export const saveFileContent = async (uri, content, fileName = 'edited_file.txt', encoding = 'utf-8') => {
    try {
        const bytes = encodeText(content, encoding);
        try {
            await writeBytes(uri, bytes);
            return { uri, name: fileName };
        } catch (directWriteError) {
            // No write access to the original (e.g. the provider is read-only): save a copy instead.
            console.log('Direct write failed, saving a copy:', directWriteError);
            const copy = await createFileForSaving(fileName || 'edited_file.txt');
            if (copy) await writeBytes(copy.uri, bytes);
            return copy;
        }
    } catch (error) {
        console.error('Error saving file:', error);
        throw error;
    }
};

export const saveNewFileContent = async (content, fileName = 'Untitled.txt', encoding = 'utf-8') => {
    try {
        const bytes = encodeText(content, encoding);
        const newFile = await createFileForSaving(fileName);
        if (newFile) await writeBytes(newFile.uri, bytes);
        return newFile;
    } catch (error) {
        console.error('Error saving new file:', error);
        throw error;
    }
};
