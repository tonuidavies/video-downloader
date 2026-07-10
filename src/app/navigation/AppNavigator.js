import React, { useState } from 'react';

import HomeScreen from '../../features/home/screens/HomeScreen';
import BrowserScreen from '../../features/browser/screens/BrowserScreen';

export default function AppNavigator() {
	const [browserUrl, setBrowserUrl] = useState(null);

	if (browserUrl) {
		return (
			<BrowserScreen
				url={browserUrl}
				onClose={() => setBrowserUrl(null)}
			/>
		);
	}

	return <HomeScreen onOpenBrowser={(url) => setBrowserUrl(url)} />;
}
