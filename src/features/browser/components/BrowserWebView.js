import React, { forwardRef } from 'react';
import { WebView } from 'react-native-webview';

import InjectedBrowserScript from '../../media/services/InjectedBrowserScript';

const BrowserWebView = forwardRef(
	({ url, onProgress, onNavigationStateChange, onBrowserEvent }, ref) => {
		function shouldStart(request) {
			const uri = request.url || '';

			console.log('NAVIGATION:', uri);

			// Normal web navigation
			if (uri.startsWith('http://') || uri.startsWith('https://')) {
				return true;
			}

			// Internal browser URLs
			if (uri.startsWith('about:') || uri.startsWith('javascript:')) {
				return true;
			}

			// Block native app schemes
			console.log('Blocked Scheme:', uri);

			return false;
		}

		return (
			<WebView
				ref={ref}
				source={{ uri: url }}
				originWhitelist={['*']}
				javaScriptEnabled
				domStorageEnabled
				sharedCookiesEnabled
				thirdPartyCookiesEnabled
				allowsInlineMediaPlayback
				mediaPlaybackRequiresUserAction={false}
				setSupportMultipleWindows={false}
				startInLoadingState
				injectedJavaScript={InjectedBrowserScript}
				onShouldStartLoadWithRequest={shouldStart}
				onLoadProgress={({ nativeEvent }) => {
					onProgress?.(nativeEvent.progress);
				}}
				onNavigationStateChange={(state) => {
					onNavigationStateChange?.(state);
				}}
				onMessage={({ nativeEvent }) => {
					try {
						const event = JSON.parse(nativeEvent.data);

						console.log('BROWSER EVENT:', event.type, event.payload);

						onBrowserEvent?.(event);
					} catch (e) {
						console.log('RAW MESSAGE:', nativeEvent.data);
					}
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
