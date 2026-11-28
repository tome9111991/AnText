// ThemeProvider/DarkTheme must come from expo-router: it ships its own copy of React Navigation,
// so the ones from @react-navigation/native would not reach its Stack.
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import 'react-native-reanimated';

import { SettingsProvider } from '../src/contexts/SettingsContext';
import { COLORS } from '../src/theme';

// The app is dark only, independent of the system setting.
const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: COLORS.primary,
    background: COLORS.background,
    card: COLORS.surface,
    text: COLORS.text,
    border: COLORS.border,
  },
};

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: COLORS.background }}>
      <ThemeProvider value={navigationTheme}>
        <SettingsProvider>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="index" />
            <Stack.Screen name="editor" />
          </Stack>
          <StatusBar style="light" />
        </SettingsProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
