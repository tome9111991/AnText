// UI tests for the editor screen: buttons, dialogs, saving and leaving the screen.
// The CodeMirror WebView is replaced by a fake that plays the editor side (see tests/editor-web
// for the real editor); the router and the file system are mocked.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import React from 'react';
import { Alert, BackHandler, ToastAndroid } from 'react-native';

import EditorScreen from '../../app/editor';
import { SettingsContext } from '../../src/contexts/SettingsContext';
import * as storage from '../../src/storage';
import { BinaryFileError, UnencodableTextError } from '../../src/textEncoding';

// --- Mocks -----------------------------------------------------------------------

// The document inside the fake editor.
const mockDoc = { text: '', version: 0 };
const mockEditor: { props: any; methods: Record<string, jest.Mock> } = { props: null, methods: {} };

jest.mock('../../src/components/EditorWebView', () => {
    const React = require('react');
    const { View } = require('react-native');
    const EditorWebView = React.forwardRef((props: any, ref: any) => {
        mockEditor.props = props;
        React.useImperativeHandle(ref, () => mockEditor.methods);
        return React.createElement(View, { testID: 'editor-webview' });
    });
    return { EditorWebView };
});

// Leaving the screen goes through usePreventRemove, like in the real navigator:
// the close button and the Android back button both end up here.
const mockNav = { left: 0, prevent: false, onPrevent: undefined as undefined | ((e: { repeat: () => void }) => void) };
const mockRouter = {
    back: jest.fn(() => mockLeave()),
    replace: jest.fn(() => mockLeave()),
    push: jest.fn(),
    canGoBack: jest.fn(() => true),
};
function mockLeave() {
    const leave = () => { mockNav.left++; };
    if (mockNav.prevent && mockNav.onPrevent) mockNav.onPrevent({ repeat: leave });
    else leave();
}
let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
    useRouter: () => mockRouter,
    useLocalSearchParams: () => mockParams,
    usePreventRemove: (prevent: boolean, callback: any) => {
        mockNav.prevent = prevent;
        mockNav.onPrevent = callback;
    },
}));
jest.mock('../../src/storage');
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(), getStringAsync: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const store = storage as jest.Mocked<typeof storage>;
const clipboard = Clipboard as jest.Mocked<typeof Clipboard>;

// --- Helpers ---------------------------------------------------------------------

const EDITOR_METHODS = ['requestSave', 'markSaved', 'setContent', 'undo', 'redo', 'copyAll', 'selectAll', 'clear',
    'moveCursorLeft', 'moveCursorRight', 'pasteText', 'copySelection', 'cutSelection', 'toggleSearch'];

beforeEach(() => {
    jest.clearAllMocks();
    mockNav.left = 0;
    mockParams = { uri: 'content://docs/notes.txt', name: 'notes.txt', mimeType: 'text/plain' };
    mockDoc.text = '';
    mockDoc.version = 0;

    mockEditor.methods = Object.fromEntries(EDITOR_METHODS.map((name) => [name, jest.fn()]));
    // Behave like editor-web/editor.js.
    mockEditor.methods.requestSave.mockImplementation(() => mockEditor.props.onSaveRequested(mockDoc.text, mockDoc.version));
    mockEditor.methods.markSaved.mockImplementation((version: number) => mockEditor.props.onDirtyChange(mockDoc.version !== version));
    mockEditor.methods.setContent.mockImplementation((text: string) => { mockDoc.text = text; mockDoc.version = 0; });

    store.getPendingFile.mockReturnValue(null);
    store.loadFile.mockImplementation(async () => ({ text: 'hello', encoding: 'utf-8' }));
    // Written in place, under the same URI and name.
    store.saveFileContent.mockImplementation(async (uri: string, _content: string, name?: string) => ({ uri, name: name ?? '' }));
    store.saveNewFileContent.mockResolvedValue({ uri: 'content://dir/Untitled.txt', name: 'Untitled.txt' });

    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(ToastAndroid, 'show').mockImplementation(() => {});
    jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

async function renderEditor() {
    await render(<EditorScreen />);
    await screen.findByTestId('editor-webview');
    mockDoc.text = mockEditor.props.initialContent;
}

/** The user types in the editor. */
async function userTypes(text: string) {
    await act(() => {
        mockDoc.text += text;
        mockDoc.version++;
        mockEditor.props.onDirtyChange(true);
    });
}

function lastAlert() {
    const calls = (Alert.alert as jest.Mock).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    const [title, message, buttons] = calls[calls.length - 1];
    return { title, message, buttons: (buttons ?? []) as { text: string; onPress?: () => void }[] };
}

/** Presses a button in the dialog that was shown last. */
async function pressAlertButton(text: string) {
    const button = lastAlert().buttons.find((b) => b.text === text);
    expect(button).toBeDefined();
    await act(async () => { await button!.onPress?.(); });
}

const isUnsaved = () => screen.queryByLabelText('Unsaved changes') !== null;

// --- Tests -----------------------------------------------------------------------

describe('opening a file', () => {
    it('loads the file and shows its name', async () => {
        await renderEditor();
        expect(store.loadFile).toHaveBeenCalledWith('content://docs/notes.txt');
        expect(mockEditor.props.initialContent).toBe('hello');
        expect(screen.getByText('notes.txt')).toBeTruthy();
        expect(isUnsaved()).toBe(false);
    });

    it('uses the pending file from the picker when there is one', async () => {
        store.getPendingFile.mockReturnValue({ uri: 'content://picked/a%2Fb.txt', name: 'b.txt', mimeType: 'text/plain' });
        await renderEditor();
        expect(store.loadFile).toHaveBeenCalledWith('content://picked/a%2Fb.txt');
    });

    it('shows an error when the file cannot be read', async () => {
        store.loadFile.mockRejectedValue(new Error('EACCES'));
        await render(<EditorScreen />);
        await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Error', 'Could not load the file content.'));
    });

    it('does not read anything for a new file', async () => {
        mockParams = { uri: 'new', name: 'Untitled.txt', mimeType: 'text/plain' };
        await renderEditor();
        expect(store.loadFile).not.toHaveBeenCalled();
        expect(mockEditor.props.initialContent).toBe('');
    });

    it('shows an error screen without a file', async () => {
        mockParams = {};
        await render(<EditorScreen />);
        expect(await screen.findByText('No file path provided.')).toBeTruthy();
    });

    it('uses a code font for code files only', async () => {
        mockParams = { uri: 'content://x/a.py', name: 'a.py' };
        await renderEditor();
        expect(mockEditor.props.isCodeFile).toBe(true);
    });
});

describe('saving', () => {
    it('the save button does nothing until something changed', async () => {
        await renderEditor();
        await fireEvent.press(screen.getByLabelText('Save'));
        expect(mockEditor.methods.requestSave).not.toHaveBeenCalled();
    });

    it('typing marks the file as unsaved; saving writes it and clears the mark', async () => {
        await renderEditor();
        await userTypes(' world');
        expect(isUnsaved()).toBe(true);

        await fireEvent.press(screen.getByLabelText('Save'));
        await waitFor(() => expect(isUnsaved()).toBe(false));
        expect(store.saveFileContent).toHaveBeenCalledWith('content://docs/notes.txt', 'hello world', 'notes.txt', 'utf-8');
        expect(Alert.alert).toHaveBeenCalledWith('Success', 'File saved successfully!');
    });

    it('stays unsaved when the user keeps typing while the file is written', async () => {
        type Saved = { uri: string; name: string };
        let finishWrite!: (v: Saved) => void;
        store.saveFileContent.mockImplementation(() => new Promise<Saved>((resolve) => { finishWrite = resolve; }));
        await renderEditor();
        await userTypes('1');

        await fireEvent.press(screen.getByLabelText('Save'));
        await userTypes('2');
        await act(async () => { finishWrite({ uri: 'content://docs/notes.txt', name: 'notes.txt' }); });

        expect(isUnsaved()).toBe(true);
    });

    it('stays unsaved and shows an error when saving fails', async () => {
        store.saveFileContent.mockRejectedValue(new Error('denied'));
        await renderEditor();
        await userTypes('x');

        await fireEvent.press(screen.getByLabelText('Save'));
        await waitFor(() => expect(lastAlert().title).toBe('Save Error'));
        expect(isUnsaved()).toBe(true);
    });

    it('switches to the copy when the file had to be saved elsewhere', async () => {
        store.saveFileContent.mockResolvedValueOnce({ uri: 'content://dir/notes.txt', name: 'notes.txt' });
        await renderEditor();
        await userTypes('x');
        await fireEvent.press(screen.getByLabelText('Save'));
        await waitFor(() => expect(isUnsaved()).toBe(false));

        await userTypes('y');
        await fireEvent.press(screen.getByLabelText('Save'));
        await waitFor(() => expect(store.saveFileContent).toHaveBeenCalledTimes(2));
        expect(store.saveFileContent.mock.calls[1][0]).toBe('content://dir/notes.txt');
    });

    it('a new file is created on first save and overwritten afterwards', async () => {
        mockParams = { uri: 'new', name: 'Untitled.txt', mimeType: 'text/plain' };
        await renderEditor();
        await userTypes('first');
        await fireEvent.press(screen.getByLabelText('Save'));
        await waitFor(() => expect(store.saveNewFileContent).toHaveBeenCalledWith('first', 'Untitled.txt', 'utf-8'));
        await waitFor(() => expect(isUnsaved()).toBe(false));
        expect(Alert.alert).toHaveBeenCalledWith('Success', 'File created and saved successfully!');

        await userTypes(' second');
        await fireEvent.press(screen.getByLabelText('Save'));
        await waitFor(() => expect(store.saveFileContent)
            .toHaveBeenCalledWith('content://dir/Untitled.txt', 'first second', 'Untitled.txt', 'utf-8'));
        expect(store.saveNewFileContent).toHaveBeenCalledTimes(1);
    });

    it('a new file takes the name it was given in the save dialog', async () => {
        mockParams = { uri: 'new', name: 'Untitled.txt', mimeType: 'text/plain' };
        store.saveNewFileContent.mockResolvedValue({ uri: 'content://dir/script.py', name: 'script.py' });
        await renderEditor();
        await userTypes('print(1)');
        await fireEvent.press(screen.getByLabelText('Save'));

        expect(await screen.findByText('script.py')).toBeTruthy();
        expect(screen.queryByText('Untitled.txt')).toBeNull();
        expect(mockEditor.props.fileName).toBe('script.py'); // syntax highlighting follows the name
    });

    it('cancelling the save dialog keeps the changes and shows no error', async () => {
        mockParams = { uri: 'new', name: 'Untitled.txt', mimeType: 'text/plain' };
        store.saveNewFileContent.mockResolvedValue(null);
        await renderEditor();
        await userTypes('x');
        await fireEvent.press(screen.getByLabelText('Save'));

        await waitFor(() => expect(store.saveNewFileContent).toHaveBeenCalled());
        expect(isUnsaved()).toBe(true);
        expect(Alert.alert).not.toHaveBeenCalled();
        expect(screen.getByLabelText('Save')).toBeEnabled();
    });
});

describe('binary files', () => {
    it('shows a notice instead of the editor, and Go Back leaves', async () => {
        store.loadFile.mockRejectedValue(new BinaryFileError());
        await render(<EditorScreen />);
        expect(await screen.findByText('Not a Text File')).toBeTruthy();
        expect(screen.queryByTestId('editor-webview')).toBeNull();
        expect(Alert.alert).not.toHaveBeenCalled();

        await fireEvent.press(screen.getByText('Go Back'));
        expect(mockRouter.back).toHaveBeenCalled();
    });

    it('reload keeps the text when the file has become binary', async () => {
        await renderEditor();
        store.loadFile.mockRejectedValue(new BinaryFileError());
        await fireEvent.press(screen.getByLabelText('More options'));
        await act(async () => { await fireEvent.press(screen.getByText('Reload File')); });
        expect(lastAlert().title).toBe('Not a Text File');
        expect(mockEditor.methods.setContent).not.toHaveBeenCalled();
    });
});

describe('encodings', () => {
    it('says so when a file is not UTF-8', async () => {
        store.loadFile.mockResolvedValue({ text: 'Grüße', encoding: 'windows-1252' });
        await renderEditor();
        expect(mockEditor.props.initialContent).toBe('Grüße');
        expect(ToastAndroid.show).toHaveBeenCalledWith('Opened as Windows-1252', ToastAndroid.LONG);
    });

    it('says nothing for UTF-8 files', async () => {
        await renderEditor();
        expect(ToastAndroid.show).not.toHaveBeenCalled();
    });

    it('saves the file in the encoding it was opened in', async () => {
        store.loadFile.mockResolvedValue({ text: 'Grüße', encoding: 'windows-1252' });
        await renderEditor();
        await userTypes('!');
        await fireEvent.press(screen.getByLabelText('Save'));
        await waitFor(() => expect(store.saveFileContent)
            .toHaveBeenCalledWith('content://docs/notes.txt', 'Grüße!', 'notes.txt', 'windows-1252'));
    });

    it('offers UTF-8 when the encoding cannot store a character; cancel keeps the changes', async () => {
        store.loadFile.mockResolvedValue({ text: 'a', encoding: 'windows-1252' });
        store.saveFileContent.mockRejectedValueOnce(new UnencodableTextError('windows-1252', '→'));
        await renderEditor();
        await userTypes('→');
        await fireEvent.press(screen.getByLabelText('Save'));

        await waitFor(() => expect(lastAlert().title).toBe('Cannot Save in This Encoding'));
        expect(lastAlert().message).toContain('"→"');
        await pressAlertButton('Cancel');
        expect(store.saveFileContent).toHaveBeenCalledTimes(1);
        expect(isUnsaved()).toBe(true);
    });

    it('saves as UTF-8 when the user agrees, and keeps UTF-8 from then on', async () => {
        store.loadFile.mockResolvedValue({ text: 'a', encoding: 'windows-1252' });
        store.saveFileContent.mockRejectedValueOnce(new UnencodableTextError('windows-1252', '→'));
        await renderEditor();
        await userTypes('→');
        await fireEvent.press(screen.getByLabelText('Save'));
        await waitFor(() => expect(lastAlert().title).toBe('Cannot Save in This Encoding'));

        await pressAlertButton('Save as UTF-8');
        await waitFor(() => expect(isUnsaved()).toBe(false));
        expect(store.saveFileContent).toHaveBeenLastCalledWith('content://docs/notes.txt', 'a→', 'notes.txt', 'utf-8');

        await userTypes('b');
        await fireEvent.press(screen.getByLabelText('Save'));
        await waitFor(() => expect(store.saveFileContent).toHaveBeenCalledTimes(3));
        expect(store.saveFileContent.mock.calls[2][3]).toBe('utf-8');
    });

    it('reload picks up the encoding the file has now', async () => {
        await renderEditor();
        store.loadFile.mockResolvedValue({ text: 'neu', encoding: 'utf-16le' });
        await fireEvent.press(screen.getByLabelText('More options'));
        await act(async () => { await fireEvent.press(screen.getByText('Reload File')); });
        await userTypes('!');
        await fireEvent.press(screen.getByLabelText('Save'));
        await waitFor(() => expect(store.saveFileContent.mock.calls[0][3]).toBe('utf-16le'));
    });
});

describe('leaving the editor', () => {
    it('closes right away without unsaved changes', async () => {
        await renderEditor();
        await fireEvent.press(screen.getByLabelText('Close'));
        expect(mockNav.left).toBe(1);
        expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('asks before discarding unsaved changes (close button)', async () => {
        await renderEditor();
        await userTypes('x');
        await fireEvent.press(screen.getByLabelText('Close'));

        expect(lastAlert().title).toBe('Unsaved Changes');
        expect(mockNav.left).toBe(0);
        await pressAlertButton('Cancel');
        expect(mockNav.left).toBe(0);
    });

    it('asks before discarding unsaved changes (Android back button)', async () => {
        await renderEditor();
        await userTypes('x');
        await act(() => mockLeave()); // what the navigator does on hardware back / back gesture

        expect(lastAlert().title).toBe('Unsaved Changes');
        await pressAlertButton('Discard');
        expect(mockNav.left).toBe(1);
    });

    it('goes to the home screen when there is nothing to go back to', async () => {
        mockRouter.canGoBack.mockReturnValueOnce(false);
        await renderEditor();
        await fireEvent.press(screen.getByLabelText('Close'));
        expect(mockRouter.replace).toHaveBeenCalledWith('/');
    });

    it('does not prevent leaving after saving', async () => {
        await renderEditor();
        await userTypes('x');
        await fireEvent.press(screen.getByLabelText('Save'));
        await waitFor(() => expect(isUnsaved()).toBe(false));

        await fireEvent.press(screen.getByLabelText('Close'));
        expect(mockNav.left).toBe(1);
    });
});

describe('toolbar', () => {
    it.each([
        ['Copy', 'copySelection'],
        ['Cut', 'cutSelection'],
        ['Undo', 'undo'],
        ['Redo', 'redo'],
        ['Cursor left', 'moveCursorLeft'],
        ['Cursor right', 'moveCursorRight'],
        ['Search', 'toggleSearch'],
    ])('%s calls editor.%s', async (label, method) => {
        await renderEditor();
        await fireEvent.press(screen.getByLabelText(label));
        expect(mockEditor.methods[method]).toHaveBeenCalledTimes(1);
    });

    it('paste inserts the clipboard text', async () => {
        clipboard.getStringAsync.mockResolvedValue('from clipboard');
        await renderEditor();
        await fireEvent.press(screen.getByLabelText('Paste'));
        await waitFor(() => expect(mockEditor.methods.pasteText).toHaveBeenCalledWith('from clipboard'));
    });

    it('paste does nothing with an empty clipboard', async () => {
        clipboard.getStringAsync.mockResolvedValue('');
        await renderEditor();
        await act(async () => { await fireEvent.press(screen.getByLabelText('Paste')); });
        expect(mockEditor.methods.pasteText).not.toHaveBeenCalled();
    });

    it('copied text from the editor goes to the clipboard', async () => {
        await renderEditor();
        await act(async () => { await mockEditor.props.onCopyContent('selected'); });
        expect(clipboard.setStringAsync).toHaveBeenCalledWith('selected');
    });

    it('never writes an empty string to the clipboard', async () => {
        await renderEditor();
        await act(async () => { await mockEditor.props.onCopyContent(''); });
        expect(clipboard.setStringAsync).not.toHaveBeenCalled();
    });

    it('word wrap button toggles wrapping', async () => {
        await renderEditor();
        expect(mockEditor.props.isWordWrap).toBe(true);
        await fireEvent.press(screen.getByLabelText('Word wrap'));
        expect(mockEditor.props.isWordWrap).toBe(false);
        await fireEvent.press(screen.getByLabelText('Word wrap'));
        expect(mockEditor.props.isWordWrap).toBe(true);
    });

    it('reflects word wrap being turned off for long lines', async () => {
        await renderEditor();
        await act(() => mockEditor.props.onWordWrapAutoDisabled());
        expect(mockEditor.props.isWordWrap).toBe(false);
        expect(ToastAndroid.show).toHaveBeenCalled();
    });
});

describe('options menu', () => {
    async function openMenu() {
        await renderEditor();
        await fireEvent.press(screen.getByLabelText('More options'));
        await screen.findByText('Options');
    }

    it('toggles line numbers', async () => {
        await openMenu();
        expect(mockEditor.props.showLineNumbers).toBe(false);
        await fireEvent.press(screen.getByText('Show Line Numbers'));
        expect(mockEditor.props.showLineNumbers).toBe(true);
        expect(screen.queryByText('Options')).toBeNull(); // menu closed
    });

    it('copy all and select all go to the editor', async () => {
        await openMenu();
        await fireEvent.press(screen.getByText('Copy All Text'));
        await fireEvent.press(screen.getByLabelText('More options'));
        await fireEvent.press(await screen.findByText('Select All'));
        expect(mockEditor.methods.copyAll).toHaveBeenCalledTimes(1);
        expect(mockEditor.methods.selectAll).toHaveBeenCalledTimes(1);
    });

    it('clear content asks first', async () => {
        await openMenu();
        await fireEvent.press(screen.getByText('Clear Content'));
        expect(mockEditor.methods.clear).not.toHaveBeenCalled();
        await pressAlertButton('Clear');
        expect(mockEditor.methods.clear).toHaveBeenCalledTimes(1);
    });

    it('reload without changes reloads right away', async () => {
        await openMenu();
        store.loadFile.mockResolvedValue({ text: 'fresh from disk', encoding: 'utf-8' });
        await act(async () => { await fireEvent.press(screen.getByText('Reload File')); });
        await waitFor(() => expect(mockEditor.methods.setContent).toHaveBeenCalledWith('fresh from disk'));
        expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('reload with unsaved changes asks, then discards them', async () => {
        await renderEditor();
        await userTypes('x');
        await fireEvent.press(screen.getByLabelText('More options'));
        store.loadFile.mockResolvedValue({ text: 'fresh from disk', encoding: 'utf-8' });
        await fireEvent.press(await screen.findByText('Reload File'));

        expect(lastAlert().title).toBe('Reload File');
        await pressAlertButton('Reload');
        await waitFor(() => expect(mockEditor.methods.setContent).toHaveBeenCalledWith('fresh from disk'));
        expect(isUnsaved()).toBe(false);
    });

    it('open file replaces the editor with the picked file', async () => {
        store.pickFileAndRead.mockResolvedValue({ uri: 'content://picked/2', name: 'b.json', mimeType: 'application/json' });
        await openMenu();
        await fireEvent.press(screen.getByText('Open File'));
        await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({
            pathname: '/editor',
            params: { uri: 'content://picked/2', name: 'b.json', mimeType: 'application/json' },
        }));
        expect(mockNav.left).toBe(1);
        expect(screen.queryByText('Options')).toBeNull(); // menu closed
    });

    it('open file stays in the editor when the picker is cancelled', async () => {
        store.pickFileAndRead.mockResolvedValue(null);
        await openMenu();
        await act(async () => { await fireEvent.press(screen.getByText('Open File')); });
        expect(mockRouter.replace).not.toHaveBeenCalled();
        expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('open file shows an error when the picker fails', async () => {
        store.pickFileAndRead.mockRejectedValue(new Error('boom'));
        await openMenu();
        await fireEvent.press(screen.getByText('Open File'));
        await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Error', 'Could not open the file. Please try another one.'));
    });

    describe('open file with unsaved changes', () => {
        async function pressOpenFileWithChanges() {
            store.pickFileAndRead.mockResolvedValue({ uri: 'content://picked/3', name: 'c.txt', mimeType: 'text/plain' });
            await renderEditor();
            await userTypes('x');
            await fireEvent.press(screen.getByLabelText('More options'));
            await fireEvent.press(await screen.findByText('Open File'));
        }

        it('asks before the picker opens; cancel keeps the editor', async () => {
            await pressOpenFileWithChanges();
            expect(lastAlert().title).toBe('Unsaved Changes');
            expect(store.pickFileAndRead).not.toHaveBeenCalled();

            await pressAlertButton('Cancel');
            expect(store.pickFileAndRead).not.toHaveBeenCalled();
            expect(mockNav.left).toBe(0);
            expect(isUnsaved()).toBe(true);
        });

        it('discard opens the picker and then the file, without asking again', async () => {
            await pressOpenFileWithChanges();
            await pressAlertButton('Discard');

            await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({
                pathname: '/editor',
                params: { uri: 'content://picked/3', name: 'c.txt', mimeType: 'text/plain' },
            }));
            expect(mockNav.left).toBe(1);
            expect(Alert.alert).toHaveBeenCalledTimes(1);
        });

        it('cancelling the picker after discard keeps the editor and its changes', async () => {
            await pressOpenFileWithChanges();
            store.pickFileAndRead.mockResolvedValue(null);
            await pressAlertButton('Discard');

            expect(store.pickFileAndRead).toHaveBeenCalledTimes(1);
            expect(mockRouter.replace).not.toHaveBeenCalled();
            expect(isUnsaved()).toBe(true);

            // Leaving later still asks.
            await fireEvent.press(screen.getByLabelText('Close'));
            expect(lastAlert().message).toBe('You have unsaved changes. Are you sure you want to leave?');
            expect(mockNav.left).toBe(0);
        });
    });

    it('opens the settings', async () => {
        await openMenu();
        await fireEvent.press(screen.getByText('Settings'));
        expect(mockRouter.push).toHaveBeenCalledWith('/settings');
    });

    it('exit asks first when there are unsaved changes', async () => {
        await renderEditor();
        await userTypes('x');
        await fireEvent.press(screen.getByLabelText('More options'));
        await fireEvent.press(await screen.findByText('Exit App'));
        expect(BackHandler.exitApp).not.toHaveBeenCalled();
        await pressAlertButton('Exit App');
        expect(BackHandler.exitApp).toHaveBeenCalled();
    });
});

describe('settings', () => {
    it('uses the default word wrap and line numbers from the settings', async () => {
        const value = {
            settings: { defaultWordWrap: false, defaultShowLineNumbers: true },
            updateSetting: jest.fn(),
            isLoading: false,
        };
        await render(
            <SettingsContext.Provider value={value}>
                <EditorScreen />
            </SettingsContext.Provider>
        );
        await screen.findByTestId('editor-webview');
        expect(mockEditor.props.isWordWrap).toBe(false);
        expect(mockEditor.props.showLineNumbers).toBe(true);
    });
});
