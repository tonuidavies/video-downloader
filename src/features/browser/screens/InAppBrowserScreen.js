import React, { useRef, useState } from 'react';
import {
	SafeAreaView,
	StyleSheet,
	View,
	ActivityIndicator,
	Alert,
} from 'react-native';

import BrowserToolbar from '../components/BrowserToolbar';
import BrowserProgressBar from '../components/BrowserProgressBar';
import BrowserWebView from '../components/BrowserWebView';
import FloatingDownloadButton from '../components/FloatingDownloadButton';
import DownloadBottomSheet from '../components/DownloadBottomSheet';

import useBrowser from '../hooks/useBrowser';
import DownloadManager from '../services/DownloadManager';

export default function InAppBrowserScreen({ url, onClose }) {
	const webViewRef = useRef(null);

	const [loading, setLoading] = useState(false);

	const [progress, setProgress] = useState(0);

	const [canGoBack, setCanGoBack] = useState(false);

	const [canGoForward, setCanGoForward] = useState(false);

	const [currentUrl, setCurrentUrl] = useState(url);

	const [showDownloads, setShowDownloads] = useState(false);

	const { media } = useBrowser();

	async function handleDownload(item) {
		try {
			await DownloadManager.download(
				item.url,

				Date.now() + '.mp4',
			);

			Alert.alert(
				'Success',

				'Download completed.',
			);
		} catch (e) {
			Alert.alert(
				'Download',

				e.message,
			);
		}
	}

	return (
		<SafeAreaView style={styles.container}>
			<BrowserToolbar
				currentUrl={currentUrl}
				canGoBack={canGoBack}
				canGoForward={canGoForward}
				onBack={() => webViewRef.current?.goBack()}
				onForward={() => webViewRef.current?.goForward()}
				onReload={() => webViewRef.current?.reload()}
				onClose={onClose}
			/>

			<BrowserProgressBar progress={progress} />

			<View style={styles.content}>
				<BrowserWebView
					ref={webViewRef}
					url={currentUrl}
					onLoading={setLoading}
					onProgress={setProgress}
					onNavigationStateChange={(state) => {
						setCanGoBack(state.canGoBack);

						setCanGoForward(state.canGoForward);

						setCurrentUrl(state.url);
					}}
				/>

				{loading && (
					<View style={styles.loadingOverlay}>
						<ActivityIndicator
							size='large'
							color='#ffffff'
						/>
					</View>
				)}
			</View>

			<FloatingDownloadButton
				onPress={() => {
					setShowDownloads(true);
				}}
			/>

			<DownloadBottomSheet
				visible={showDownloads}
				media={{
					title: media.length > 0 ? 'Detected Media' : 'Nothing detected',
				}}
				qualities={media.map((item) => ({
					label: item.type,

					extension: item.url,

					url: item.url,
				}))}
				onDownload={handleDownload}
				onClose={() => {
					setShowDownloads(false);
				}}
			/>
		</SafeAreaView>
	);
}

const styles = StyleSheet.create({
	container: {
		flex: 1,

		backgroundColor: '#0f172a',
	},

	content: {
		flex: 1,
	},

	loadingOverlay: {
		...StyleSheet.absoluteFillObject,

		justifyContent: 'center',

		alignItems: 'center',

		backgroundColor: 'rgba(0,0,0,0.15)',
	},
});
