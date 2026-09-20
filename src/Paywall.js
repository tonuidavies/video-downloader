// ==========================================
// Paywall.
//
// Renders whatever the dashboard is serving, rather than a hard-coded product.
//
// That is the whole point of shipping this in 1.0: the offering decides what
// appears here. Swap a lifetime unlock for a monthly subscription, add an
// annual tier, change a price, run a promotion, pull the whole thing - all of
// it lands on the next launch with no new binary and no review queue.
//
// So nothing below names a SKU, assumes a package type, or hard-codes a price.
// The copy that has to be exact for App Review - the subscription disclosure -
// is derived from the package itself for the same reason.
// ==========================================
import React, { useState } from 'react';
import {
	View,
	Text,
	Modal,
	ScrollView,
	TouchableOpacity,
	ActivityIndicator,
	StyleSheet,
	Linking,
	Alert,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import { COLORS, TERMS_URL, PRIVACY_URL } from './constants';
import {
	usePro,
	purchasePackage,
	restorePurchases,
	STORE_NAME,
} from './purchases';

/** What the customer is actually buying. Kept honest: ads are all it removes. */
const BENEFITS = [
	['block', 'No ads', 'No banners, no sponsored cards, no interruptions.'],
	['bolt', 'Nothing else changes', 'Every download feature is free and stays free.'],
	['devices', 'On all your devices', 'Restore any time with the same Apple Account.'],
];

/**
 * Human-readable billing period.
 *
 * RevenueCat gives an ISO-8601 duration (P1M, P1Y, P1W). Apple requires the
 * length of the subscription to be visible next to the price, so this has to
 * cope with whatever period a future product uses - not just the one we ship.
 */
function periodLabel(product) {
	const iso = product?.subscriptionPeriod;
	if (!iso) return null;
	const m = /^P(\d+)([DWMY])$/.exec(iso);
	if (!m) return null;
	const n = Number(m[1]);
	const unit = { D: 'day', W: 'week', M: 'month', Y: 'year' }[m[2]];
	return n === 1 ? `per ${unit}` : `every ${n} ${unit}s`;
}

const isSubscription = (pkg) => !!pkg?.product?.subscriptionPeriod;

/**
 * Tier name for a package.
 *
 * Subscriptions carry a display name from App Store Connect and it is already
 * the right thing to show. A non-consumable's title is the *product* name
 * ("Remove Ads") - correct on a receipt, wrong as a tier label sitting under
 * three rows that read "Premium Yearly". So lifetime gets named for what it
 * is, and anything else non-recurring falls back to a neutral description.
 */
function packageLabel(pkg) {
	if (isSubscription(pkg)) return pkg.product.title;
	const id = (pkg?.identifier || '').toLowerCase();
	return id.includes('lifetime') ? 'Lifetime' : 'One-time purchase';
}

function PackageRow({ pkg, selected, onSelect }) {
	const period = periodLabel(pkg.product);
	return (
		<TouchableOpacity
			activeOpacity={0.85}
			onPress={onSelect}
			style={[styles.pkg, selected && styles.pkgSelected]}>
			<View style={styles.radio}>
				{selected ? (
					<View style={styles.radioDot} />
				) : (
					<View style={styles.radioEmpty} />
				)}
			</View>
			<View style={{ flex: 1 }}>
				<Text style={styles.pkgTitle}>{packageLabel(pkg)}</Text>
				<Text style={styles.pkgPrice}>
					{pkg.product.priceString}
					{period ? ` ${period}` : ' · yours for good'}
				</Text>
			</View>
		</TouchableOpacity>
	);
}

export default function Paywall({ visible, onClose }) {
	const { offering, refresh } = usePro();
	const packages = offering?.availablePackages || [];

	const [selectedId, setSelectedId] = useState(null);
	const [busy, setBusy] = useState(false);

	// Default to the first package the dashboard lists. Offering order is
	// editable there, so "which one is preselected" is also a remote decision.
	const selected =
		packages.find((p) => p.identifier === selectedId) || packages[0] || null;

	// Should never open without an offering - usePaywallAvailable() gates every
	// entry point - but a sheet with no buttons is exactly the dead end that
	// gets an app rejected, so refuse to render rather than risk it.
	if (!visible || !selected) return null;

	const anySubscription = packages.some(isSubscription);

	const buy = async () => {
		setBusy(true);
		const result = await purchasePackage(selected);
		setBusy(false);

		if (result.ok) {
			await refresh();
			onClose();
			Alert.alert('Ads removed', 'Thank you — enjoy the app.');
			return;
		}
		// Cancelling is not a failure and must not be reported as one.
		if (result.cancelled) return;
		Alert.alert('Purchase failed', result.message);
	};

	const restore = async () => {
		setBusy(true);
		const result = await restorePurchases();
		setBusy(false);

		if (!result.ok) {
			Alert.alert('Restore failed', result.message);
			return;
		}
		if (result.restored) {
			await refresh();
			onClose();
			Alert.alert('Restored', 'Your purchase is active again.');
		} else {
			// Saying "nothing to restore" plainly is the difference between a
			// working restore and one that looks broken.
			Alert.alert(
				'Nothing to restore',
				`No previous purchase was found on this ${STORE_NAME} account.`,
			);
		}
	};

	return (
		<Modal visible animationType='slide' transparent onRequestClose={onClose}>
			<View style={styles.backdrop}>
				<View style={styles.card}>
					<ScrollView
						contentContainerStyle={styles.body}
						keyboardShouldPersistTaps='handled'>
						<TouchableOpacity
							onPress={onClose}
							hitSlop={12}
							style={styles.close}>
							<MaterialIcons name='close' size={24} color={COLORS.textDim} />
						</TouchableOpacity>

						<LinearGradient
							colors={[COLORS.primaryContainer, COLORS.secondary]}
							start={{ x: 0, y: 0 }}
							end={{ x: 1, y: 1 }}
							style={styles.badge}>
							<MaterialIcons name='block' size={30} color='#fff' />
						</LinearGradient>

						<Text style={styles.title}>Remove ads</Text>
						<Text style={styles.subtitle}>
							Support the app and browse without interruptions.
						</Text>

						<View style={styles.benefits}>
							{BENEFITS.map(([icon, head, sub]) => (
								<View key={head} style={styles.benefit}>
									<MaterialIcons
										name={icon}
										size={20}
										color={COLORS.tertiary}
									/>
									<View style={{ flex: 1, marginLeft: 12 }}>
										<Text style={styles.benefitHead}>{head}</Text>
										<Text style={styles.benefitSub}>{sub}</Text>
									</View>
								</View>
							))}
						</View>

						{packages.map((p) => (
							<PackageRow
								key={p.identifier}
								pkg={p}
								selected={p.identifier === selected.identifier}
								onSelect={() => setSelectedId(p.identifier)}
							/>
						))}

						<TouchableOpacity
							activeOpacity={0.9}
							disabled={busy}
							onPress={buy}
							style={[styles.cta, busy && styles.ctaBusy]}>
							{busy ? (
								<ActivityIndicator color='#fff' />
							) : (
								<Text style={styles.ctaText}>
									Continue · {selected.product.priceString}
								</Text>
							)}
						</TouchableOpacity>

						<TouchableOpacity
							disabled={busy}
							onPress={restore}
							style={styles.restore}>
							<Text style={styles.restoreText}>Restore purchases</Text>
						</TouchableOpacity>

						{/*
							3.1.2. For a subscription Apple wants the length and the
							renewal terms on the paywall itself, not only in the
							description. Rendered only when a subscription is actually
							on offer, so a lifetime-only offering does not claim to
							renew.
						*/}
						{anySubscription && (
							<Text style={styles.legal}>
								Payment is charged to your {STORE_NAME} account at
								confirmation. The subscription renews automatically unless
								cancelled at least 24 hours before the end of the current
								period, and your account is charged for renewal within 24
								hours of the end of that period. Manage or cancel it in your
								account settings.
							</Text>
						)}

						<View style={styles.links}>
							<TouchableOpacity onPress={() => Linking.openURL(TERMS_URL)}>
								<Text style={styles.link}>Terms of Use</Text>
							</TouchableOpacity>
							<Text style={styles.linkDot}>·</Text>
							<TouchableOpacity onPress={() => Linking.openURL(PRIVACY_URL)}>
								<Text style={styles.link}>Privacy Policy</Text>
							</TouchableOpacity>
						</View>
					</ScrollView>
				</View>
			</View>
		</Modal>
	);
}

const styles = StyleSheet.create({
	backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' },
	card: {
		backgroundColor: COLORS.background,
		borderTopLeftRadius: 28,
		borderTopRightRadius: 28,
		maxHeight: '92%',
		borderTopWidth: 1,
		borderColor: COLORS.surfaceHighlight,
	},
	body: { padding: 24, paddingBottom: 34, alignItems: 'center' },
	close: { alignSelf: 'flex-end', padding: 4 },
	badge: {
		width: 64,
		height: 64,
		borderRadius: 20,
		justifyContent: 'center',
		alignItems: 'center',
		marginTop: 4,
	},
	title: {
		color: COLORS.textMain,
		fontSize: 26,
		fontWeight: '900',
		marginTop: 16,
		letterSpacing: -0.4,
	},
	subtitle: {
		color: COLORS.textDim,
		fontSize: 14,
		marginTop: 6,
		textAlign: 'center',
		lineHeight: 20,
	},
	benefits: { alignSelf: 'stretch', marginTop: 24, gap: 16 },
	benefit: { flexDirection: 'row', alignItems: 'flex-start' },
	benefitHead: { color: COLORS.textMain, fontSize: 14, fontWeight: '700' },
	benefitSub: { color: COLORS.textDim, fontSize: 12, marginTop: 2, lineHeight: 17 },
	pkg: {
		alignSelf: 'stretch',
		flexDirection: 'row',
		alignItems: 'center',
		padding: 16,
		borderRadius: 16,
		borderWidth: 1.5,
		borderColor: COLORS.surfaceHighlight,
		backgroundColor: COLORS.surface,
		marginTop: 12,
	},
	pkgSelected: { borderColor: COLORS.primary },
	radio: { width: 22, height: 22, marginRight: 14, justifyContent: 'center', alignItems: 'center' },
	radioEmpty: {
		width: 20,
		height: 20,
		borderRadius: 10,
		borderWidth: 2,
		borderColor: COLORS.textDim,
	},
	radioDot: {
		width: 20,
		height: 20,
		borderRadius: 10,
		borderWidth: 6,
		borderColor: COLORS.primary,
	},
	pkgTitle: { color: COLORS.textMain, fontSize: 14, fontWeight: '700' },
	pkgPrice: { color: COLORS.textDim, fontSize: 13, marginTop: 3 },
	cta: {
		alignSelf: 'stretch',
		height: 54,
		borderRadius: 16,
		backgroundColor: COLORS.primaryContainer,
		justifyContent: 'center',
		alignItems: 'center',
		marginTop: 22,
	},
	ctaBusy: { opacity: 0.7 },
	ctaText: { color: '#fff', fontSize: 16, fontWeight: '800', letterSpacing: 0.2 },
	restore: { marginTop: 16, padding: 8 },
	restoreText: { color: COLORS.primary, fontSize: 14, fontWeight: '700' },
	legal: {
		color: COLORS.textDim,
		fontSize: 10,
		lineHeight: 15,
		marginTop: 16,
		textAlign: 'center',
	},
	links: { flexDirection: 'row', alignItems: 'center', marginTop: 16, gap: 10 },
	link: { color: COLORS.textDim, fontSize: 12, textDecorationLine: 'underline' },
	linkDot: { color: COLORS.textDim, fontSize: 12 },
});
