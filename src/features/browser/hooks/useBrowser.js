import { useState } from 'react';

export default function useBrowser() {
	const [url, setUrl] = useState('https://www.google.com');

	const [title, setTitle] = useState('');

	const [progress, setProgress] = useState(0);

	const [loading, setLoading] = useState(false);

	const [canGoBack, setCanGoBack] = useState(false);

	const [canGoForward, setCanGoForward] = useState(false);

	const [media, setMedia] = useState([]);

	return {
		url,

		setUrl,

		title,

		setTitle,

		progress,

		setProgress,

		loading,

		setLoading,

		canGoBack,

		setCanGoBack,

		canGoForward,

		setCanGoForward,

		media,

		setMedia,
	};
}
