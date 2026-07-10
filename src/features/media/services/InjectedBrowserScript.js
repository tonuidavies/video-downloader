const InjectedBrowserScript = `
(function () {

    if (window.__VIDEO_DOWNLOADER_INSTALLED__) {
        return;
    }

    window.__VIDEO_DOWNLOADER_INSTALLED__ = true;

    const sent = new Set();

    function send(type, payload) {

        try {

            const key = type + JSON.stringify(payload);

            if (sent.has(key)) {
                return;
            }

            sent.add(key);

            window.ReactNativeWebView.postMessage(
                JSON.stringify({
                    type,
                    payload
                })
            );

        } catch (e) {}

    }

    /*
     * ----------------------------------------
     * Fetch Observer
     * ----------------------------------------
     */

    const originalFetch = window.fetch;

    window.fetch = function () {

        try {

            const request = arguments[0];

            let url = "";

            if (typeof request === "string") {
                url = request;
            } else if (request && request.url) {
                url = request.url;
            }

            if (url) {
                send("FETCH", {
                    url
                });
            }

        } catch (e) {}

        return originalFetch.apply(this, arguments);

    };

    /*
     * ----------------------------------------
     * XMLHttpRequest Observer
     * ----------------------------------------
     */

    const originalOpen = XMLHttpRequest.prototype.open;

    XMLHttpRequest.prototype.open = function(method, url) {

        try {

            send("XHR", {
                method,
                url
            });

        } catch (e) {}

        return originalOpen.apply(this, arguments);

    };

    /*
     * ----------------------------------------
     * Video Inspector
     * ----------------------------------------
     */

    function inspectVideo(video) {

        try {

            if (video.src) {

                send("VIDEO_SRC", {
                    url: video.src
                });

            }

            if (video.currentSrc) {

                send("VIDEO_CURRENT_SRC", {
                    url: video.currentSrc
                });

            }

            if (video.poster) {

                send("VIDEO_POSTER", {
                    url: video.poster
                });

            }

        } catch(e){}

    }

    function inspectVideos() {

        document
            .querySelectorAll("video")
            .forEach(inspectVideo);

    }

    /*
     * ----------------------------------------
     * Mutation Observer
     * ----------------------------------------
     */

    const mutationObserver =
        new MutationObserver(function(){

            inspectVideos();

        });

    mutationObserver.observe(

        document.documentElement,

        {
            childList:true,
            subtree:true
        }

    );

    /*
     * ----------------------------------------
     * Resource Timing
     * ----------------------------------------
     */

    function inspectResources() {

        try {

            performance
                .getEntriesByType("resource")
                .forEach(function(resource){

                    send("RESOURCE",{

                        url: resource.name,

                        initiator: resource.initiatorType

                    });

                });

        } catch(e){}

    }

    /*
     * ----------------------------------------
     * createObjectURL()
     * ----------------------------------------
     */

    if (window.URL && URL.createObjectURL) {

        const originalCreateObjectURL =
            URL.createObjectURL;

        URL.createObjectURL = function(blob){

            const blobUrl =
                originalCreateObjectURL.call(this, blob);

            send("BLOB_CREATED",{

                url: blobUrl

            });

            return blobUrl;

        };

    }

    /*
     * ----------------------------------------
     * MediaSource
     * ----------------------------------------
     */

    if (window.MediaSource &&
        window.SourceBuffer &&
        SourceBuffer.prototype.appendBuffer) {

        const append =
            SourceBuffer.prototype.appendBuffer;

        SourceBuffer.prototype.appendBuffer =
            function(buffer){

                send("SOURCE_BUFFER",{

                    size: buffer.byteLength

                });

                return append.apply(this, arguments);

            };

    }

    /*
     * ----------------------------------------
     * Performance Observer
     * ----------------------------------------
     */

    if (window.PerformanceObserver) {

        try {

            const observer =
                new PerformanceObserver(function(list){

                    list.getEntries().forEach(function(entry){

                        if (entry.name) {

                            send("PERFORMANCE",{

                                url: entry.name,

                                initiator: entry.initiatorType

                            });

                        }

                    });

                });

            observer.observe({

                entryTypes:["resource"]

            });

        } catch(e){}

    }

    /*
     * ----------------------------------------
     * Initial Scan
     * ----------------------------------------
     */

    inspectVideos();

    inspectResources();

    setInterval(function(){

        inspectVideos();

        inspectResources();

    },1000);

})();
true;
`;

export default InjectedBrowserScript;
