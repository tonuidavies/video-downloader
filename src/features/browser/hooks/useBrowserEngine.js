import { useEffect, useState } from 'react';

import BrowserEngine from '../engine/BrowserEngine';

export default function useBrowserEngine() {
	const [state, setState] = useState(BrowserEngine.state);

	useEffect(() => {
		return BrowserEngine.subscribe(setState);
	}, []);

	return {
		state,

		engine: BrowserEngine,
	};
}
