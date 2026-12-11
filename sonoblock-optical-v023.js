
(function(root) {
    "use strict";

    const WIDTH = 256;
    const HEIGHT = 256;
    const N = WIDTH * HEIGHT;

    const DARK_THRESHOLD = 10;
    const BRIGHT_THRESHOLD = 245;

    function validateImage(image) {
        if (!(image instanceof Uint8Array)) {
            throw new TypeError(
                "Expected Uint8Array"
            );
        }

        if (image.length !== N) {
            throw new RangeError(
                "Expected 256x256 image"
            );
        }
    }

    function percentile(hist, q) {
        const rank = Math.max(
            1,
            Math.ceil(q * N)
        );

        let cumulative = 0;

        for (let i = 0; i < 256; i++) {
            cumulative += hist[i];

            if (cumulative >= rank) {
                return i;
            }
        }

        return 255;
    }

    function laplacianVariance(image) {
        let sum = 0;
        let sumSq = 0;
        let count = 0;

        for (let y = 1; y < HEIGHT - 1; y++) {
            for (let x = 1; x < WIDTH - 1; x++) {
                const k = y * WIDTH + x;

                const lap =
                    image[k - 1] +
                    image[k + 1] +
                    image[k - WIDTH] +
                    image[k + WIDTH] -
                    4 * image[k];

                sum += lap;
                sumSq += lap * lap;
                count++;
            }
        }

        const mean = sum / count;

        return Math.max(
            0,
            sumSq / count - mean * mean
        );
    }

    function analyze(image, previous = null) {
        validateImage(image);

        if (previous !== null) {
            validateImage(previous);
        }

        const hist = new Uint32Array(256);

        let sum = 0;
        let sumSq = 0;
        let dark = 0;
        let bright = 0;
        let diff = 0;

        for (let i = 0; i < N; i++) {
            const v = image[i];

            hist[v]++;
            sum += v;
            sumSq += v * v;

            if (v <= DARK_THRESHOLD) {
                dark++;
            }

            if (v >= BRIGHT_THRESHOLD) {
                bright++;
            }

            if (previous !== null) {
                diff += Math.abs(
                    v - previous[i]
                );
            }
        }

        const mean = sum / N;

        const variance = Math.max(
            0,
            sumSq / N - mean * mean
        );

        return {
            mean_intensity: mean,

            std_intensity:
                Math.sqrt(variance),

            intensity_p05:
                percentile(hist, 0.05),

            intensity_p50:
                percentile(hist, 0.50),

            intensity_p95:
                percentile(hist, 0.95),

            dark_pixel_fraction:
                dark / N,

            bright_pixel_fraction:
                bright / N,

            laplacian_variance:
                laplacianVariance(image),

            frame_mean_absolute_difference:
                previous === null
                    ? null
                    : diff / N
        };
    }

    class OpticalDiagnostics {

        constructor() {
            this.previous = null;
        }

        reset() {
            this.previous = null;
        }

        measure(image) {
            validateImage(image);

            const result = analyze(
                image,
                this.previous
            );

            this.previous =
                new Uint8Array(image);

            return result;
        }
    }

    root.SonoBlockOpticalV023 = Object.freeze({
        version: "0.23-experimental",

        clinicalUse: false,

        width: WIDTH,
        height: HEIGHT,

        darkThreshold: DARK_THRESHOLD,
        brightThreshold: BRIGHT_THRESHOLD,

        analyze,
        OpticalDiagnostics
    });

})(globalThis);
