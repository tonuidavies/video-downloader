import React from 'react';

import {
	Modal,
	View,
	Text,
	FlatList,
	TouchableOpacity,
	StyleSheet,
} from 'react-native';

import DownloadItem from './DownloadItem';

export default function DownloadSheet({ visible, media, onDownload, onClose }) {
	return (
		<Modal
			visible={visible}
			transparent
			animationType='slide'
			onRequestClose={onClose}>
			<View style={styles.overlay}>
				<View style={styles.sheet}>
					<View style={styles.handle} />

					<Text style={styles.title}>Downloads</Text>

					{media.length === 0 ? (
						<View style={styles.empty}>
							<Text style={styles.emptyText}>No media detected</Text>
						</View>
					) : (
						<FlatList
							data={media}
							keyExtractor={(item) => item.id.toString()}
							renderItem={({ item }) => (
								<DownloadItem
									item={item}
									onDownload={onDownload}
								/>
							)}
						/>
					)}

					<TouchableOpacity
						style={styles.closeButton}
						onPress={onClose}>
						<Text style={styles.closeText}>Close</Text>
					</TouchableOpacity>
				</View>
			</View>
		</Modal>
	);
}

const styles = StyleSheet.create({
	overlay: {
		flex: 1,
		backgroundColor: 'rgba(0,0,0,0.4)',
		justifyContent: 'flex-end',
	},

	sheet: {
		backgroundColor: '#fff',
		borderTopLeftRadius: 24,
		borderTopRightRadius: 24,
		maxHeight: '80%',
		paddingBottom: 20,
	},

	handle: {
		width: 50,
		height: 5,
		borderRadius: 3,
		backgroundColor: '#d1d5db',
		alignSelf: 'center',
		marginTop: 10,
		marginBottom: 16,
	},

	title: {
		fontSize: 22,
		fontWeight: '700',
		marginHorizontal: 20,
		marginBottom: 12,
	},

	empty: {
		padding: 40,
		alignItems: 'center',
	},

	emptyText: {
		color: '#666',
	},

	closeButton: {
		marginHorizontal: 20,
		marginTop: 16,
		paddingVertical: 14,
		borderRadius: 10,
		backgroundColor: '#2563eb',
		alignItems: 'center',
	},

	closeText: {
		color: '#fff',
		fontWeight: '700',
	},
});
