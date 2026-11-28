// Turns a URL the app was opened with into a readable file URI, or null if it is not a file.
// File managers may trigger an intent that Expo intercepts and prepends with our app scheme.
export function normalizeIntentUrl(url: string | null | undefined): string | null {
    if (!url) return null;

    let targetUrl = url;
    if (targetUrl.startsWith('antext://') && (targetUrl.includes('fileprovider') || targetUrl.includes('root/storage') || targetUrl.includes('.filemanager'))) {
        targetUrl = targetUrl.replace('antext://', 'content://');
    } else if (targetUrl.startsWith('antext://content/')) {
        targetUrl = targetUrl.replace('antext://content/', 'content://');
    } else if (targetUrl.startsWith('antext://file/')) {
        targetUrl = targetUrl.replace('antext://file/', 'file://');
    }

    if (targetUrl.startsWith('content://') || targetUrl.startsWith('file://')) {
        return targetUrl;
    }
    return null;
}
