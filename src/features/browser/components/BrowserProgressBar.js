import React from 'react';
import { View, StyleSheet } from 'react-native';

export default function BrowserProgressBar({ progress = 1 }) {
	if (progress >= 1) {
		return null;
	}

	return (
		<View style={styles.track}>
			<View
				style={[
					styles.bar,
					{
						width: `${progress * 100}%`,
					},
				]}
			/>
		</View>
	);
}

const styles = StyleSheet.create({
	track: {
		height: 3,
		backgroundColor: '#E5E7EB',
	},

	bar: {
		height: 3,
		backgroundColor: '#2563EB',
	},
});
