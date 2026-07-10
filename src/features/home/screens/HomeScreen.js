import React, { useState } from 'react';

import {
	SafeAreaView,
	StyleSheet,
	View,
	TextInput,
	TouchableOpacity,
	Text,
} from 'react-native';

import { normalizeUrl } from '../../../shared/utils/UrlUtils';

export default function HomeScreen({ onOpenBrowser }) {
	const [text, setText] = useState('');

	function open(value) {
		onOpenBrowser(normalizeUrl(value));
	}

	return (
		<SafeAreaView style={styles.container}>
			<Text style={styles.logo}>Video Downloader</Text>

			<TextInput
				style={styles.input}
				placeholder='Search or enter URL'
				value={text}
				onChangeText={setText}
			/>

			<TouchableOpacity
				style={styles.openButton}
				onPress={() => open(text)}>
				<Text style={styles.buttonText}>Open Browser</Text>
			</TouchableOpacity>

			<View style={styles.quickRow}>
				<TouchableOpacity
					style={styles.quick}
					onPress={() => open('instagram.com')}>
					<Text>Instagram</Text>
				</TouchableOpacity>

				<TouchableOpacity
					style={styles.quick}
					onPress={() => open('tiktok.com')}>
					<Text>TikTok</Text>
				</TouchableOpacity>

				<TouchableOpacity
					style={styles.quick}
					onPress={() => open('facebook.com')}>
					<Text>Facebook</Text>
				</TouchableOpacity>
			</View>
		</SafeAreaView>
	);
}

const styles = StyleSheet.create({
	container: {
		flex: 1,

		backgroundColor: '#fff',

		justifyContent: 'center',

		padding: 20,
	},

	logo: {
		fontSize: 30,

		fontWeight: '700',

		marginBottom: 30,

		textAlign: 'center',
	},

	input: {
		height: 55,

		borderRadius: 14,

		borderWidth: 1,

		borderColor: '#ddd',

		paddingHorizontal: 16,
	},

	openButton: {
		marginTop: 15,

		height: 55,

		borderRadius: 14,

		backgroundColor: '#2563EB',

		justifyContent: 'center',

		alignItems: 'center',
	},

	buttonText: {
		color: '#fff',

		fontWeight: '700',

		fontSize: 16,
	},

	quickRow: {
		marginTop: 35,

		flexDirection: 'row',

		justifyContent: 'space-between',
	},

	quick: {
		backgroundColor: '#F3F4F6',

		paddingHorizontal: 18,

		paddingVertical: 12,

		borderRadius: 12,
	},
});
