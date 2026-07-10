class MediaNormalizer {
	normalize(url) {
		if (!url) {
			return url;
		}

		try {
			/*
			 * Blob URLs cannot be normalized.
			 */
			if (url.startsWith('blob:')) {
				return url;
			}

			const parsed = new URL(url);

			/*
			 * Remove HTTP range requests.
			 */
			parsed.searchParams.delete('bytestart');
			parsed.searchParams.delete('byteend');

			/*
			 * Remove empty parameters.
			 */
			const remove = [];

			parsed.searchParams.forEach((value, key) => {
				if (value === '') {
					remove.push(key);
				}
			});

			remove.forEach((key) => {
				parsed.searchParams.delete(key);
			});

			return parsed.toString();
		} catch (e) {
			return url;
		}
	}

	id(url) {
		return this.normalize(url);
	}
}

export default new MediaNormalizer();
