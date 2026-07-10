import { useEffect, useState } from 'react';

import MediaRepository from '../store/MediaRepository';

export default function useMediaRepository() {
	const [media, setMedia] = useState(MediaRepository.getItems());

	useEffect(() => {
		return MediaRepository.subscribe(setMedia);
	}, []);

	return media;
}
