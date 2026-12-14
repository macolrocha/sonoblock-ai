(function (root) {

    "use strict";

    const WIDTH = 256;
    const HEIGHT = 256;
    const PIXELS = WIDTH * HEIGHT;

    const GRID_ROWS = 4;
    const GRID_COLUMNS = 4;

    const REGION_WIDTH = 64;
    const REGION_HEIGHT = 64;

    const REGION_PIXELS =
        REGION_WIDTH * REGION_HEIGHT;

    const REGION_COUNT =
        GRID_ROWS * GRID_COLUMNS;

    // Limiares descritivos de intensidade.
    // Nao sao limiares de deteccao de reflexos.

    const DARK_LEVEL = 16;
    const BRIGHT_LEVEL = 240;

    function validateImage(image) {

        if (!(image instanceof Uint8Array)) {

            throw new TypeError(
                "Expected Uint8Array grayscale image"
            );
        }

        if (image.length !== PIXELS) {

            throw new RangeError(
                "Expected 256x256 grayscale image"
            );
        }

        return true;
    }

    function histogramPercentile(
        histogram,
        count,
        percentile
    ) {

        // Percentil por nearest rank.

        const rank = Math.max(
            1,
            Math.ceil(percentile * count)
        );

        let cumulative = 0;

        for (let i = 0; i < 256; i++) {

            cumulative += histogram[i];

            if (cumulative >= rank) {
                return i;
            }
        }

        return 255;
    }

    function regionGeometry(index) {

        if (
            !Number.isInteger(index) ||
            index < 0 ||
            index >= REGION_COUNT
        ) {

            throw new RangeError(
                "Invalid region index"
            );
        }

        const row = Math.floor(
            index / GRID_COLUMNS
        );

        const column =
            index % GRID_COLUMNS;

        return {
            index,
            id: "R" + String(index + 1)
                .padStart(2, "0"),
            row,
            column,
            x: column * REGION_WIDTH,
            y: row * REGION_HEIGHT,
            width: REGION_WIDTH,
            height: REGION_HEIGHT
        };
    }

    class RegionalDiagnostics {

        constructor() {

            this.previous = null;

            this.histogram =
                new Uint32Array(256);
        }

        reset() {

            this.previous = null;
            this.histogram.fill(0);
        }

        analyze(image) {

            validateImage(image);

            const previous = this.previous;

            const regions = [];

            for (
                let index = 0;
                index < REGION_COUNT;
                index++
            ) {

                const geometry =
                    regionGeometry(index);

                const x0 = geometry.x;
                const y0 = geometry.y;

                const x1 =
                    x0 + REGION_WIDTH;

                const y1 =
                    y0 + REGION_HEIGHT;

                const histogram =
                    this.histogram;

                histogram.fill(0);

                let sum = 0;
                let sumSquares = 0;

                let dark = 0;
                let bright = 0;

                let absoluteDifference = 0;

                let lapSum = 0;
                let lapSquares = 0;
                let lapCount = 0;

                for (
                    let y = y0;
                    y < y1;
                    y++
                ) {

                    const offset =
                        y * WIDTH;

                    for (
                        let x = x0;
                        x < x1;
                        x++
                    ) {

                        const p = offset + x;
                        const value = image[p];

                        histogram[value]++;

                        sum += value;

                        sumSquares +=
                            value * value;

                        if (
                            value <= DARK_LEVEL
                        ) {
                            dark++;
                        }

                        if (
                            value >= BRIGHT_LEVEL
                        ) {
                            bright++;
                        }

                        if (previous !== null) {

                            absoluteDifference +=
                                Math.abs(
                                    value -
                                    previous[p]
                                );
                        }

                        // Laplaciano de quatro vizinhos.
                        // Exclui as bordas de cada regiao.

                        if (
                            x > x0 &&
                            x < x1 - 1 &&
                            y > y0 &&
                            y < y1 - 1
                        ) {

                            const lap =
                                image[p - 1] +
                                image[p + 1] +
                                image[p - WIDTH] +
                                image[p + WIDTH] -
                                4 * value;

                            lapSum += lap;

                            lapSquares +=
                                lap * lap;

                            lapCount++;
                        }
                    }
                }

                const mean =
                    sum / REGION_PIXELS;

                const variance = Math.max(
                    0,
                    sumSquares / REGION_PIXELS -
                    mean * mean
                );

                const lapMean =
                    lapSum / lapCount;

                const lapVariance = Math.max(
                    0,
                    lapSquares / lapCount -
                    lapMean * lapMean
                );

                regions.push({

                    ...geometry,

                    pixel_count: REGION_PIXELS,

                    metrics: {

                        mean_intensity: mean,

                        std_intensity:
                            Math.sqrt(variance),

                        intensity_p05:
                            histogramPercentile(
                                histogram,
                                REGION_PIXELS,
                                0.05
                            ),

                        intensity_p95:
                            histogramPercentile(
                                histogram,
                                REGION_PIXELS,
                                0.95
                            ),

                        dark_pixel_fraction:
                            dark / REGION_PIXELS,

                        bright_pixel_fraction:
                            bright / REGION_PIXELS,

                        laplacian_variance:
                            lapVariance,

                        frame_mean_absolute_difference:
                            previous === null
                            ? null
                            : absoluteDifference /
                                REGION_PIXELS
                    }
                });
            }

            // Copia independente para impedir
            // alteracao externa do quadro anterior.

            this.previous =
                new Uint8Array(image);

            return {

                version: "V025",

                width: WIDTH,
                height: HEIGHT,

                grid_rows: GRID_ROWS,
                grid_columns: GRID_COLUMNS,

                region_count: REGION_COUNT,

                region_width: REGION_WIDTH,
                region_height: REGION_HEIGHT,

                previous_frame_available:
                    previous !== null,

                observation_only: true,

                reflection_classification: false,

                clinical_use: false,

                regions
            };
        }
    }

    root.SonoBlockRegionalV025 = Object.freeze({

        version: "V025",

        observationOnly: true,
        clinicalUse: false,

        RegionalDiagnostics,

        validateImage,
        regionGeometry,

        constants: Object.freeze({

            WIDTH,
            HEIGHT,
            PIXELS,

            GRID_ROWS,
            GRID_COLUMNS,

            REGION_WIDTH,
            REGION_HEIGHT,
            REGION_COUNT,
            REGION_PIXELS,

            DARK_LEVEL,
            BRIGHT_LEVEL
        })
    });

})(
    typeof globalThis !== "undefined"
        ? globalThis
        : window
);
