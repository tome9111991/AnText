// UI tests for the home screen: opening files (picker and file manager intents) and new files.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert, Linking } from 'react-native';

import HomeScreen from '../../app/index';
import * as storage from '../../src/storage';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
jest.mock('../../src/storage');
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const store = storage as jest.Mocked<typeof storage>;

let urlListener: ((event: { url: string }) => void) | undefined;

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    jest.spyOn(Linking, 'addEventListener').mockImplementation((_type: string, listener: any) => {
        urlListener = listener;
        return { remove: jest.fn() } as any;
    });
    store.readFileFromUri.mockImplementation(async (uri: string) => ({ uri, name: 'from-intent.txt', mimeType: 'text/plain' }));
});

// Runs first on purpose: the launch intent is handled once per app start (module state).
it('opens the file the app was launched with, only once', async () => {
    (Linking.getInitialURL as jest.Mock).mockResolvedValue('content://x.fileprovider/root/a.txt');
    const first = await render(<HomeScreen />);
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith({
        pathname: '/editor',
        params: { uri: 'content://x.fileprovider/root/a.txt', name: 'from-intent.txt', mimeType: 'text/plain' },
    }));
    await first.unmount();

    await render(<HomeScreen />);
    await act(async () => {});
    expect(store.readFileFromUri).toHaveBeenCalledTimes(1);
});

it('opens files shared while the app is running', async () => {
    await render(<HomeScreen />);
    await act(async () => { urlListener!({ url: 'antext://content/media/external/file/7' }); });
    await waitFor(() => expect(store.readFileFromUri).toHaveBeenCalledWith('content://media/external/file/7'));
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
});

it('ignores links that are not files', async () => {
    await render(<HomeScreen />);
    await act(async () => { urlListener!({ url: 'antext://something-else' }); });
    expect(store.readFileFromUri).not.toHaveBeenCalled();
});

it('"Open File" opens the picked file in the editor', async () => {
    store.pickFileAndRead.mockResolvedValue({ uri: 'content://picked/1', name: 'a.md', mimeType: 'text/markdown' });
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByLabelText('Open File'));
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith({
        pathname: '/editor',
        params: { uri: 'content://picked/1', name: 'a.md', mimeType: 'text/markdown' },
    }));
});

it('cancelling the picker stays on the home screen', async () => {
    store.pickFileAndRead.mockResolvedValue(null);
    await render(<HomeScreen />);
    await act(async () => { await fireEvent.press(screen.getByLabelText('Open File')); });
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
});

it('shows an error when the picker fails', async () => {
    store.pickFileAndRead.mockRejectedValue(new Error('boom'));
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByLabelText('Open File'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Error', 'Could not open the file. Please try another one.'));
});

it('"New File" below "Open File" opens an empty editor', async () => {
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByLabelText('New File'));
    expect(mockRouter.push).toHaveBeenCalledWith({
        pathname: '/editor',
        params: { uri: 'new', name: 'Untitled.txt', mimeType: 'text/plain' },
    });
});

it('opens the settings', async () => {
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByLabelText('Settings'));
    expect(mockRouter.push).toHaveBeenCalledWith('/settings');
});
