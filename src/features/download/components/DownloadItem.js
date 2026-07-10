import React from 'react';

import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

export default function DownloadItem({ item, onDownload }) {
	return (
		<View style={styles.container}>
			<View style={styles.info}>
				<Text style={styles.title}>{item.title}</Text>

				<Text style={styles.subtitle}>{item.platform}</Text>

				<Text style={styles.type}>{item.type}</Text>
			</View>

			<TouchableOpacity
				style={styles.button}
				onPress={() => onDownload(item)}>
				<Text style={styles.buttonText}>Download</Text>
			</TouchableOpacity>
		</View>
	);
}

const styles = StyleSheet.create({
	container: {
		padding: 16,

		flexDirection: 'row',

		justifyContent: 'space-between',

		alignItems: 'center',

		borderBottomWidth: 1,

		borderBottomColor: '#eeeeee',
	},

	info: {
		flex: 1,
	},

	title: {
		fontSize: 16,

		fontWeight: '700',
	},

	subtitle: {
		marginTop: 4,

		color: '#666666',
	},

	type: {
		marginTop: 4,

		color: '#2563eb',

		fontWeight: '600',
	},

	button: {
		backgroundColor: '#2563eb',

		paddingHorizontal: 16,

		paddingVertical: 10,

		borderRadius: 8,
	},

	buttonText: {
		color: '#ffffff',

		fontWeight: '700',
	},
});
