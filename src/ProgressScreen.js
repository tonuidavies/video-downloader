// ==========================================
// Progress tab: the live download queue.
//
// Shows every in-flight job with its per-connection speeds — the "2.40 MB/S +
// 1.06 MB/S" readout is literally one entry per parallel byte-range socket, so
// you can see the segmented engine working.
// ==========================================
import React from 'react';
import {
	View,
	Text,
	TouchableOpacity,
	FlatList,
	ScrollView,
	StyleSheet,
	Alert,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import {
	COLORS,
	H_PAD,
	PROGRESS_AD_EVERY_ROWS,
	SUPPRESS_ADS_WHILE_DOWNLOADING,
} from './constants';
import NativeAdCard from './NativeAdCard';
import { useDownloads, JOB, isActive } from './downloads';
import { Thumb } from './ui';
import { humanSize, humanSpeed, humanEta, etaSeconds } from './utils';

const STATUS_LABEL = {
	[JOB.QUEUED]: 'Queued',
	[JOB.PROBING]: 'Connecting…',
	[JOB.DOWNLOADING]: 'Downloading',
	[JOB.PAUSED]: 'Paused',
	[JOB.MERGING]: 'Finalising…',
	[JOB.SAVING]: 'Saving to gallery…',
	[JOB.DONE]: 'Completed',
	[JOB.ERROR]: 'Failed',
	[JOB.CANCELLED]: 'Cancelled',
};

function SpeedRow({ job }) {
	if (job.status !== JOB.DOWNLOADING) return null;

	const live = (job.speeds || []).filter((s) => s > 0);
	// One chip per active connection, exactly like the reference app.
	const text = live.length
		? live.map(humanSpeed).join('  +  ')
		: humanSpeed(job.speed);

	const eta = humanEta(etaSeconds(job.received, job.total, job.speed));

	return (
		<View style={styles.speedRow}>
			<Text style={styles.speedText} numberOfLines={1}>
				{text}
			</Text>
			{!!eta && <Text style={styles.etaText}>{eta}</Text>}
		</View>
	);
}

function JobCard({
	job,
	onPause,
	onResume,
	onCancel,
	onRetry,
	onRemove,
	onPlay,
	onShare,
}) {
	const running = job.status === JOB.DOWNLOADING || job.status === JOB.PROBING;
	// Only offer pause once the engine exists. During PROBING there is no
	// controller to pause, so the button would claim "Paused" while the transfer
	// carried on regardless.
	const canPause = job.status === JOB.DOWNLOADING;
	const paused = job.status === JOB.PAUSED;
	const failed = job.status === JOB.ERROR;
	const pct = Math.max(0, Math.min(1, job.percent || 0));

	const confirmCancel = () =>
		Alert.alert('Cancel download?', job.title, [
			{ text: 'Keep going', style: 'cancel' },
			{ text: 'Cancel it', style: 'destructive', onPress: () => onCancel(job.id) },
		]);

	return (
		<View style={styles.card}>
			<View style={styles.cardTop}>
				<Thumb uri={job.thumbnail} style={styles.thumb} iconSize={20} />

				<View style={styles.cardBody}>
					<Text style={styles.title} numberOfLines={1}>
						{job.filename || job.title}
					</Text>

					<Text style={styles.bytes} numberOfLines={1}>
						{job.segmentsTotal > 0
							? // Segmented stream: the byte total genuinely isn't known until
								// the last segment lands, so count segments instead of showing
								// a percentage that is really a guess.
								`${job.segmentsDone} / ${job.segmentsTotal} segments` +
								(job.received > 0 ? `  ·  ${humanSize(job.received)}` : '')
							: job.total > 0
								? `${humanSize(job.received) || '0 KB'} / ${humanSize(job.total)}`
								: // Some CDNs refuse to report a size; show what has landed so
									// far rather than a stuck 0%.
									job.received > 0
									? humanSize(job.received)
									: STATUS_LABEL[job.status] || ''}
						{job.connections > 1 && running && !job.segmentsTotal
							? `  ·  ${job.connections} streams`
							: ''}
					</Text>

					<SpeedRow job={job} />

					{failed && !!job.error && (
						<Text style={styles.error} numberOfLines={2}>
							{job.error}
						</Text>
					)}
					{paused && <Text style={styles.paused}>Paused — tap play to resume</Text>}
				</View>

				<TouchableOpacity
					onPress={isActive(job.status) ? confirmCancel : () => onRemove(job.id)}
					hitSlop={10}
					style={styles.iconBtn}>
					<MaterialIcons name='close' size={20} color={COLORS.textDim} />
				</TouchableOpacity>
			</View>

			<View style={styles.barRow}>
				<View style={styles.bar}>
					<LinearGradient
						colors={[COLORS.primaryContainer, COLORS.secondary]}
						start={{ x: 0, y: 0 }}
						end={{ x: 1, y: 0 }}
						style={[styles.barFill, { width: `${pct * 100}%` }]}
					/>
				</View>
				<Text style={styles.pct}>{Math.round(pct * 100)}%</Text>

				{failed ? (
					<TouchableOpacity onPress={() => onRetry(job.id)} style={styles.roundBtn}>
						<MaterialIcons name='refresh' size={20} color={COLORS.primary} />
					</TouchableOpacity>
				) : canPause || paused ? (
					<TouchableOpacity
						onPress={() => (paused ? onResume(job.id) : onPause(job.id))}
						style={styles.roundBtn}>
						<MaterialIcons
							name={paused ? 'play-arrow' : 'pause'}
							size={20}
							color={COLORS.primary}
						/>
					</TouchableOpacity>
				) : job.status === JOB.DONE ? (
					// A finished download should be openable from here. Making people
					// hunt for it in another tab was needless friction.
					<>
						<TouchableOpacity
							onPress={() => onPlay && onPlay(job)}
							style={styles.roundBtn}>
							<MaterialIcons name='play-arrow' size={22} color={COLORS.primary} />
						</TouchableOpacity>
						<TouchableOpacity
							// job.uri is the REMOTE source. Sharing that hands iOS a web
							// link, which opens a link share sheet - Messages, Mail, Copy -
							// and none of the apps you would actually send a video to. The
							// file on disk is what the user means by "share this".
							onPress={() =>
								onShare &&
								onShare(job.destPath ? `file://${job.destPath}` : job.uri)
							}
							style={styles.roundBtn}>
							<MaterialIcons name='share' size={18} color={COLORS.textDim} />
						</TouchableOpacity>
					</>
				) : (
					<View style={styles.roundBtn}>
						<MaterialIcons name='schedule' size={20} color={COLORS.textDim} />
					</View>
				)}
			</View>
		</View>
	);
}

export default function ProgressScreen({ onPlay, onShare, onOpenSettings }) {
	const { jobs, pause, resume, cancel, retry, remove, clearFinished } =
		useDownloads();

	const hasFinished = jobs.some((j) => !isActive(j.status));

	const transferring = jobs.some(
		(j) => j.status === JOB.DOWNLOADING || j.status === JOB.PROBING,
	);

	// An ad always sits BELOW the downloads, including mid-transfer.
	//
	// Position does the work that suppression used to. Nothing is ever above or
	// beside a progress bar the user is watching, so it isn't in the way — but
	// it is on screen, which the previous rules prevented almost always: the
	// list is usually one or two rows, so "more than 2 rows" plus "not while
	// downloading" meant the slot only filled when Progress was empty.
	//
	// Interleaved ads between rows still hold back during an active transfer,
	// since those DO land next to live progress.
	const showInlineAds =
		!(SUPPRESS_ADS_WHILE_DOWNLOADING && transferring) &&
		jobs.length > PROGRESS_AD_EVERY_ROWS;

	const rows = [];
	jobs.forEach((job, i) => {
		rows.push({ type: 'job', key: job.id, job });
		const isLast = i === jobs.length - 1;
		if (showInlineAds && !isLast && (i + 1) % PROGRESS_AD_EVERY_ROWS === 0) {
			rows.push({ type: 'ad', key: `ad-${job.id}` });
		}
	});

	return (
		<View style={styles.container}>
			<View style={styles.headerBar}>
				<Text style={styles.headerTitle}>Progress</Text>
				<View style={styles.headerActions}>
					{hasFinished && (
						<TouchableOpacity onPress={clearFinished} style={styles.clearBtn}>
							<Text style={styles.clearText}>Clear finished</Text>
						</TouchableOpacity>
					)}
					{/* Settings moved out of the app bar when the banner took that row. */}
					{onOpenSettings && (
						<TouchableOpacity
							onPress={onOpenSettings}
							style={styles.settingsIcon}>
							<MaterialIcons name='settings' size={22} color={COLORS.textDim} />
						</TouchableOpacity>
					)}
				</View>
			</View>

			{/*
			  The queue area. Whichever of these two renders, it must NOT contain
			  the ad — see the persistent slot below.
			*/}
			<View style={styles.queue}>
				{jobs.length === 0 ? (
					<ScrollView
						contentContainerStyle={styles.emptyScroll}
						showsVerticalScrollIndicator={false}>
						<View style={styles.empty}>
							<MaterialIcons
								name='download-for-offline'
								size={78}
								color={COLORS.surfaceHighlight}
							/>
							<Text style={styles.emptyTitle}>Nothing downloading</Text>
							<Text style={styles.emptySub}>
								Open a video in the Browse tab and tap Download. Anything in
								progress appears here.
							</Text>
						</View>
					</ScrollView>
				) : (
					<FlatList
						data={rows}
						keyExtractor={(r) => r.key}
						showsVerticalScrollIndicator={false}
						contentContainerStyle={{ paddingBottom: 12 }}
						renderItem={({ item: row }) =>
							row.type === 'ad' ? (
								<NativeAdCard variant='large' />
							) : (
								<JobCard
									job={row.job}
									onPause={pause}
									onResume={resume}
									onCancel={cancel}
									onRetry={retry}
									onRemove={remove}
									onPlay={onPlay}
									onShare={onShare}
								/>
							)
						}
					/>
				)}
			</View>

			{/*
			  ONE ad slot, outside the empty/list branch, mounted for as long as
			  the Progress tab is.

			  It used to live inside both branches. That looks equivalent and is
			  not: starting a download swaps ScrollView for FlatList, which
			  unmounts the card — destroying a loaded ad — and mounts a fresh one
			  that has to request again from scratch. Every transition threw away
			  a working ad and gambled on a new fill, which is why it only ever
			  appeared on a screen that had been sitting still (i.e. after Clear
			  finished).

			  Kept below the queue so it is never above or beside a live progress
			  bar.
			*/}
			<View style={styles.footerAd}>
				<NativeAdCard variant='large' />
			</View>
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1, paddingHorizontal: H_PAD, paddingTop: 10 },
	headerBar: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		alignItems: 'center',
		marginBottom: 14,
	},
	headerTitle: {
		fontSize: 28,
		fontWeight: '900',
		color: COLORS.textMain,
		letterSpacing: -0.5,
	},
	headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
	settingsIcon: {
		backgroundColor: COLORS.surface,
		padding: 10,
		borderRadius: 12,
	},
	clearBtn: {
		paddingHorizontal: 12,
		paddingVertical: 7,
		borderRadius: 12,
		backgroundColor: COLORS.surface,
		borderWidth: 1,
		borderColor: COLORS.border,
	},
	clearText: { color: COLORS.textDim, fontSize: 12, fontWeight: '700' },

	card: {
		backgroundColor: COLORS.surface,
		borderRadius: 18,
		padding: 14,
		marginBottom: 12,
		borderWidth: 1,
		borderColor: COLORS.border,
	},
	cardTop: { flexDirection: 'row', alignItems: 'flex-start' },
	thumb: { width: 46, height: 46, borderRadius: 10, backgroundColor: '#000' },
	cardBody: { flex: 1, marginLeft: 12 },
	title: { color: COLORS.textMain, fontSize: 14, fontWeight: '700' },
	bytes: { color: COLORS.textDim, fontSize: 12, marginTop: 3 },
	speedRow: {
		flexDirection: 'row',
		alignItems: 'center',
		justifyContent: 'space-between',
		marginTop: 4,
	},
	speedText: {
		color: COLORS.tertiary,
		fontSize: 12,
		fontWeight: '800',
		flexShrink: 1,
	},
	etaText: { color: COLORS.textDim, fontSize: 11, marginLeft: 8 },
	error: { color: COLORS.danger, fontSize: 11, marginTop: 4 },
	paused: { color: COLORS.textDim, fontSize: 11, marginTop: 4, fontStyle: 'italic' },
	iconBtn: { padding: 4, marginLeft: 6 },

	barRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
	bar: {
		flex: 1,
		height: 7,
		borderRadius: 4,
		backgroundColor: COLORS.surfaceHighlight,
		overflow: 'hidden',
	},
	barFill: { height: '100%', borderRadius: 4 },
	pct: {
		color: COLORS.textMain,
		fontSize: 12,
		fontWeight: '800',
		width: 44,
		textAlign: 'right',
	},
	roundBtn: {
		marginLeft: 10,
		width: 34,
		height: 34,
		borderRadius: 17,
		backgroundColor: COLORS.surfaceHighlight,
		justifyContent: 'center',
		alignItems: 'center',
	},

	// The queue takes the space it needs; the ad slot below keeps its own.
	queue: { flex: 1 },
	emptyScroll: { flexGrow: 1, justifyContent: 'center', paddingBottom: 8 },
	footerAd: { marginTop: 8, marginBottom: 8 },
	empty: {
		justifyContent: 'center',
		alignItems: 'center',
		paddingVertical: 28,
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
