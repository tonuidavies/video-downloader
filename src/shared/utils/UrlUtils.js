export function normalizeUrl(text) {
	if (!text || text.trim() === '') {
		return 'https://www.google.com';
	}

	const value = text.trim();

	if (value.startsWith('http://') || value.startsWith('https://')) {
		return value;
	}

	if (value.includes('.') && !value.includes(' ')) {
		return 'https://' + value;
	}

	return 'https://www.google.com/search?q=' + encodeURIComponent(value);
}
