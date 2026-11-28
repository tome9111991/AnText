import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, FileMode } from 'expo-file-system';

let PendingFile = null;

export const setPendingFile = (fileData) => {
    PendingFile = fileData;
};

export const getPendingFile = () => {
    const file = PendingFile;
    PendingFile = null;
    return file;
};

export const loadFileContentStr = async (uri) => {
    try {
        if (!uri || uri === 'new') return '';
        // Do NOT decodeURIComponent here, it destroys important path encoded segments from Android DocumentPicker
        return await new File(uri).text();
    } catch (error) {
        console.error('Error in loadFileContentStr:', error);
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
const writeText = async (uri, content) => {
    const handle = new File(uri).open(FileMode.Truncate);
    try {
        await handle.writeBytes(new TextEncoder().encode(content));
    } finally {
        handle.close();
    }
};

// Lets the user pick a folder (Storage Access Framework) and creates the file there.
const createFileInPickedFolder = async (fileName, mimeType) => {
    let directory;
    try {
        directory = await Directory.pickDirectoryAsync();
    } catch (error) {
        throw new Error('Permission denied to save file.', { cause: error });
    }
    return directory.createFile(fileName, mimeType);
};

export const saveFileContent = async (uri, content, mimeType = 'text/plain', fileName = 'edited_file.txt') => {
    try {
        try {
            await writeText(uri, content);
            return true;
        } catch (directWriteError) {
            // No write access to the original (e.g. the provider is read-only): save a copy instead.
            console.log('Direct write failed, saving a copy:', directWriteError);
            const newFile = await createFileInPickedFolder(fileName || 'edited_file.txt', mimeType || 'text/plain');
            await writeText(newFile.uri, content);
            return newFile.uri;
        }
    } catch (error) {
        console.error('Error saving file:', error);
        throw error;
    }
};

export const saveNewFileContent = async (content, fileName = 'Untitled.txt', mimeType = 'text/plain') => {
    try {
        const newFile = await createFileInPickedFolder(fileName, mimeType);
        await writeText(newFile.uri, content);
        return newFile.uri;
    } catch (error) {
        console.error('Error saving new file:', error);
        throw error;
    }
};
