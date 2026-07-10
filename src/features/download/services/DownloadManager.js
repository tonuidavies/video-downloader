import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';

class DownloadManager {
	async download(url, filename) {
		console.log('DOWNLOAD START');

		console.log(url);

		const permission = await MediaLibrary.requestPermissionsAsync();

		if (!permission.granted) {
			throw new Error('Media permission denied.');
		}

		const fileUri = FileSystem.cacheDirectory + filename;

		const result = await FileSystem.downloadAsync(url, fileUri);

		const asset = await MediaLibrary.createAssetAsync(result.uri);

		await MediaLibrary.createAlbumAsync('Video Downloader', asset, false);

		console.log('DOWNLOAD COMPLETE');

		return asset;
	}
}

export default new DownloadManager();
