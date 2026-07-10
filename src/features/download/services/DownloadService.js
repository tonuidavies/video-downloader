import DownloadManager from '../../browser/services/DownloadManager';

class DownloadService {
	async download(item) {
		return DownloadManager.download(
			item.url,

			Date.now() + '.mp4',
		);
	}
}

export default new DownloadService();
