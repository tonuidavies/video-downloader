import React, { useRef, useState } from 'react';
import { SafeAreaView, StyleSheet, View } from 'react-native';

import BrowserToolbar from '../components/BrowserToolbar';
import BrowserProgressBar from '../components/BrowserProgressBar';
import BrowserWebView from '../components/BrowserWebView';
import FloatingDownloadButton from '../components/FloatingDownloadButton';

import { normalizeUrl } from '../../../shared/utils/UrlUtils';

const HOME_URL = 'https://www.google.com';

export default function BrowserScreen({ url, onClose }) {
	const webViewRef = useRef(null);

	const [currentUrl, setCurrentUrl] = useState(url);

	const [addressBar, setAddressBar] = useState(url);

	const [progress, setProgress] = useState(1);

	const [canGoBack, setCanGoBack] = useState(false);

	const [canGoForward, setCanGoForward] = useState(false);

	function navigate() {
		const next = normalizeUrl(addressBar);

		setCurrentUrl(next);

		setAddressBar(next);
	}

	function goHome() {
		setCurrentUrl(HOME_URL);

		setAddressBar(HOME_URL);
	}

	return (
		<SafeAreaView style={styles.container}>
			<BrowserToolbar
				url={addressBar}
				onChangeUrl={setAddressBar}
				onSubmit={navigate}
				onBack={() => {
					if (canGoBack) {
						webViewRef.current?.goBack();
					} else {
						onClose();
					}
				}}
				onForward={() => {
					if (canGoForward) {
						webViewRef.current?.goForward();
					}
				}}
				onReload={() => {
					webViewRef.current?.reload();
				}}
				onHome={goHome}
				canGoBack={canGoBack}
				canGoForward={canGoForward}
			/>

			<BrowserProgressBar progress={progress} />

			<View style={styles.content}>
				<BrowserWebView
					ref={webViewRef}
					url={currentUrl}
					onProgress={setProgress}
					onNavigationStateChange={(state) => {
						setCanGoBack(state.canGoBack);
						setCanGoForward(state.canGoForward);
						setAddressBar(state.url);
						setCurrentUrl(state.url);
					}}
				/>
			</View>

			<FloatingDownloadButton
				count={0}
				onPress={() => {}}
			/>
		</SafeAreaView>
	);
}

const styles = StyleSheet.create({
	container: {
		flex: 1,
		backgroundColor: '#FFFFFF',
	},

	content: {
		flex: 1,
	},
});
