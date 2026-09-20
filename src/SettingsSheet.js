// ==========================================
// Settings bottom sheet: backend address + legal.
// ==========================================
import React, { useEffect, useState } from 'react';
import {
	View,
	Text,
	TextInput,
	TouchableOpacity,
	StyleSheet,
	Modal,
	ScrollView,
	Linking,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { PrivacyLink } from './PrivacyPolicy';
import {
	COLORS,
	DISCLAIMER,
	DEFAULT_HOST,
	DOWNLOAD_CONNECTIONS,
	APP_STORE_REVIEW_URL,
} from './constants';
import {
	isPersonalized,
	privacyOptionsRequired,
	showConsentForm,
} from './consent';
import { usePro, usePaywallAvailable } from './purchases';

const CONNECTION_CHOICES = [1, 2, 4, 6, 8];

export default function SettingsSheet({
	visible,
	host,
	connections,
	onClose,
	onSave,
	onRemoveAds,
}) {
	const { isPro } = usePro();
	const canBuy = usePaywallAvailable();
	const [draftHost, setDraftHost] = useState(host);
	const [draftConns, setDraftConns] = useState(connections || DOWNLOAD_CONNECTIONS);

	// Whether a consent form applies to this user's region, and what basis ads
	// are currently served on. Both are read fresh each time the sheet opens —
	// the answer changes the moment someone uses the form below.
	const [privacyRequired, setPrivacyRequired] = useState(false);
	const [personalised, setPersonalised] = useState(isPersonalized());
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!visible) return;
		let cancelled = false;
		privacyOptionsRequired().then((required) => {
			if (!cancelled) setPrivacyRequired(required);
		});
		setPersonalised(isPersonalized());
		return () => {
			cancelled = true;
		};
	}, [visible]);

	const openPrivacyOptions = async () => {
		setBusy(true);
		await showConsentForm();
		// Re-read rather than assume: the user may have changed nothing, or
		// withdrawn consent entirely.
		setPersonalised(isPersonalized());
		setBusy(false);
	};

	// Keep drafts in sync whenever the sheet re-opens.
	useEffect(() => {
		if (visible) {
			setDraftHost(host);
			setDraftConns(connections || DOWNLOAD_CONNECTIONS);
		}
	}, [visible, host, connections]);

	return (
		<Modal
			visible={visible}
			animationType='slide'
			transparent
			onRequestClose={onClose}>
			<View style={styles.backdrop}>
				<ScrollView
					style={{ flexGrow: 0 }}
					contentContainerStyle={styles.card}
					keyboardShouldPersistTaps='handled'>
					<View style={styles.header}>
						<Text style={styles.title}>Settings</Text>
						<TouchableOpacity onPress={onClose}>
							<MaterialIcons name='close' size={26} color={COLORS.textMain} />
						</TouchableOpacity>
					</View>

					{/*
					  Three states, and only one of them is a button.

					  Entitled       → confirm it, so a customer can see what they
					                   paid for is active.
					  Offering live  → the upgrade row.
					  Nothing served → render nothing at all. This is the launch
					                   state: no product exists yet, so there must
					                   be no purchase UI anywhere in the app. It
					                   appears by itself when the dashboard starts
					                   serving an offering - no update required.
					*/}
					{isPro ? (
						<View style={styles.proRow}>
							<MaterialIcons
								name='check-circle'
								size={20}
								color={COLORS.tertiary}
							/>
							<Text style={styles.proText}>
								Ads removed. Thank you for supporting the app.
							</Text>
						</View>
					) : canBuy ? (
						<TouchableOpacity
							activeOpacity={0.9}
							onPress={onRemoveAds}
							style={styles.upgradeRow}>
							<LinearGradient
								colors={[COLORS.primaryContainer, COLORS.secondary]}
								start={{ x: 0, y: 0 }}
								end={{ x: 1, y: 1 }}
								style={styles.upgradeIcon}>
								<MaterialIcons name='block' size={20} color='#fff' />
							</LinearGradient>
							<View style={{ flex: 1, marginLeft: 12 }}>
								<Text style={styles.upgradeTitle}>Remove ads</Text>
								<Text style={styles.upgradeBody}>
									Browse and download without interruptions
								</Text>
							</View>
							<MaterialIcons
								name='chevron-right'
								size={22}
								color={COLORS.textDim}
							/>
						</TouchableOpacity>
					) : null}

					<Text style={styles.label}>Download connections</Text>
					<Text style={styles.hint}>
						Files are split into this many parallel byte ranges and pulled straight
						from the source. More connections are usually faster; drop to 1 on a
						weak or metered network.
					</Text>
					<View style={styles.chipRow}>
						{CONNECTION_CHOICES.map((n) => {
							const on = draftConns === n;
							return (
								<TouchableOpacity
									key={n}
									activeOpacity={0.8}
									onPress={() => setDraftConns(n)}
									style={[styles.chip, on && styles.chipOn]}>
									<Text style={[styles.chipText, on && styles.chipTextOn]}>{n}</Text>
								</TouchableOpacity>
							);
						})}
					</View>

					<Text style={styles.label}>Fallback server</Text>
					<Text style={styles.hint}>
						Only used for pages the app cannot read on its own (DASH or HLS
						streams). Normal downloads never touch it.
					</Text>
					<TextInput
						style={styles.input}
						value={draftHost}
						onChangeText={setDraftHost}
						placeholder={DEFAULT_HOST}
						placeholderTextColor={COLORS.textDim}
						autoCapitalize='none'
						autoCorrect={false}
						keyboardType='url'
					/>

					<TouchableOpacity
						activeOpacity={0.85}
						onPress={() =>
							onSave((draftHost || '').trim() || DEFAULT_HOST, draftConns)
						}>
						<LinearGradient
							colors={[COLORS.primaryContainer, COLORS.secondary]}
							start={{ x: 0, y: 0 }}
							end={{ x: 1, y: 0 }}
							style={styles.save}>
							<Text style={styles.saveText}>Save</Text>
						</LinearGradient>
					</TouchableOpacity>

					<View style={styles.divider} />
					<Text style={styles.aboutTitle}>Ads & privacy</Text>

					{/*
					  Consent withdrawal. GDPR requires that a user who agreed can
					  change their mind later, so this row is not optional where a
					  consent form applied.

					  It is hidden elsewhere on purpose: in a region with no consent
					  requirement there is no decision to revisit, and the row would
					  open a form that does not exist.
					*/}
					{privacyRequired && (
						<TouchableOpacity
							activeOpacity={0.8}
							disabled={busy}
							onPress={openPrivacyOptions}
							style={styles.privacyRow}>
							<MaterialIcons
								name='privacy-tip'
								size={20}
								color={COLORS.tertiary}
							/>
							<View style={{ flex: 1, marginLeft: 12 }}>
								<Text style={styles.privacyTitle}>Ad privacy choices</Text>
								<Text style={styles.privacyBody}>
									{busy
										? 'Opening…'
										: 'Change what data is used to personalise your ads'}
								</Text>
							</View>
							<MaterialIcons
								name='chevron-right'
								size={22}
								color={COLORS.textDim}
							/>
						</TouchableOpacity>
					)}

					{/* Say plainly which kind of ads are being served. */}
					<Text style={styles.adState}>
						{personalised
							? 'Ads are personalised based on your choices.'
							: 'Ads are not personalised.'}
					</Text>

					<View style={styles.divider} />

					{/*
					  The in-app review sheet is throttled by iOS to three a year
					  and gives no signal when it declines to appear, so there has
					  to be a way to rate that always works. This is it.
					*/}
					<TouchableOpacity
						activeOpacity={0.8}
						onPress={() => Linking.openURL(APP_STORE_REVIEW_URL)}
						style={styles.privacyRow}>
						<MaterialIcons name='star-rate' size={20} color={COLORS.gold} />
						<View style={{ flex: 1, marginLeft: 12 }}>
							<Text style={styles.privacyTitle}>Rate Stash</Text>
							<Text style={styles.privacyBody}>
								Ratings are what help other people find the app
							</Text>
						</View>
						<MaterialIcons
							name='chevron-right'
							size={22}
							color={COLORS.textDim}
						/>
					</TouchableOpacity>

					<View style={styles.divider} />
					<Text style={styles.aboutTitle}>About & Legal</Text>
					<Text style={styles.about}>{DISCLAIMER}</Text>
					<PrivacyLink style={styles.link} />
				</ScrollView>
			</View>
		</Modal>
	);
}

const styles = StyleSheet.create({
	upgradeRow: {
		flexDirection: 'row',
		alignItems: 'center',
		padding: 14,
		borderRadius: 16,
		borderWidth: 1,
		borderColor: COLORS.primary,
		backgroundColor: COLORS.surface,
		marginBottom: 22,
	},
	upgradeIcon: {
		width: 38,
		height: 38,
		borderRadius: 12,
		justifyContent: 'center',
		alignItems: 'center',
	},
	upgradeTitle: { color: COLORS.textMain, fontSize: 14, fontWeight: '800' },
	upgradeBody: { color: COLORS.textDim, fontSize: 12, marginTop: 2 },
	proRow: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 10,
		padding: 14,
		borderRadius: 16,
		backgroundColor: COLORS.surface,
		marginBottom: 22,
	},
	proText: { flex: 1, color: COLORS.textMain, fontSize: 13, fontWeight: '600' },
	backdrop: {
		flex: 1,
		backgroundColor: 'rgba(0,0,0,0.6)',
		justifyContent: 'flex-end',
	},
	card: {
		backgroundColor: COLORS.surface,
		borderTopLeftRadius: 28,
		borderTopRightRadius: 28,
		padding: 24,
		paddingBottom: 40,
		borderWidth: 1,
		borderColor: COLORS.border,
	},
	header: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		alignItems: 'center',
		marginBottom: 20,
	},
	title: { color: COLORS.textMain, fontSize: 22, fontWeight: '900' },
	label: {
		color: COLORS.textDim,
		fontSize: 13,
		fontWeight: '700',
		marginBottom: 8,
		marginTop: 12,
	},
	hint: {
		color: COLORS.textDim,
		fontSize: 11,
		lineHeight: 16,
		marginBottom: 10,
		opacity: 0.8,
	},
	chipRow: { flexDirection: 'row', gap: 10 },
	chip: {
		width: 44,
		height: 44,
		borderRadius: 12,
		backgroundColor: COLORS.background,
		borderWidth: 1,
		borderColor: COLORS.border,
		justifyContent: 'center',
		alignItems: 'center',
	},
	chipOn: {
		backgroundColor: COLORS.primaryContainer,
		borderColor: COLORS.primaryContainer,
	},
	chipText: { color: COLORS.textDim, fontSize: 15, fontWeight: '800' },
	chipTextOn: { color: '#fff' },
	input: {
		backgroundColor: COLORS.background,
		borderRadius: 12,
		paddingHorizontal: 16,
		paddingVertical: 12,
		color: COLORS.textMain,
		fontSize: 16,
		borderWidth: 1,
		borderColor: COLORS.border,
	},
	save: {
		height: 50,
		borderRadius: 14,
		justifyContent: 'center',
		alignItems: 'center',
		marginTop: 22,
	},
	saveText: { color: '#fff', fontSize: 16, fontWeight: '800' },
	divider: { height: 1, backgroundColor: COLORS.border, marginVertical: 22 },
	aboutTitle: {
		color: COLORS.textMain,
		fontSize: 15,
		fontWeight: '800',
		marginBottom: 10,
	},
	about: { color: COLORS.textDim, fontSize: 13, lineHeight: 20 },
	privacyRow: {
		flexDirection: 'row',
		alignItems: 'center',
		backgroundColor: COLORS.background,
		borderRadius: 14,
		paddingHorizontal: 14,
		paddingVertical: 14,
		borderWidth: 1,
		borderColor: COLORS.border,
	},
	privacyTitle: { color: COLORS.textMain, fontSize: 14, fontWeight: '700' },
	privacyBody: { color: COLORS.textDim, fontSize: 11, marginTop: 2 },
	adState: {
		color: COLORS.textDim,
		fontSize: 11,
		marginTop: 10,
		lineHeight: 16,
	},
	link: {
		color: COLORS.tertiary,
		fontSize: 13,
		fontWeight: '700',
		marginTop: 14,
		textDecorationLine: 'underline',
	},
});
