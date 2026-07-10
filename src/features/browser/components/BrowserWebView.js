import React, { forwardRef } from 'react';

import { Linking } from 'react-native';

import { WebView } from 'react-native-webview';

const BrowserWebView = forwardRef(
	({ url, onProgress, onNavigationStateChange }, ref) => {
		function shouldStart(request) {
			const uri = request.url;

			console.log('NAVIGATION:', uri);

			if (uri.startsWith('http://') || uri.startsWith('https://')) {
				return true;
			}

			if (uri.startsWith('about:') || uri.startsWith('javascript:')) {
				return true;
			}

			console.log('Blocked Scheme:', uri);

			// Future:
			// intent://
			// snssdk://
			// instagram://

			return false;
		}

		return (
			<WebView
				ref={ref}
				source={{
					uri: url,
				}}
				originWhitelist={['*']}
				javaScriptEnabled
				domStorageEnabled
				sharedCookiesEnabled
				thirdPartyCookiesEnabled
				allowsInlineMediaPlayback
				mediaPlaybackRequiresUserAction={false}
				setSupportMultipleWindows={false}
				startInLoadingState
				onShouldStartLoadWithRequest={shouldStart}
				onLoadProgress={({ nativeEvent }) => {
					onProgress?.(nativeEvent.progress);
				}}
				onNavigationStateChange={(state) => {
					onNavigationStateChange?.(state);
				}}
				onError={({ nativeEvent }) => {
					console.log('WEBVIEW ERROR');
					console.log(nativeEvent);
				}}
			/>
		);
	},
);

export default BrowserWebView;
