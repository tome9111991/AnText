import { requireOptionalNativeModule } from 'expo';

export type SavedDocument = { uri: string; name: string };

type SaveDocumentModule = {
    createDocumentAsync(fileName: string): Promise<SavedDocument | null>;
};

// Missing in Expo Go, which only contains Expo's own native modules; the app then falls back to
// the folder picker (see src/storage.js).
const SaveDocument = requireOptionalNativeModule<SaveDocumentModule>('SaveDocument');

export const isSaveDialogAvailable = () => SaveDocument != null;

// Shows the system "Save as" dialog with fileName suggested and creates the (empty) file.
// Resolves null when the user cancels.
export const createDocumentAsync = (fileName: string): Promise<SavedDocument | null> => {
    if (!SaveDocument) throw new Error('The SaveDocument native module is not available.');
    return SaveDocument.createDocumentAsync(fileName);
};
