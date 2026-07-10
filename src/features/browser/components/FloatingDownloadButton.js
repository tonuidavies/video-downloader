import React from 'react';

import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

export default function FloatingDownloadButton({ count = 0, onPress }) {
	return (
		<TouchableOpacity
			activeOpacity={0.9}
			style={styles.container}
			onPress={onPress}>
			<Text style={styles.icon}>⬇</Text>

			{count > 0 && (
				<View style={styles.badge}>
					<Text style={styles.badgeText}>{count}</Text>
				</View>
			)}
		</TouchableOpacity>
	);
}

const styles = StyleSheet.create({
	container: {
		position: 'absolute',

		right: 20,

		bottom: 30,

		width: 64,

		height: 64,

		borderRadius: 32,

		backgroundColor: '#2563eb',

		justifyContent: 'center',

		alignItems: 'center',

		elevation: 8,

		shadowColor: '#000',

		shadowOffset: {
			width: 0,
			height: 6,
		},

		shadowOpacity: 0.3,

		shadowRadius: 8,
	},

	icon: {
		fontSize: 28,

		color: '#fff',

		fontWeight: '700',
	},

	badge: {
		position: 'absolute',

		top: -4,

		right: -4,

		width: 24,

		height: 24,

		borderRadius: 12,

		backgroundColor: '#ef4444',

		justifyContent: 'center',

		alignItems: 'center',
	},

	badgeText: {
		color: '#fff',

		fontWeight: '700',

		fontSize: 12,
	},
});
