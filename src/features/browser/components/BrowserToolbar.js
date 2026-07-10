import React from 'react';
import {
	View,
	TextInput,
	TouchableOpacity,
	Text,
	StyleSheet,
} from 'react-native';

export default function BrowserToolbar({
	url,
	onChangeUrl,
	onSubmit,
	onBack,
	onForward,
	onReload,
	onHome,
	canGoBack = false,
	canGoForward = false,
}) {
	return (
		<View style={styles.container}>
			{/* Navigation Buttons */}

			<TouchableOpacity
				style={[styles.iconButton, !canGoBack && styles.disabledButton]}
				disabled={!canGoBack}
				onPress={onBack}>
				<Text style={[styles.icon, !canGoBack && styles.disabledIcon]}>←</Text>
			</TouchableOpacity>

			<TouchableOpacity
				style={[styles.iconButton, !canGoForward && styles.disabledButton]}
				disabled={!canGoForward}
				onPress={onForward}>
				<Text style={[styles.icon, !canGoForward && styles.disabledIcon]}>
					→
				</Text>
			</TouchableOpacity>

			{/* Home */}

			<TouchableOpacity
				style={styles.iconButton}
				onPress={onHome}>
				<Text style={styles.icon}>⌂</Text>
			</TouchableOpacity>

			{/* Refresh */}

			<TouchableOpacity
				style={styles.iconButton}
				onPress={onReload}>
				<Text style={styles.icon}>↻</Text>
			</TouchableOpacity>

			{/* Address Bar */}

			<TextInput
				style={styles.addressBar}
				value={url}
				onChangeText={onChangeUrl}
				placeholder='Search Google or enter website'
				placeholderTextColor='#9CA3AF'
				autoCapitalize='none'
				autoCorrect={false}
				autoComplete='off'
				returnKeyType='go'
				clearButtonMode='while-editing'
				onSubmitEditing={onSubmit}
			/>
		</View>
	);
}

const styles = StyleSheet.create({
	container: {
		height: 60,
		flexDirection: 'row',
		alignItems: 'center',
		paddingHorizontal: 8,
		backgroundColor: '#FFFFFF',
		borderBottomWidth: 1,
		borderBottomColor: '#E5E7EB',
	},

	iconButton: {
		width: 36,
		height: 36,
		borderRadius: 18,
		justifyContent: 'center',
		alignItems: 'center',
		marginRight: 2,
	},

	icon: {
		fontSize: 20,
		fontWeight: '600',
		color: '#111827',
	},

	addressBar: {
		flex: 1,
		height: 42,
		marginLeft: 6,
		paddingHorizontal: 16,
		borderRadius: 21,
		backgroundColor: '#F3F4F6',
		fontSize: 15,
		color: '#111827',
	},

	disabledButton: {
		opacity: 0.35,
	},

	disabledIcon: {
		color: '#9CA3AF',
	},
});
