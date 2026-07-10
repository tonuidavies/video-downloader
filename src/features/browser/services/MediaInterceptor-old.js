const MediaInterceptor = `

(function () {

    if (window.__MEDIA_INTERCEPTOR__) {
        true;
    }

    window.__MEDIA_INTERCEPTOR__ = true;

    function emit(type, payload) {

        window.ReactNativeWebView.postMessage(JSON.stringify({

            type,

            payload,

            timestamp: Date.now()

        }));

    }

    function inspect(url) {

        if (!url) return;

        emit("NETWORK_URL", {

            url: String(url)

        });

    }

    // -----------------------------
    // fetch()
    // -----------------------------

    const originalFetch = window.fetch;

    window.fetch = async function () {

        try {

            inspect(arguments[0]);

        } catch(e){}

        return originalFetch.apply(this, arguments);

    };

    // -----------------------------
    // XHR
    // -----------------------------

    const originalOpen = XMLHttpRequest.prototype.open;

    XMLHttpRequest.prototype.open = function(method,url){

        inspect(url);

        return originalOpen.apply(this,arguments);

    };

    // -----------------------------
    // Performance API
    // -----------------------------

    function inspectPerformance(){

        try{

            performance.getEntriesByType("resource").forEach(function(item){

                inspect(item.name);

            });

        }catch(e){}

    }

    setInterval(inspectPerformance,3000);

    // -----------------------------
    // Video Elements
    // -----------------------------

    function inspectVideos(){

        document.querySelectorAll("video").forEach(function(video){

            emit("VIDEO_ELEMENT",{

                src:video.currentSrc || video.src,

                poster:video.poster,

                duration:video.duration

            });

        });

    }

    setInterval(inspectVideos,1500);

})();
true;

`;

export default MediaInterceptor;
