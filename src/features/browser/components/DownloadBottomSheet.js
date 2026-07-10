import React from 'react';
import {
	Modal,
	View,
	Text,
	TouchableOpacity,
	StyleSheet,
	ScrollView,
} from 'react-native';

export default function DownloadBottomSheet({
	visible,

	media = null,

	qualities = [],

	onDownload,

	onClose,
}) {
	return (
		<Modal
			animationType='slide'
			transparent
			visible={visible}
			onRequestClose={onClose}>
			<View style={styles.overlay}>
				<View style={styles.sheet}>
					<View style={styles.handle} />

					<Text style={styles.title}>Download</Text>

					<Text
						numberOfLines={2}
						style={styles.videoTitle}>
						{media?.title || 'No media detected'}
					</Text>

					<ScrollView
						style={styles.list}
						showsVerticalScrollIndicator={false}>
						{qualities.length === 0 ? (
							<Text style={styles.empty}>No media detected yet</Text>
						) : (
							qualities.map((item, index) => (
								<TouchableOpacity
									key={index}
									style={styles.item}
									onPress={() => onDownload(item)}>
									<View>
										<Text style={styles.label}>{item.label}</Text>

										<Text style={styles.subLabel}>{item.extension}</Text>
									</View>

									<Text style={styles.arrow}>⬇</Text>
								</TouchableOpacity>
							))
						)}
					</ScrollView>

					<TouchableOpacity
						style={styles.cancel}
						onPress={onClose}>
						<Text style={styles.cancelText}>Close</Text>
					</TouchableOpacity>
				</View>
			</View>
		</Modal>
	);
}

const styles = StyleSheet.create({
	overlay: {
		flex: 1,

		justifyContent: 'flex-end',

		backgroundColor: 'rgba(0,0,0,0.45)',
	},

	sheet: {
		backgroundColor: '#111827',

		borderTopLeftRadius: 28,

		borderTopRightRadius: 28,

		padding: 20,

		maxHeight: '70%',
	},

	handle: {
		width: 60,

		height: 5,

		borderRadius: 5,

		alignSelf: 'center',

		backgroundColor: '#555',

		marginBottom: 20,
	},

	title: {
		color: '#fff',

		fontSize: 24,

		fontWeight: '700',

		marginBottom: 8,
	},

	videoTitle: {
		color: '#9ca3af',

		marginBottom: 20,
	},

	list: {
		maxHeight: 300,
	},

	item: {
		flexDirection: 'row',

		justifyContent: 'space-between',

		alignItems: 'center',

		backgroundColor: '#1f2937',

		borderRadius: 16,

		padding: 18,

		marginBottom: 12,
	},

	label: {
		color: '#fff',

		fontWeight: '700',

		fontSize: 16,
	},

	subLabel: {
		color: '#9ca3af',

		marginTop: 5,
	},

	arrow: {
		fontSize: 24,

		color: '#3b82f6',
	},

	empty: {
		color: '#888',

		textAlign: 'center',

		marginVertical: 40,
	},

	cancel: {
		height: 54,

		justifyContent: 'center',

		alignItems: 'center',

		backgroundColor: '#2563eb',

		borderRadius: 16,

		marginTop: 20,
	},

	cancelText: {
		color: '#fff',

		fontWeight: '700',

		fontSize: 16,
	},
});
