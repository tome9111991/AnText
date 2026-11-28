// UI tests for the settings screen, with the real SettingsProvider and an in-memory AsyncStorage
// (mocked in jest.setup.js).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import SettingsScreen from '../../app/settings';
import { SettingsProvider } from '../../src/contexts/SettingsContext';

const mockRouter = { back: jest.fn(), push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const KEY = '@app_settings';

beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
});

const renderSettings = () => render(<SettingsProvider><SettingsScreen /></SettingsProvider>);
// The Android Switch host element exposes its state as the 'on' prop (no accessibilityState).
const toggle = (name: string) => screen.getByLabelText(name);
const stored = async () => JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null');

it('shows the defaults when nothing is stored', async () => {
    await renderSettings();
    await waitFor(() => expect(toggle('Default Word Wrap')).toHaveProp('on', true));
    expect(toggle('Default Show Line Numbers')).toHaveProp('on', false);
});

it('shows the stored settings', async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify({ defaultWordWrap: false, defaultShowLineNumbers: true }));
    await renderSettings();
    await waitFor(() => expect(toggle('Default Word Wrap')).toHaveProp('on', false));
    expect(toggle('Default Show Line Numbers')).toHaveProp('on', true);
});

it('saves a changed switch', async () => {
    await renderSettings();
    await fireEvent(toggle('Default Show Line Numbers'), 'valueChange', true);
    await waitFor(async () => expect(await stored()).toEqual({ defaultWordWrap: true, defaultShowLineNumbers: true }));
    expect(toggle('Default Show Line Numbers')).toHaveProp('on', true);
});

it('keeps both changes when two switches are flipped quickly', async () => {
    await renderSettings();
    await fireEvent(toggle('Default Word Wrap'), 'valueChange', false);
    await fireEvent(toggle('Default Show Line Numbers'), 'valueChange', true);
    await waitFor(async () => expect(await stored()).toEqual({ defaultWordWrap: false, defaultShowLineNumbers: true }));
});

it('back button goes back', async () => {
    await renderSettings();
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(mockRouter.back).toHaveBeenCalled();
});
