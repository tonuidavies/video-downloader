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
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { PrivacyLink } from './PrivacyPolicy';
import {
	COLORS,
	DISCLAIMER,
	DEFAULT_HOST,
	DOWNLOAD_CONNECTIONS,
} from './constants';

const CONNECTION_CHOICES = [1, 2, 4, 6, 8];

export default function SettingsSheet({
	visible,
	host,
	connections,
	onClose,
	onSave,
}) {
	const [draftHost, setDraftHost] = useState(host);
	const [draftConns, setDraftConns] = useState(connections || DOWNLOAD_CONNECTIONS);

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
					<Text style={styles.aboutTitle}>About & Legal</Text>
					<Text style={styles.about}>{DISCLAIMER}</Text>
					<PrivacyLink style={styles.link} />
				</ScrollView>
			</View>
		</Modal>
	);
}

const styles = StyleSheet.create({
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
	link: {
		color: COLORS.tertiary,
		fontSize: 13,
		fontWeight: '700',
		marginTop: 14,
		textDecorationLine: 'underline',
	},
});
