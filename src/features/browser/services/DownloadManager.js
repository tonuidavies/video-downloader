import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';

class DownloadManager {
	async download(url, filename) {
		const permission = await MediaLibrary.requestPermissionsAsync();

		if (!permission.granted) {
			throw new Error('Permission denied');
		}

		const destination = FileSystem.documentDirectory + filename;

		const result = await FileSystem.downloadAsync(url, destination);

		const asset = await MediaLibrary.createAssetAsync(result.uri);

		await MediaLibrary.createAlbumAsync(
			'Video Downloader',

			asset,

			false,
		);

		return asset;
	}
}

export default new DownloadManager();
