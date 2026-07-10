export default `
(function () {

    function emit(url, type) {

        window.ReactNativeWebView.postMessage(

            JSON.stringify({

                type,

                url

            })

        );

    }

    function scanVideos() {

        document

            .querySelectorAll("video")

            .forEach(video => {

                if(video.src){

                    emit(video.src,"VIDEO");

                }

            });

    }

    setInterval(

        scanVideos,

        1000

    );

})();
true;
`;
