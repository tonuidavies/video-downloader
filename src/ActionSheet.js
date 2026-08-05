// ==========================================
// Bottom action sheet.
//
// Replaces Alert.alert for item actions. Android's AlertDialog renders at most
// three buttons — positive, negative and neutral — so a four-option menu
// silently dropped one. In the library that was the Cancel button, leaving no
// way out except the hardware back gesture.
//
// A sheet also scales: adding a fifth action later costs nothing, where the
// alert would have quietly hidden two.
// ==========================================
import React, { useEffect, useRef } from 'react';
import {
	View,
	Text,
	TouchableOpacity,
	StyleSheet,
	Modal,
	Animated,
	Pressable,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';

import { COLORS } from './constants';

/**
 * @param {object}   props
 * @param {boolean}  props.visible
 * @param {string}  [props.title]
 * @param {string}  [props.subtitle]
 * @param {Array<{key:string,label:string,icon:string,destructive?:boolean,
 *                disabled?:boolean,onPress:function}>} props.actions
 * @param {function} props.onClose
 */
export default function ActionSheet({
	visible,
	title,
	subtitle,
	actions = [],
	onClose,
}) {
	const insets = useSafeAreaInsets();
	const slide = useRef(new Animated.Value(400)).current;

	useEffect(() => {
		Animated.spring(slide, {
			toValue: visible ? 0 : 400,
			friction: 10,
			tension: 70,
			useNativeDriver: true,
		}).start();
	}, [visible, slide]);

	return (
		<Modal
			visible={visible}
			transparent
			animationType='fade'
			onRequestClose={onClose}
			statusBarTranslucent>
			{/* Tapping the backdrop dismisses — the gesture people expect, and a
			    second way out beyond the explicit Cancel. */}
			<Pressable style={styles.backdrop} onPress={onClose}>
				<Animated.View
					style={[
						styles.sheet,
						// Clear of the home indicator on iPhone and the gesture bar on
						// Android, without hardcoding either.
						{ paddingBottom: Math.max(insets.bottom, 12) + 8 },
						{ transform: [{ translateY: slide }] },
					]}>
					{/* Stop taps inside the sheet from reaching the backdrop. */}
					<Pressable onPress={() => {}}>
						<View style={styles.grabber} />

						{!!title && (
							<Text style={styles.title} numberOfLines={2}>
								{title}
							</Text>
						)}
						{!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}

						{actions.map((a) => (
							<TouchableOpacity
								key={a.key}
								activeOpacity={0.75}
								disabled={a.disabled}
								onPress={() => {
									onClose();
									// Let the sheet close before the action runs, otherwise a
									// modal opened by the action fights this one for the screen.
									setTimeout(() => a.onPress(), 180);
								}}
								style={[styles.action, a.disabled && styles.actionDisabled]}>
								<MaterialIcons
									name={a.icon}
									size={21}
									color={
										a.disabled
											? COLORS.textDim
											: a.destructive
												? COLORS.danger
												: COLORS.textMain
									}
								/>
								<Text
									style={[
										styles.actionText,
										a.destructive && styles.actionTextDanger,
										a.disabled && styles.actionTextDim,
									]}>
									{a.label}
								</Text>
							</TouchableOpacity>
						))}

						{/* Always present, always last, never dropped. */}
						<TouchableOpacity
							activeOpacity={0.8}
							onPress={onClose}
							style={styles.cancel}>
							<Text style={styles.cancelText}>Cancel</Text>
						</TouchableOpacity>
					</Pressable>
				</Animated.View>
			</Pressable>
		</Modal>
	);
}

const styles = StyleSheet.create({
	backdrop: {
		flex: 1,
		backgroundColor: 'rgba(0,0,0,0.6)',
		justifyContent: 'flex-end',
	},
	sheet: {
		backgroundColor: COLORS.surface,
		borderTopLeftRadius: 26,
		borderTopRightRadius: 26,
		paddingHorizontal: 18,
		paddingTop: 10,
		borderWidth: 1,
		borderColor: COLORS.border,
	},
	grabber: {
		alignSelf: 'center',
		width: 40,
		height: 4,
		borderRadius: 2,
		backgroundColor: COLORS.surfaceHighlight,
		marginBottom: 14,
	},
	title: {
		color: COLORS.textMain,
		fontSize: 15,
		fontWeight: '800',
		marginBottom: 2,
	},
	subtitle: { color: COLORS.textDim, fontSize: 12, marginBottom: 10 },
	action: {
		flexDirection: 'row',
		alignItems: 'center',
		paddingVertical: 15,
		gap: 14,
	},
	actionDisabled: { opacity: 0.5 },
	actionText: { color: COLORS.textMain, fontSize: 15, fontWeight: '600' },
	actionTextDanger: { color: COLORS.danger },
	actionTextDim: { color: COLORS.textDim },
	cancel: {
		marginTop: 8,
		height: 50,
		borderRadius: 14,
		backgroundColor: COLORS.background,
		justifyContent: 'center',
		alignItems: 'center',
		borderWidth: 1,
		borderColor: COLORS.border,
	},
	cancelText: { color: COLORS.textMain, fontSize: 15, fontWeight: '800' },
});
