import { useEffect, useState } from 'react';

import MediaRepository from '../store/MediaRepository';

export default function useMediaRepository() {
	const [media, setMedia] = useState(MediaRepository.getAll());

	useEffect(() => {
		return MediaRepository.subscribe(setMedia);
	}, []);

	return media;
}
