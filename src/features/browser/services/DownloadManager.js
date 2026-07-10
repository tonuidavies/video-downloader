import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library';

class DownloadManager {
	async download(url, filename) {
		console.log('==============================');
		console.log('DOWNLOAD MANAGER');
		console.log(url);
		console.log(filename);
		console.log('==============================');

		const permission = await MediaLibrary.requestPermissionsAsync();

		console.log(permission);

		if (!permission.granted) {
			throw new Error('Permission denied');
		}

		const fileUri = FileSystem.cacheDirectory + filename;

		console.log(fileUri);

		const result = await FileSystem.downloadAsync(url, fileUri);

		console.log(result);

		const asset = await MediaLibrary.createAssetAsync(result.uri);

		console.log(asset);

		await MediaLibrary.createAlbumAsync('Video Downloader', asset, false);

		console.log('DOWNLOAD COMPLETE');

		return asset;
	}
}

export default new DownloadManager();
