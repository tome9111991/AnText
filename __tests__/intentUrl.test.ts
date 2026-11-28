import { redirectSystemPath } from '../app/+native-intent';
import { normalizeIntentUrl } from '../src/intentUrl';

describe('normalizeIntentUrl', () => {
    it('keeps content:// and file:// URIs', () => {
        const uri = 'content://com.android.externalstorage.documents/document/primary%3ADownload%2Fa.txt';
        expect(normalizeIntentUrl(uri)).toBe(uri);
        expect(normalizeIntentUrl('file:///sdcard/a.txt')).toBe('file:///sdcard/a.txt');
    });

    it('restores content URIs that Expo prefixed with the app scheme', () => {
        expect(normalizeIntentUrl('antext://com.mi.android.globalFileexplorer.myprovider.fileprovider/root/a.txt'))
            .toBe('content://com.mi.android.globalFileexplorer.myprovider.fileprovider/root/a.txt');
        expect(normalizeIntentUrl('antext://content/media/external/file/12')).toBe('content://media/external/file/12');
        expect(normalizeIntentUrl('antext://file/sdcard/a.txt')).toBe('file://sdcard/a.txt');
    });

    it('ignores links that are not files', () => {
        expect(normalizeIntentUrl('antext://settings')).toBeNull();
        expect(normalizeIntentUrl('https://example.com/a.txt')).toBeNull();
        expect(normalizeIntentUrl('')).toBeNull();
        expect(normalizeIntentUrl(null)).toBeNull();
        expect(normalizeIntentUrl(undefined)).toBeNull();
    });
});

describe('redirectSystemPath', () => {
    it('sends file intents to the home screen, which opens them', async () => {
        await expect(redirectSystemPath({ path: 'content://x.fileprovider/a.txt', initial: true })).resolves.toBe('/');
        await expect(redirectSystemPath({ path: 'antext://root/storage/emulated/0/a.txt', initial: false })).resolves.toBe('/');
    });

    it('leaves normal routes alone', async () => {
        await expect(redirectSystemPath({ path: '/settings', initial: false })).resolves.toBe('/settings');
    });
});
