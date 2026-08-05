// ==========================================
// Full-screen media player (expo-video).
//
// Two sources are tried, in order:
//   1. `localPath` — the file this app downloaded and still owns. Always
//      readable, never relocated by the system.
//   2. `uri` — the MediaStore asset. Correct, but the OS can move or reclaim it.
//
// It used to play only (2), captured before an album move relocated the file,
// which is why the player opened on black. A failure now says so and tries the
// other source rather than showing nothing.
// ==========================================
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
	View,
	Text,
	Image,
	TouchableOpacity,
	StyleSheet,
	ActivityIndicator,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVideoPlayer, VideoView } from 'expo-video';
import { MaterialIcons } from '@expo/vector-icons';
import { COLORS } from './constants';

export default function PlayerModal({ item, onClose, onShare }) {
	const isImage = item.type === 'image';
	// Real insets rather than a hardcoded offset: on an iPhone with a notch or
	// Dynamic Island, top: 40 puts the close button underneath it.
	const insets = useSafeAreaInsets();

	// Prefer the file we own; fall back to the gallery asset.
	const sources = useMemo(
		() => [item.localPath, item.uri].filter(Boolean),
		[item.localPath, item.uri],
	);

	const [sourceIndex, setSourceIndex] = useState(0);
	const [failed, setFailed] = useState(false);
	const [loading, setLoading] = useState(!isImage);

	const source = sources[sourceIndex] || null;

	const player = useVideoPlayer(isImage ? null : source, (p) => {
		try {
			p.loop = false;
			p.play();
		} catch (e) {}
	});

	// expo-video reports load failures through status rather than throwing, so
	// without this listener a broken source is simply a black rectangle.
	useEffect(() => {
		if (isImage || !player?.addListener) return undefined;

		let sub;
		try {
			sub = player.addListener('statusChange', (event) => {
				const status = event?.status || event;
				if (status === 'readyToPlay') {
					setLoading(false);
					setFailed(false);
				} else if (status === 'error') {
					setLoading(false);
					// Try the other source once before giving up.
					setSourceIndex((i) => {
						if (i + 1 < sources.length) return i + 1;
						setFailed(true);
						return i;
					});
				}
			});
		} catch (e) {
			// Older expo-video without statusChange: leave the player as-is rather
			// than claiming a failure we cannot actually detect.
		}

		// Some expo-video builds never emit readyToPlay for a local file. Without
		// this the spinner would sit on top of a video that is already playing.
		const settle = setTimeout(() => setLoading(false), 4000);

		return () => {
			clearTimeout(settle);
			try {
				sub?.remove?.();
			} catch (e) {}
		};
	}, [player, isImage, sources.length]);

	const retry = useCallback(() => {
		setFailed(false);
		setLoading(true);
		setSourceIndex(0);
		try {
			player?.replace?.(sources[0]);
			player?.play?.();
		} catch (e) {
			setFailed(true);
		}
	}, [player, sources]);

	return (
		<View style={styles.container}>
			<StatusBar style='light' hidden />

			{isImage ? (
				<Image
					source={{ uri: source }}
					style={styles.player}
					resizeMode='contain'
				/>
			) : failed || !source ? (
				<View style={styles.fallback}>
					<MaterialIcons
						name='videocam-off'
						size={64}
						color={COLORS.surfaceHighlight}
					/>
					<Text style={styles.fallbackTitle}>This video won’t play</Text>
					<Text style={styles.fallbackBody}>
						The file may have been moved or deleted outside the app. Try opening
						it from your gallery, or download it again.
					</Text>
					<TouchableOpacity onPress={retry} style={styles.retryBtn}>
						<MaterialIcons name='refresh' size={18} color='#fff' />
						<Text style={styles.retryText}>Try again</Text>
					</TouchableOpacity>
				</View>
			) : (
				<>
					<VideoView
						player={player}
						style={styles.player}
						nativeControls
						contentFit='contain'
						allowsFullscreen
						allowsPictureInPicture
					/>
					{loading && (
						<View style={styles.loading} pointerEvents='none'>
							<ActivityIndicator color={COLORS.primary} size='large' />
						</View>
					)}
				</>
			)}

			<View style={[styles.topBar, { top: insets.top + 12 }]}>
				<TouchableOpacity onPress={onClose} style={styles.iconBtn}>
					<MaterialIcons name='close' size={26} color='#fff' />
				</TouchableOpacity>
				<TouchableOpacity
					onPress={() => onShare(source || item.uri)}
					style={styles.shareBtn}>
					<MaterialIcons name='share' size={18} color='#fff' />
					<Text style={styles.shareText}>Share</Text>
				</TouchableOpacity>
			</View>

			<View
				style={[
					styles.infoBar,
					{ paddingBottom: Math.max(insets.bottom, 16) + 14 },
				]}>
				<Text style={styles.infoTitle} numberOfLines={2}>
					{item.title}
				</Text>
				<Text style={styles.infoMeta}>
					Saved {item.date}
					{item.size ? ` · ${item.size}` : ''}
				</Text>
			</View>
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1, backgroundColor: '#000' },
	player: { flex: 1, width: '100%' },
	loading: {
		...StyleSheet.absoluteFillObject,
		justifyContent: 'center',
		alignItems: 'center',
	},
	fallback: {
		flex: 1,
		justifyContent: 'center',
		alignItems: 'center',
		paddingHorizontal: 32,
	},
	fallbackTitle: {
		color: COLORS.textMain,
		fontSize: 18,
		fontWeight: '800',
		marginTop: 16,
	},
	fallbackBody: {
		color: COLORS.textDim,
		fontSize: 14,
		textAlign: 'center',
		lineHeight: 20,
		marginTop: 8,
	},
	retryBtn: {
		flexDirection: 'row',
		alignItems: 'center',
		backgroundColor: COLORS.primaryContainer,
		paddingHorizontal: 18,
		paddingVertical: 11,
		borderRadius: 22,
		marginTop: 22,
	},
	retryText: { color: '#fff', fontWeight: '800', marginLeft: 8, fontSize: 15 },
	topBar: {
		position: 'absolute',
		left: 0,
		right: 0,
		flexDirection: 'row',
		justifyContent: 'space-between',
		paddingHorizontal: 20,
		alignItems: 'center',
	},
	iconBtn: {
		width: 44,
		height: 44,
		borderRadius: 22,
		backgroundColor: 'rgba(0,0,0,0.6)',
		justifyContent: 'center',
		alignItems: 'center',
	},
	shareBtn: {
		flexDirection: 'row',
		alignItems: 'center',
		backgroundColor: COLORS.primaryContainer,
		paddingHorizontal: 16,
		paddingVertical: 10,
		borderRadius: 20,
	},
	shareText: { color: '#fff', fontWeight: '700', marginLeft: 8, fontSize: 15 },
	infoBar: {
		backgroundColor: COLORS.surface,
		paddingHorizontal: 18,
		paddingTop: 14,
	},
	infoTitle: { color: COLORS.textMain, fontWeight: '700', fontSize: 14 },
	infoMeta: { color: COLORS.textDim, fontSize: 12, marginTop: 4 },
});
