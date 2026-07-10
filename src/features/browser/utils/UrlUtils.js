export function normalizeUrl(text) {
	if (!text) return 'https://www.google.com';

	const trimmed = text.trim();

	if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
		return trimmed;
	}

	if (trimmed.includes('.') && !trimmed.includes(' ')) {
		return 'https://' + trimmed;
	}

	return 'https://www.google.com/search?q=' + encodeURIComponent(trimmed);
}
