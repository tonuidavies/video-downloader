const MediaInterceptor = `

(function () {

    if (window.__VIDEO_DOWNLOADER_INSTALLED__) {
        return;
    }

    window.__VIDEO_DOWNLOADER_INSTALLED__ = true;

    const seen = new Set();

    function looksLikeMedia(url) {

        if (!url) return false;

        url = String(url).toLowerCase();

        return (

            url.includes(".mp4") ||

            url.includes(".m3u8") ||

            url.includes(".mpd") ||

            url.includes("videoplayback") ||

            url.includes("cdninstagram") ||

            url.includes("fbcdn") ||

            url.includes("scontent") ||

            url.includes("video") ||

            url.includes("dash") ||

            url.startsWith("blob:")

        );

    }

    function emit(type, url) {

        if (!url) return;

        url = String(url);

        if (seen.has(url)) return;

        seen.add(url);

        window.ReactNativeWebView.postMessage(

            JSON.stringify({

                type,

                payload: {

                    url,

                },

            })

        );

    }

    // ----------------------------------------------------
    // fetch()
    // ----------------------------------------------------

    const originalFetch = window.fetch;

    window.fetch = function () {

        try {

            const request = arguments[0];

            const url = typeof request === "string"
                ? request
                : request.url;

            if (looksLikeMedia(url)) {

                emit("NETWORK_URL", url);

            }

        } catch (e) {}

        return originalFetch.apply(this, arguments);

    };

    // ----------------------------------------------------
    // XMLHttpRequest
    // ----------------------------------------------------

    const originalOpen = XMLHttpRequest.prototype.open;

    XMLHttpRequest.prototype.open = function (

        method,

        url

    ) {

        try {

            if (looksLikeMedia(url)) {

                emit("NETWORK_URL", url);

            }

        } catch (e) {}

        return originalOpen.apply(this, arguments);

    };

    // ----------------------------------------------------
    // HTML Video
    // ----------------------------------------------------

    const originalVideoSrc = Object.getOwnPropertyDescriptor(

        HTMLMediaElement.prototype,

        "src"

    );

    if (originalVideoSrc && originalVideoSrc.set) {

        Object.defineProperty(

            HTMLMediaElement.prototype,

            "src",

            {

                set(value) {

                    if (looksLikeMedia(value)) {

                        emit("VIDEO_SRC", value);

                    }

                    originalVideoSrc.set.call(this, value);

                },

                get: originalVideoSrc.get,

            }

        );

    }

    // ----------------------------------------------------
    // createObjectURL()
    // ----------------------------------------------------

    const originalCreateObjectURL = URL.createObjectURL;

    URL.createObjectURL = function () {

        const blobUrl = originalCreateObjectURL.apply(

            this,

            arguments

        );

        emit("BLOB_URL", blobUrl);

        return blobUrl;

    };

    // ----------------------------------------------------
    // Existing video tags
    // ----------------------------------------------------

    window.addEventListener(

        "load",

        function () {

            document

                .querySelectorAll("video")

                .forEach(function (video) {

                    if (

                        video.currentSrc &&

                        looksLikeMedia(video.currentSrc)

                    ) {

                        emit(

                            "VIDEO_ELEMENT",

                            video.currentSrc

                        );

                    }

                });

        },

        {

            once: true,

        }

    );

})();
true;

`;

export default MediaInterceptor;
