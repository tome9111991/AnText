import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Platform, StyleSheet, Text, ToastAndroid, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import EditorMenu from '../src/components/EditorMenu';
import { EditorWebView, EditorWebViewRef } from '../src/components/EditorWebView';
import { languageForFile } from '../src/components/editorLanguages';
import { useSettings } from '../src/contexts/SettingsContext';
import { getPendingFile, loadFile, pickFileAndRead, saveFileContent, saveNewFileContent } from '../src/storage';
import { BinaryFileError, ENCODING_LABELS, UnencodableTextError } from '../src/textEncoding';
import { COLORS, FONTS, SIZES } from '../src/theme';

const BINARY_FILE_MESSAGE =
    'This file contains binary data, like a database, an image or an encrypted file. It cannot be edited as text without damaging it.';

export default function EditorScreen() {
    const router = useRouter();
    const params = useLocalSearchParams();
    const insets = useSafeAreaInsets();
    const uri = Array.isArray(params.uri) ? params.uri[0] : params.uri;
    const nameParam = Array.isArray(params.name) ? params.name[0] : params.name;

    const { settings } = useSettings();

    const [currentUri, setCurrentUri] = useState<string | null>(uri ?? null);
    // Changes when a new file is named in the save dialog.
    const [name, setName] = useState(nameParam);
    // Another file opened in this screen (router.replace can keep it mounted): take its name.
    const [appliedNameParam, setAppliedNameParam] = useState(nameParam);
    if (appliedNameParam !== nameParam) {
        setAppliedNameParam(nameParam);
        setName(nameParam);
    }
    const [initialContent, setInitialContent] = useState<string | undefined>(undefined);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
    const [isWordWrap, setIsWordWrap] = useState(settings.defaultWordWrap);
    const [isMenuVisible, setIsMenuVisible] = useState(false);
    const [showLineNumbers, setShowLineNumbers] = useState(settings.defaultShowLineNumbers);
    // The encoding the file was read in; saving writes it back in the same encoding.
    const [encoding, setEncoding] = useState('utf-8');
    // The file is binary data (database, image, encrypted file, ...) and is not shown.
    const [isBinaryFile, setIsBinaryFile] = useState(false);

    const editorRef = useRef<EditorWebViewRef>(null);
    // Set when the user agreed to discard the changes before the screen is left (see usePreventRemove).
    const discardConfirmedRef = useRef(false);

    // When the defaults change in the settings, apply them (adjusting state during render instead of in an effect).
    const [appliedDefaults, setAppliedDefaults] = useState({ wrap: settings.defaultWordWrap, lines: settings.defaultShowLineNumbers });
    if (appliedDefaults.wrap !== settings.defaultWordWrap || appliedDefaults.lines !== settings.defaultShowLineNumbers) {
        setAppliedDefaults({ wrap: settings.defaultWordWrap, lines: settings.defaultShowLineNumbers });
        setIsWordWrap(settings.defaultWordWrap);
        setShowLineNumbers(settings.defaultShowLineNumbers);
    }

    const showEncodingNotice = (fileEncoding: string) => {
        if (fileEncoding === 'utf-8' || fileEncoding === 'utf-8-bom') return;
        const label = ENCODING_LABELS[fileEncoding as keyof typeof ENCODING_LABELS] ?? fileEncoding;
        ToastAndroid.show(`Opened as ${label}`, ToastAndroid.LONG);
    };

    useEffect(() => {
        const loadFileContent = async () => {
            setIsLoading(true);
            try {
                let text = '';
                // useLocalSearchParams already decodes the params; decoding again would break
                // content:// URIs that contain encoded segments (e.g. primary%3ADownload%2F...).
                const pending = getPendingFile();
                const safeUri = pending?.uri || uri || '';

                if (safeUri && safeUri !== 'new') {
                    setCurrentUri(safeUri);
                    const loaded = await loadFile(safeUri);
                    text = loaded.text;
                    setEncoding(loaded.encoding);
                    showEncodingNotice(loaded.encoding);
                }

                setInitialContent(text);
                setHasUnsavedChanges(false);
            } catch (error) {
                if (error instanceof BinaryFileError) {
                    setIsBinaryFile(true);
                    return;
                }
                console.error("Failed to load file content:", error);
                Alert.alert("Error", "Could not load the file content.");
            } finally {
                setIsLoading(false);
            }
        };
        loadFileContent();
    }, [uri]);

    // Code files (anything with syntax highlighting) use a monospace font.
    const isCodeFile = languageForFile(name) !== null;

    // --- Actions ---

    const handleSave = async () => {
        if (!currentUri || !hasUnsavedChanges) return;
        setIsSaving(true);
        // Request the content from the WebView. It will asynchronously call onSaveRequested.
        editorRef.current?.requestSave();
    };

    const onSaveRequested = async (contentToSave: string, version: number, saveEncoding = encoding) => {
        try {
            const isNewFile = currentUri === 'new' || !currentUri;
            const saved = isNewFile
                ? await saveNewFileContent(contentToSave, name || 'Untitled.txt', saveEncoding)
                : await saveFileContent(currentUri, contentToSave, name, saveEncoding);
            // The user cancelled the save dialog: nothing was written, the changes stay unsaved.
            if (!saved) return;
            // A new file (or a copy of a read-only one) lives at a new URI, under the name it got.
            setCurrentUri(saved.uri);
            setName(saved.name);
            // The editor reports back whether there were further edits during the save.
            editorRef.current?.markSaved(version);
            setEncoding(saveEncoding);
            Alert.alert('Success', isNewFile ? 'File created and saved successfully!' : 'File saved successfully!');
        } catch (error) {
            if (error instanceof UnencodableTextError) {
                // Nothing was written. Offer UTF-8, which can store every character.
                Alert.alert(
                    'Cannot Save in This Encoding',
                    `This file is in ${ENCODING_LABELS[error.encoding as keyof typeof ENCODING_LABELS]}, which cannot store "${error.character}". Save it as UTF-8 instead?`,
                    [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Save as UTF-8', onPress: () => { setIsSaving(true); onSaveRequested(contentToSave, version, 'utf-8'); } },
                    ]
                );
                return;
            }
            Alert.alert('Save Error', 'Could not save the file automatically. You may need to grant storage permissions or save it as a new file.');
        } finally {
            setIsSaving(false);
        }
    };

    const handleCopyAll = () => {
        editorRef.current?.copyAll();
    };

    const onCopyContent = async (content: string) => {
        if (!content) return;
        await Clipboard.setStringAsync(content);
        // Android 13+ shows its own clipboard confirmation.
        if (Number(Platform.Version) < 33) {
            ToastAndroid.show('Copied to clipboard', ToastAndroid.SHORT);
        }
    };

    const handleClearAll = () => {
        Alert.alert("Clear Content", "Are you sure you want to delete everything in this file?", [
            { text: "Cancel", style: "cancel" },
            {
                text: "Clear",
                style: "destructive",
                onPress: () => editorRef.current?.clear()
            }
        ]);
    };

    const loadFileContentFromSource = async (fileUri: string) => {
        try {
            const fresh = await loadFile(fileUri);
            editorRef.current?.setContent(fresh.text);
            setEncoding(fresh.encoding);
            setHasUnsavedChanges(false);
            ToastAndroid.show('File reloaded from disk', ToastAndroid.SHORT);
        } catch (error) {
            if (error instanceof BinaryFileError) {
                Alert.alert('Not a Text File', BINARY_FILE_MESSAGE);
                return;
            }
            console.error("Failed to reload file content:", error);
            Alert.alert("Error", "Could not reload the file content from disk.");
        }
    };

    const handleReloadFile = async () => {
        if (!currentUri || currentUri === 'new') return;

        if (hasUnsavedChanges) {
            Alert.alert("Reload File", "Discard all unsaved changes and reload original file from disk?", [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Reload",
                    style: "destructive",
                    onPress: () => loadFileContentFromSource(currentUri)
                }
            ]);
        } else {
            await loadFileContentFromSource(currentUri);
        }
    };

    const handleExitApp = () => {
        if (hasUnsavedChanges) {
            Alert.alert(
                'Unsaved Changes',
                'You have unsaved changes. Are you sure you want to exit without saving?',
                [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Exit App', style: 'destructive', onPress: () => BackHandler.exitApp() }
                ]
            );
        } else {
            BackHandler.exitApp();
        }
    };

    // Catches every way of leaving the screen: the close button, the Android back button/gesture
    // and navigations triggered from outside (e.g. another file opened from a file manager).
    usePreventRemove(hasUnsavedChanges, ({ repeat }) => {
        // The user already agreed to discard the changes (Open File asks before the picker).
        if (discardConfirmedRef.current) {
            repeat();
            return;
        }
        Alert.alert(
            'Unsaved Changes',
            'You have unsaved changes. Are you sure you want to leave?',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Discard',
                    style: 'destructive',
                    onPress: () => {
                        setHasUnsavedChanges(false);
                        repeat();
                    },
                },
            ]
        );
    });

    const handleBack = () => {
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/');
        }
    };

    // Replaces this editor with the picked file. With unsaved changes the user is asked before the
    // picker opens, not after a file was chosen.
    const handleOpenFile = () => {
        if (!hasUnsavedChanges) {
            pickAndOpenFile(false);
            return;
        }
        Alert.alert(
            'Unsaved Changes',
            'You have unsaved changes. Discard them and open another file?',
            [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Discard', style: 'destructive', onPress: () => pickAndOpenFile(true) },
            ]
        );
    };

    const pickAndOpenFile = async (discardChanges: boolean) => {
        try {
            const fileData = await pickFileAndRead();
            // Picker cancelled: stay in the editor, the changes are kept.
            if (!fileData) return;
            discardConfirmedRef.current = discardChanges;
            router.replace({
                pathname: '/editor',
                params: { uri: fileData.uri, name: fileData.name, mimeType: fileData.mimeType },
            });
        } catch {
            Alert.alert('Error', 'Could not open the file. Please try another one.');
        }
    };

    const handleWordWrapAutoDisabled = () => {
        setIsWordWrap(false);
        ToastAndroid.show('Word wrap turned off: this file has very long lines', ToastAndroid.LONG);
    };

    const handlePaste = async () => {
        const textToPaste = await Clipboard.getStringAsync();
        if (textToPaste) {
            editorRef.current?.pasteText(textToPaste);
        }
    };

    if (!currentUri) {
        return (
            <View style={styles.errorContainer}>
                <Text style={styles.errorText}>No file path provided.</Text>
                <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
                    <Text style={styles.backButtonText}>Go Back</Text>
                </TouchableOpacity>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <EditorMenu
                visible={isMenuVisible}
                onClose={() => setIsMenuVisible(false)}
                onOpenFile={handleOpenFile}
                showLineNumbers={showLineNumbers}
                onToggleLineNumbers={() => setShowLineNumbers(!showLineNumbers)}
                onCopyAll={handleCopyAll}
                onSelectAll={() => editorRef.current?.selectAll()}
                onReload={handleReloadFile}
                onClear={handleClearAll}
                onSettings={() => router.push('/settings')}
                onExit={handleExitApp}
            />

            <View style={styles.header}>
                <TouchableOpacity onPress={() => setIsMenuVisible(true)} accessibilityRole="button" accessibilityLabel="More options" style={styles.iconButton}>
                    <Ionicons name="ellipsis-vertical" size={28} color={COLORS.text} />
                </TouchableOpacity>

                <View style={styles.titleContainer}>
                    <Text style={styles.fileName} numberOfLines={1} ellipsizeMode="middle">
                        {name || 'Untitled File'}
                    </Text>
                    {hasUnsavedChanges && <Text style={styles.unsavedIndicator} accessibilityLabel="Unsaved changes">*</Text>}
                </View>

                <TouchableOpacity onPress={() => editorRef.current?.toggleSearch()} accessibilityRole="button" accessibilityLabel="Search" style={styles.iconButton}>
                    <Ionicons name="search" size={22} color={COLORS.textHint} />
                </TouchableOpacity>

                <TouchableOpacity onPress={() => setIsWordWrap(!isWordWrap)} accessibilityRole="button" accessibilityLabel="Word wrap" accessibilityState={{ checked: isWordWrap }} style={styles.iconButton}>
                    <Ionicons name={isWordWrap ? "document-text" : "code-slash"} size={22} color={COLORS.textHint} />
                </TouchableOpacity>

                <TouchableOpacity
                    onPress={handleSave}
                    accessibilityRole="button"
                    accessibilityLabel="Save"
                    accessibilityState={{ disabled: isSaving || !hasUnsavedChanges, busy: isSaving }}
                    style={styles.saveButton}
                    disabled={isSaving || !hasUnsavedChanges}
                >
                    {isSaving ? (
                        <ActivityIndicator size="small" color={COLORS.primary} />
                    ) : (
                        <Ionicons
                            name="save-outline"
                            size={28}
                            color={hasUnsavedChanges ? COLORS.primary : COLORS.textHint}
                        />
                    )}
                </TouchableOpacity>
            </View>

            {/* Editor Toolbar */}
            <View style={styles.toolbar}>
                <TouchableOpacity onPress={() => editorRef.current?.copySelection()} accessibilityRole="button" accessibilityLabel="Copy" style={styles.toolbarButton}>
                    <Ionicons name="copy-outline" size={20} color={COLORS.text} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => editorRef.current?.cutSelection()} accessibilityRole="button" accessibilityLabel="Cut" style={styles.toolbarButton}>
                    <Ionicons name="cut-outline" size={20} color={COLORS.text} />
                </TouchableOpacity>
                <TouchableOpacity onPress={handlePaste} accessibilityRole="button" accessibilityLabel="Paste" style={styles.toolbarButton}>
                    <Ionicons name="clipboard-outline" size={20} color={COLORS.text} />
                </TouchableOpacity>

                <View style={styles.toolbarDivider} />

                <TouchableOpacity onPress={() => editorRef.current?.undo()} accessibilityRole="button" accessibilityLabel="Undo" style={styles.toolbarButton}>
                    <Ionicons name="arrow-undo-outline" size={20} color={COLORS.text} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => editorRef.current?.redo()} accessibilityRole="button" accessibilityLabel="Redo" style={styles.toolbarButton}>
                    <Ionicons name="arrow-redo-outline" size={20} color={COLORS.text} />
                </TouchableOpacity>

                <View style={styles.toolbarDivider} />

                <TouchableOpacity onPress={() => editorRef.current?.moveCursorLeft()} accessibilityRole="button" accessibilityLabel="Cursor left" style={styles.toolbarButton}>
                    <Ionicons name="arrow-back-outline" size={20} color={COLORS.text} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => editorRef.current?.moveCursorRight()} accessibilityRole="button" accessibilityLabel="Cursor right" style={styles.toolbarButton}>
                    <Ionicons name="arrow-forward-outline" size={20} color={COLORS.text} />
                </TouchableOpacity>

                <View style={styles.toolbarDivider} />

                <TouchableOpacity onPress={handleBack} accessibilityRole="button" accessibilityLabel="Close" style={[styles.toolbarButton, styles.closeButton]}>
                    <Ionicons name="close" size={22} color={COLORS.text} />
                </TouchableOpacity>
            </View>

            <View style={[styles.editorWrapper, { paddingBottom: Math.max(insets.bottom, 0) }]}>
                {isBinaryFile ? (
                    <View style={styles.errorContainer}>
                        <Text style={styles.errorText}>Not a Text File</Text>
                        <Text style={styles.messageText}>{BINARY_FILE_MESSAGE}</Text>
                        <TouchableOpacity onPress={handleBack} style={styles.backButton}>
                            <Text style={styles.backButtonText}>Go Back</Text>
                        </TouchableOpacity>
                    </View>
                ) : isLoading || initialContent === undefined ? (
                    <View style={styles.loadingContainer}>
                        <ActivityIndicator size="large" color={COLORS.primary} />
                        <Text style={{ marginTop: 10, color: COLORS.textHint }}>Loading File...</Text>
                    </View>
                ) : (
                    <EditorWebView
                        ref={editorRef}
                        initialContent={initialContent}
                        fileName={name}
                        isWordWrap={isWordWrap}
                        showLineNumbers={showLineNumbers}
                        isCodeFile={isCodeFile}
                        onDirtyChange={setHasUnsavedChanges}
                        onSaveRequested={onSaveRequested}
                        onCopyContent={onCopyContent}
                        onWordWrapAutoDisabled={handleWordWrapAutoDisabled}
                    />
                )}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: COLORS.background,
    },
    header: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingTop: 50,
        paddingHorizontal: SIZES.large,
        paddingBottom: SIZES.small,
        backgroundColor: COLORS.surface,
        borderBottomWidth: 1,
        borderBottomColor: COLORS.border,
    },
    titleContainer: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: SIZES.small,
    },
    fileName: {
        fontSize: SIZES.medium,
        color: COLORS.text,
        fontFamily: FONTS.bold,
        fontWeight: 'bold',
    },
    unsavedIndicator: {
        color: COLORS.primary,
        fontSize: SIZES.medium,
        fontWeight: 'bold',
        marginLeft: 4,
    },
    iconButton: {
        padding: SIZES.base,
    },
    saveButton: {
        padding: SIZES.base,
        minWidth: 44,
        alignItems: 'center',
    },
    toolbar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 4,
        paddingVertical: 6,
        backgroundColor: COLORS.surfaceHighlight || COLORS.surface,
        borderBottomWidth: 1,
        borderBottomColor: COLORS.border,
        width: '100%',
    },
    toolbarButton: {
        flex: 1,
        height: 38,
        maxWidth: 44,
        backgroundColor: COLORS.surface,
        borderRadius: SIZES.base,
        borderWidth: 1,
        borderColor: COLORS.border,
        alignItems: 'center',
        justifyContent: 'center',
        marginHorizontal: 3,
    },
    closeButton: {
        marginRight: 0,
        backgroundColor: COLORS.error ? COLORS.error + '20' : 'rgba(255,0,0,0.1)',
        borderColor: COLORS.error ? COLORS.error + '50' : 'rgba(255,0,0,0.3)',
    },
    toolbarDivider: {
        width: 1,
        height: 24,
        backgroundColor: COLORS.border,
        marginHorizontal: 2,
    },
    editorWrapper: {
        flex: 1,
    },
    loadingContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: COLORS.background,
    },
    errorContainer: {
        flex: 1,
        backgroundColor: COLORS.background,
        justifyContent: 'center',
        alignItems: 'center',
    },
    errorText: {
        color: COLORS.error,
        fontSize: SIZES.large,
        marginBottom: SIZES.large,
    },
    messageText: {
        color: COLORS.textSecondary,
        fontSize: SIZES.font,
        textAlign: 'center',
        paddingHorizontal: SIZES.extraLarge,
        marginBottom: SIZES.large,
    },
    backButton: {
        backgroundColor: COLORS.surfaceHighlight,
        padding: SIZES.medium,
        borderRadius: SIZES.small,
    },
    backButtonText: {
        color: COLORS.text,
        fontSize: SIZES.medium,
    }
});
