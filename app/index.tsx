import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Easing, Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { normalizeIntentUrl } from '../src/intentUrl';
import { pickFileAndRead, readFileFromUri } from '../src/storage';
import { COLORS, FONTS, SIZES } from '../src/theme';

// getInitialURL() keeps returning the launch intent for the whole app session. Without this flag,
// every remount of the home screen (or Fast Refresh) would open the launch file again.
let initialUrlHandled = false;

export default function HomeScreen() {
    const router = useRouter();
    const [loading, setLoading] = useState(false);

    // Animation Values
    const [fadeAnim] = useState(() => new Animated.Value(0));
    const [pulseAnim] = useState(() => new Animated.Value(1));

    useEffect(() => {
        // Fade in text
        Animated.timing(fadeAnim, {
            toValue: 1,
            duration: 800,
            useNativeDriver: true,
        }).start();

        // Continuous subtle pulse for the icon
        Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, {
                    toValue: 1.05,
                    duration: 1500,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: true,
                }),
                Animated.timing(pulseAnim, {
                    toValue: 1,
                    duration: 1500,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: true,
                })
            ])
        ).start();

        const handleUrl = async (url: string | null | undefined) => {
            const targetUrl = normalizeIntentUrl(url);
            if (targetUrl) {
                setLoading(true);
                try {
                    const fileData = await readFileFromUri(targetUrl);
                    router.push({
                        pathname: '/editor',
                        params: {
                            uri: fileData.uri,
                            name: fileData.name,
                            mimeType: fileData.mimeType
                        }
                    });
                } catch (error) {
                    console.error('Failed to open file intent:', error);
                    Alert.alert('Error', 'Could not open the requested file.');
                } finally {
                    setLoading(false);
                }
            }
        };

        if (!initialUrlHandled) {
            initialUrlHandled = true;
            Linking.getInitialURL().then(handleUrl);
        }

        const subscription = Linking.addEventListener('url', (event) => {
            handleUrl(event.url);
        });

        return () => {
            subscription.remove();
        };
        // Runs once on mount: the animated values and the router are stable.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleOpenFile = async () => {
        setLoading(true);
        try {
            const fileData = await pickFileAndRead();
            if (fileData) {
                // We pass the stringified data to the editor screen
                router.push({
                    pathname: '/editor',
                    params: {
                        uri: fileData.uri,
                        name: fileData.name,
                        mimeType: fileData.mimeType
                    }
                });
            }
        } catch {
            Alert.alert('Error', 'Could not open the file. Please try another one.');
        } finally {
            setLoading(false);
        }
    };

    const handleCreateNewFile = () => {
        router.push({
            pathname: '/editor',
            params: {
                uri: 'new',
                name: 'Untitled.txt',
                mimeType: 'text/plain'
            }
        });
    };

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.headerTitle}>AnText</Text>
                <TouchableOpacity onPress={() => router.push('/settings')} accessibilityRole="button" accessibilityLabel="Settings">
                    <Ionicons name="settings-outline" size={28} color={COLORS.text} />
                </TouchableOpacity>
            </View>

            <Animated.View style={[styles.content, { opacity: fadeAnim }]}>
                <Animated.View style={[styles.iconWrapper, { transform: [{ scale: pulseAnim }] }]}>
                    <Ionicons name="document-text" size={80} color={COLORS.primary} />
                </Animated.View>

                <Text style={styles.title}>Welcome</Text>
                <Text style={styles.subtitle}>Open any text file from your device to start editing without distractions.</Text>

                <TouchableOpacity
                    style={styles.openButton}
                    activeOpacity={0.8}
                    onPress={handleOpenFile}
                    accessibilityRole="button"
                    accessibilityLabel="Open File"
                    disabled={loading}
                >
                    {loading ? (
                        <ActivityIndicator color={COLORS.background} />
                    ) : (
                        <>
                            <Ionicons name="folder-open-outline" size={24} color={COLORS.background} style={styles.btnIcon} />
                            <Text style={styles.openButtonText}>Open File</Text>
                        </>
                    )}
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.newButton}
                    activeOpacity={0.8}
                    onPress={handleCreateNewFile}
                    accessibilityRole="button"
                    accessibilityLabel="New File"
                    disabled={loading}
                >
                    <Ionicons name="add" size={24} color={COLORS.primary} style={styles.btnIcon} />
                    <Text style={styles.newButtonText}>New File</Text>
                </TouchableOpacity>
            </Animated.View>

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
        paddingTop: 60,
        paddingBottom: 20,
        paddingHorizontal: SIZES.extraLarge,
    },
    headerTitle: {
        fontSize: SIZES.xxLarge,
        color: COLORS.primary,
        fontWeight: 'bold',
        fontFamily: FONTS.bold,
    },
    content: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: SIZES.extraLarge,
    },
    iconWrapper: {
        width: 160,
        height: 160,
        borderRadius: 80,
        backgroundColor: COLORS.surfaceHighlight,
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: SIZES.extraLarge,
        shadowColor: COLORS.primary,
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.15,
        shadowRadius: 20,
        elevation: 5,
    },
    title: {
        fontSize: SIZES.xxLarge,
        color: COLORS.text,
        fontFamily: FONTS.bold,
        marginBottom: SIZES.small,
    },
    subtitle: {
        fontSize: SIZES.medium,
        color: COLORS.textSecondary,
        textAlign: 'center',
        lineHeight: 24,
        marginBottom: 40,
    },
    openButton: {
        flexDirection: 'row',
        backgroundColor: COLORS.primary,
        paddingVertical: SIZES.extraLarge,
        paddingHorizontal: 40,
        borderRadius: 30,
        alignItems: 'center',
        shadowColor: COLORS.primary,
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
        elevation: 8,
        minWidth: 200,
        justifyContent: 'center',
    },
    btnIcon: {
        marginRight: 10,
    },
    openButtonText: {
        color: COLORS.background,
        fontSize: 18,
        fontWeight: 'bold',
        fontFamily: FONTS.bold,
    },
    newButton: {
        flexDirection: 'row',
        marginTop: SIZES.medium,
        paddingVertical: SIZES.extraLarge - 2,
        paddingHorizontal: 40,
        borderRadius: 30,
        borderWidth: 2,
        borderColor: COLORS.primary,
        alignItems: 'center',
        minWidth: 200,
        justifyContent: 'center',
    },
    newButtonText: {
        color: COLORS.primary,
        fontSize: 18,
        fontWeight: 'bold',
        fontFamily: FONTS.bold,
    },
});
