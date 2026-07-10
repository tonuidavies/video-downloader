import React from 'react';
import { TouchableOpacity, Text, StyleSheet } from 'react-native';

export default function FloatingDownloadButton({ onPress }) {
	return (
		<TouchableOpacity
			activeOpacity={0.9}
			style={styles.container}
			onPress={onPress}>
			<Text style={styles.icon}>⬇</Text>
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

		color: '#ffffff',

		fontWeight: '700',
	},
});
