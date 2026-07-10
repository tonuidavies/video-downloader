import { useEffect, useState } from 'react';
import BrowserBridge from '../services/BrowserBridge';

export default function useDeveloper() {
	const [events, setEvents] = useState([]);

	useEffect(() => {
		const unsubscribe = BrowserBridge.subscribe((event) => {
			setEvents((previous) => {
				const next = [event, ...previous];

				return next.slice(0, 300);
			});
		});

		return unsubscribe;
	}, []);

	return {
		events,
	};
}
