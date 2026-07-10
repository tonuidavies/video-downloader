const InjectedBrowserScript = `
(function () {

    function send(type, payload) {
        try {
            window.ReactNativeWebView.postMessage(
                JSON.stringify({
                    type: type,
                    payload: payload
                })
            );
        } catch (e) {}
    }

    /*
     * ----------------------------------
     * Fetch Observer
     * ----------------------------------
     */

    const originalFetch = window.fetch;

    window.fetch = function () {

        const url = arguments[0];

        if (typeof url === 'string') {

            send('FETCH', {
                url: url
            });

        }

        return originalFetch.apply(this, arguments);

    };

    /*
     * ----------------------------------
     * XMLHttpRequest Observer
     * ----------------------------------
     */

    const open = XMLHttpRequest.prototype.open;

    XMLHttpRequest.prototype.open = function (method, url) {

        send('XHR', {
            method: method,
            url: url
        });

        return open.apply(this, arguments);

    };

    /*
     * ----------------------------------
     * Video Observer
     * ----------------------------------
     */

    function scanVideos() {

        document
            .querySelectorAll('video')
            .forEach(video => {

                if (video.src) {

                    send('VIDEO', {
                        url: video.src
                    });

                }

            });

    }

    setInterval(scanVideos, 1000);

})();
true;
`;

export default InjectedBrowserScript;
