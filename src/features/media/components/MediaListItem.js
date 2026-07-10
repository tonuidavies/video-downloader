import React from 'react';

import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

export default function MediaListItem({ item, onDownload }) {
	return (
		<TouchableOpacity
			style={styles.container}
			onPress={() => onDownload(item)}>
			<View style={styles.info}>
				<Text style={styles.title}>{item.platform}</Text>

				<Text style={styles.subtitle}>{item.type}</Text>
			</View>

			<Text style={styles.button}>⬇</Text>
		</TouchableOpacity>
	);
}

const styles = StyleSheet.create({
	container: {
		padding: 16,
		borderBottomWidth: 1,
		borderBottomColor: '#eee',
		flexDirection: 'row',
		justifyContent: 'space-between',
		alignItems: 'center',
	},

	info: {
		flex: 1,
	},

	title: {
		fontWeight: '700',
		fontSize: 16,
	},

	subtitle: {
		color: '#666',
		marginTop: 4,
	},

	button: {
		fontSize: 24,
	},
});
