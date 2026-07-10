import React from 'react';
import {
	Modal,
	View,
	Text,
	FlatList,
	TouchableOpacity,
	StyleSheet,
} from 'react-native';

export default function DeveloperPanel({
	visible,

	events,

	onClose,
}) {
	return (
		<Modal
			visible={visible}
			animationType='slide'>
			<View style={styles.container}>
				<View style={styles.header}>
					<Text style={styles.title}>Browser Developer</Text>

					<TouchableOpacity onPress={onClose}>
						<Text style={styles.close}>Close</Text>
					</TouchableOpacity>
				</View>

				<FlatList
					data={events}
					keyExtractor={(item, index) => index.toString()}
					renderItem={({ item }) => (
						<View style={styles.card}>
							<Text style={styles.type}>{item.type}</Text>

							<Text style={styles.url}>
								{item.media?.url || item.raw?.payload?.url || ''}
							</Text>
						</View>
					)}
				/>
			</View>
		</Modal>
	);
}

const styles = StyleSheet.create({
	container: {
		flex: 1,

		backgroundColor: '#111827',
	},

	header: {
		height: 60,

		paddingHorizontal: 20,

		flexDirection: 'row',

		justifyContent: 'space-between',

		alignItems: 'center',
	},

	title: {
		color: '#fff',

		fontSize: 22,

		fontWeight: '700',
	},

	close: {
		color: '#3b82f6',

		fontWeight: '700',
	},

	card: {
		padding: 15,

		borderBottomWidth: 1,

		borderBottomColor: '#222',
	},

	type: {
		color: '#10b981',

		fontWeight: '700',

		marginBottom: 6,
	},

	url: {
		color: '#fff',

		fontSize: 12,
	},
});
