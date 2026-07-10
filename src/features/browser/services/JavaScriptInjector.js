const JavaScriptInjector = `

(function () {

    if (window.__MEDIA_BROWSER_INSTALLED__) {
        true;
    }

    window.__MEDIA_BROWSER_INSTALLED__ = true;

    function send(type, payload) {

        window.ReactNativeWebView.postMessage(JSON.stringify({

            type,

            payload,

            timestamp: Date.now(),

        }));

    }

    function detectVideos() {

        const videos = Array.from(document.querySelectorAll("video"));

        videos.forEach(video => {

            send("VIDEO_ELEMENT", {

                src: video.currentSrc || video.src,

                poster: video.poster,

                duration: video.duration,

                currentTime: video.currentTime,

            });

        });

    }

    function detectImages() {

        const images = Array.from(document.images);

        images.forEach(image => {

            send("IMAGE_ELEMENT", {

                src: image.currentSrc || image.src,

            });

        });

    }

    function detectPerformance() {

        try {

            performance.getEntriesByType("resource")

                .forEach(entry => {

                    send("RESOURCE", {

                        url: entry.name,

                        type: entry.initiatorType,

                    });

                });

        } catch(e) {}

    }

    const originalFetch = window.fetch;

    window.fetch = async function(...args) {

        const response = await originalFetch.apply(this, args);

        try {

            send("FETCH", {

                url: args[0],

            });

        } catch(e){}

        return response;

    };

    const originalOpen = XMLHttpRequest.prototype.open;

    XMLHttpRequest.prototype.open = function(method, url) {

        send("XHR", {

            method,

            url,

        });

        return originalOpen.apply(this, arguments);

    };

    const observer = new MutationObserver(() => {

        detectVideos();

        detectImages();

    });

    observer.observe(document.documentElement, {

        childList: true,

        subtree: true,

    });

    window.addEventListener("load", () => {

        detectVideos();

        detectImages();

        detectPerformance();

    });

    setInterval(() => {

        detectVideos();

    }, 2000);

})();
true;

`;

export default JavaScriptInjector;
