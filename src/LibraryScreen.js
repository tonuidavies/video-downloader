// ==========================================
// Library: gallery grid with summary, filters and in-feed banner ads.
// ==========================================
import React, { useState } from 'react';
import {
	View,
	Text,
	TouchableOpacity,
	FlatList,
	StyleSheet,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import {
	COLORS,
	CARD_W,
	GRID_GAP,
	H_PAD,
	LIBRARY_COLUMNS,
	LIB_AD_EVERY_ROWS,
} from './constants';
import { Thumb } from './ui';
import ActionSheet from './ActionSheet';
import NativeAdCard from './NativeAdCard';
import { bestThumbnail } from './thumbnails';

export default function LibraryScreen({ items, onOpenSettings, onOpen, onShare, onRemove }) {
	const [filter, setFilter] = useState('ALL');

	const videoCount = items.filter((i) => i.type !== 'image').length;
	const imageCount = items.filter((i) => i.type === 'image').length;

	const filtered = items.filter((i) =>
		filter === 'ALL'
			? true
			: filter === 'VIDEO'
				? i.type !== 'image'
				: i.type === 'image',
	);

	// Chunk into rows of LIBRARY_COLUMNS and inject an ad every few rows.
	// Three narrower columns mean a row of videos and an ad both fit on screen
	// at once, rather than the ad only appearing after a scroll.
	const rows = [];
	for (let i = 0; i < filtered.length; i += LIBRARY_COLUMNS) {
		rows.push({
			type: 'row',
			key: `r${i}`,
			items: filtered.slice(i, i + LIBRARY_COLUMNS),
		});
	}

	const data = [];
	rows.forEach((r, idx) => {
		data.push(r);
		// Never trailing: an ad after the last row reads as content the user has
		// to scroll past to confirm they have reached the end.
		if ((idx + 1) % LIB_AD_EVERY_ROWS === 0 && idx !== rows.length - 1) {
			data.push({ type: 'ad', key: `ad${idx}` });
		}
	});

	// A sheet rather than Alert.alert: Android renders at most three buttons, so
	// the four-option alert was silently dropping Cancel and leaving no way out.
	const [sheetItem, setSheetItem] = useState(null);
	const longPress = (item) => setSheetItem(item);

	const sheetActions = sheetItem
		? [
				{
					key: 'play',
					label: sheetItem.type === 'image' ? 'View' : 'Play',
					icon: sheetItem.type === 'image' ? 'image' : 'play-arrow',
					disabled: sheetItem.available === false,
					onPress: () => onOpen(sheetItem),
				},
				{
					key: 'share',
					label: 'Share',
					icon: 'share',
					disabled: sheetItem.available === false,
					onPress: () => onShare(sheetItem.localPath || sheetItem.uri),
				},
				{
					key: 'remove',
					label: 'Remove from library',
					icon: 'delete-outline',
					destructive: true,
					onPress: () => onRemove(sheetItem),
				},
			]
		: [];

	const Card = (item) => (
		<TouchableOpacity
			key={item.id}
			style={styles.card}
			activeOpacity={0.9}
			onPress={() => onOpen(item)}
			onLongPress={() => longPress(item)}>
			<View style={[styles.thumbWrap, item.available === false && styles.gone]}>
				{/*
				  Prefer the still extracted from the downloaded file. The scraped
				  remote url is signed and expires, which is why tiles went blank
				  after a few days — and TikTok often exposes none at all.
				*/}
				<Thumb
					uri={bestThumbnail(item) || item.uri}
					style={styles.thumb}
					icon={item.type === 'image' ? 'image' : 'movie'}
					iconSize={22}
				/>
				<LinearGradient
					colors={['transparent', 'rgba(0,0,0,0.8)']}
					style={styles.overlay}
				/>
				{item.available === false ? (
					// Say the file is gone rather than opening a player on black.
					<View style={styles.play}>
						<MaterialIcons name='error-outline' size={18} color={COLORS.danger} />
					</View>
				) : (
					<View style={styles.play}>
						<MaterialIcons
							name={item.type === 'image' ? 'image' : 'play-arrow'}
							size={18}
							color='#fff'
						/>
					</View>
				)}
				{!!item.size && (
					<View style={styles.sizeChip}>
						<Text style={styles.sizeText}>{item.size}</Text>
					</View>
				)}
			</View>
			<Text style={styles.cardTitle} numberOfLines={1}>
				{item.title}
			</Text>
			<Text style={styles.cardDate} numberOfLines={1}>
				{item.available === false ? 'File missing' : item.date}
			</Text>
		</TouchableOpacity>
	);

	const Chip = ({ id, label }) => {
		const active = filter === id;
		return (
			<TouchableOpacity
				onPress={() => setFilter(id)}
				activeOpacity={0.8}
				style={[styles.chip, active && styles.chipOn]}>
				<Text style={[styles.chipText, active && styles.chipTextOn]}>{label}</Text>
			</TouchableOpacity>
		);
	};

	const header = (
		<View style={styles.chipRow}>
			<Chip id='ALL' label={`All (${items.length})`} />
			<Chip id='VIDEO' label={`Videos (${videoCount})`} />
			<Chip id='IMAGE' label={`Images (${imageCount})`} />
		</View>
	);

	const renderRow = ({ item: row }) => {
		if (row.type === 'ad') {
			// A native card rather than a 250dp-tall medium rectangle. It reads as
			// part of the list instead of a block dropped into it, and at three
			// columns a row of videos and the ad now share the screen.
			return <NativeAdCard />;
		}
		return (
			<View style={styles.row}>
				{row.items.map(Card)}
				{/* Pad a short final row so the tiles stay left-aligned. */}
				{Array.from({ length: LIBRARY_COLUMNS - row.items.length }).map((_, i) => (
					<View key={`pad${i}`} style={{ width: CARD_W }} />
				))}
			</View>
		);
	};

	return (
		<View style={styles.container}>
			<View style={styles.headerBar}>
				<Text style={styles.headerTitle}>Finished</Text>
				<TouchableOpacity style={styles.settingsIcon} onPress={onOpenSettings}>
					<MaterialIcons name='settings' size={22} color={COLORS.textDim} />
				</TouchableOpacity>
			</View>

			{items.length === 0 ? (
				<View style={styles.empty}>
					<MaterialIcons
						name='video-library'
						size={80}
						color={COLORS.surfaceHighlight}
					/>
					<Text style={styles.emptyTitle}>No files yet</Text>
					<Text style={styles.emptySub}>
						Open a link on the Browse tab. Completed downloads land here.
					</Text>
				</View>
			) : (
				<FlatList
					data={data}
					keyExtractor={(r) => r.key}
					renderItem={renderRow}
					ListHeaderComponent={header}
					showsVerticalScrollIndicator={false}
					contentContainerStyle={{ paddingBottom: 24 }}
					ListFooterComponent={
						<View>
							{/*
							  The interleaved ads sit BETWEEN rows and are skipped after
							  the last one. At three columns that means six or fewer
							  videos make two rows, whose only eligible position IS the
							  final row — so nothing showed at all until the seventh
							  video. A rule written for a long list, on a screen that is
							  usually short.
							*/}
							<NativeAdCard />
							<Text style={styles.hint}>
								Long-press an item to play, share, or remove it.
							</Text>
						</View>
					}
					ListEmptyComponent={
						<Text style={styles.hint}>Nothing in this filter yet.</Text>
					}
				/>
			)}

			<ActionSheet
				visible={!!sheetItem}
				title={sheetItem?.title}
				subtitle={
					sheetItem?.available === false
						? 'This file is no longer on the device'
						: [sheetItem?.size, sheetItem?.date].filter(Boolean).join(' · ')
				}
				actions={sheetActions}
				onClose={() => setSheetItem(null)}
			/>
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1, paddingHorizontal: H_PAD, paddingTop: 10 },
	headerBar: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		alignItems: 'center',
		marginBottom: 16,
	},
	headerTitle: {
		fontSize: 28,
		fontWeight: '900',
		color: COLORS.textMain,
		letterSpacing: -0.5,
	},
	settingsIcon: { backgroundColor: COLORS.surface, padding: 10, borderRadius: 12 },

	summary: {
		flexDirection: 'row',
		backgroundColor: COLORS.glassBg,
		borderRadius: 18,
		paddingVertical: 16,
		borderWidth: 1,
		borderColor: COLORS.border,
		marginBottom: 16,
	},
	summaryItem: { flex: 1, alignItems: 'center' },
	summaryNum: { color: COLORS.textMain, fontSize: 18, fontWeight: '900' },
	summaryLabel: { color: COLORS.textDim, fontSize: 11, marginTop: 3 },
	summaryDivider: { width: 1, backgroundColor: COLORS.border, marginVertical: 4 },

	chipRow: { flexDirection: 'row', marginBottom: 16 },
	chip: {
		paddingHorizontal: 16,
		paddingVertical: 9,
		borderRadius: 20,
		backgroundColor: COLORS.surface,
		borderWidth: 1,
		borderColor: COLORS.border,
		marginRight: 10,
	},
	chipOn: { backgroundColor: COLORS.primaryContainer, borderColor: COLORS.primaryContainer },
	chipText: { color: COLORS.textDim, fontSize: 12, fontWeight: '700' },
	chipTextOn: { color: '#fff' },

	row: { flexDirection: 'row', gap: GRID_GAP },
	card: { width: CARD_W, marginBottom: 14 },
	thumbWrap: {
		width: CARD_W,
		height: CARD_W * 1.4,
		borderRadius: 14,
		overflow: 'hidden',
		backgroundColor: COLORS.surface,
		borderWidth: 1,
		borderColor: COLORS.border,
	},
	thumb: { width: '100%', height: '100%' },
	overlay: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '55%' },
	play: {
		position: 'absolute',
		top: 6,
		left: 6,
		width: 26,
		height: 26,
		borderRadius: 13,
		backgroundColor: 'rgba(0,0,0,0.45)',
		justifyContent: 'center',
		alignItems: 'center',
	},
	sizeChip: {
		position: 'absolute',
		bottom: 6,
		right: 6,
		paddingHorizontal: 6,
		paddingVertical: 3,
		borderRadius: 8,
		backgroundColor: 'rgba(0,0,0,0.6)',
	},
	sizeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
	cardTitle: { color: COLORS.textMain, fontSize: 11, fontWeight: '700', marginTop: 6 },
	cardDate: { color: COLORS.textDim, fontSize: 10, marginTop: 1 },

	gone: { opacity: 0.4 },
	hint: {
		color: COLORS.textDim,
		fontSize: 12,
		textAlign: 'center',
		marginTop: 8,
	},
	empty: {
		flex: 1,
		justifyContent: 'center',
		alignItems: 'center',
		paddingBottom: 80,
		paddingHorizontal: 20,
	},
	emptyTitle: {
		color: COLORS.textMain,
		fontSize: 20,
		fontWeight: '800',
		marginTop: 16,
	},
	emptySub: {
		color: COLORS.textDim,
		fontSize: 14,
		marginTop: 8,
		textAlign: 'center',
		lineHeight: 20,
	},
});
