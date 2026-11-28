// Runs before every Jest test file.

// AsyncStorage has no native module in Jest; use the in-memory mock the package ships.
jest.mock('@react-native-async-storage/async-storage', () =>
    require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

// ToastAndroid's native module is missing in Jest as well.
jest.mock('react-native/Libraries/Components/ToastAndroid/ToastAndroid', () => ({
    __esModule: true,
    default: {
        SHORT: 0, LONG: 1, TOP: 0, BOTTOM: 1, CENTER: 2,
        show: jest.fn(), showWithGravity: jest.fn(), showWithGravityAndOffset: jest.fn(),
    },
}));
