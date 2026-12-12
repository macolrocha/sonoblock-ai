(function (root) {
    "use strict";

    const VERSION = "0.24-experimental";

    const CONFIG_SHA256 = "c577ebd79a83bd9fd4e221183d4bed7a30b35d3d309e0e0fb8ad551d16bb3d09";

    const THRESHOLDS = Object.freeze(
        {
    "mean_low": 115.08466262817383,
    "mean_high": 193.22905654907225,
    "p05_low": 31.0,
    "p05_high": 142.10000000000002,
    "contrast_low": 27.93737936449083,
    "laplacian_low": 241.81454050383448,
    "dark_high": 0.0016647338867187503
}
    );

    const REQUIRED_METRICS = Object.freeze([
        "mean_intensity",
        "intensity_p05",
        "std_intensity",
        "dark_pixel_fraction",
        "laplacian_variance"
    ]);

    function validateMetrics(metrics) {

        if (
            !metrics ||
            typeof metrics !== "object" ||
            Array.isArray(metrics)
        ) {
            return {
                valid: false,
                invalidMetrics: [
                    ...REQUIRED_METRICS
                ]
            };
        }

        const invalid = [];

        for (const key of REQUIRED_METRICS) {

            const value = metrics[key];

            if (
                typeof value !== "number" ||
                !Number.isFinite(value)
            ) {
                invalid.push(key);
                continue;
            }

            if (
                key === "mean_intensity" ||
                key === "intensity_p05"
            ) {
                if (value < 0 || value > 255) {
                    invalid.push(key);
                }
            }

            if (key === "std_intensity") {
                if (value < 0 || value > 127.5) {
                    invalid.push(key);
                }
            }

            if (key === "dark_pixel_fraction") {
                if (value < 0 || value > 1) {
                    invalid.push(key);
                }
            }

            if (key === "laplacian_variance") {
                if (value < 0) {
                    invalid.push(key);
                }
            }
        }

        return {
            valid: invalid.length === 0,
            invalidMetrics: invalid
        };
    }

    function evaluate(metrics) {

        const validation = validateMetrics(
            metrics
        );

        if (!validation.valid) {

            return {
                available: false,
                state: "unavailable",
                alertCount: null,
                anyAlert: null,
                rules: null,
                reasons: [],
                invalidMetrics:
                    validation.invalidMetrics,
                observationOnly: true,
                clinicalUse: false
            };
        }

        const t = THRESHOLDS;

        const mean =
            metrics.mean_intensity;

        const p05 =
            metrics.intensity_p05;

        const contrast =
            metrics.std_intensity;

        const darkFraction =
            metrics.dark_pixel_fraction;

        const laplacian =
            metrics.laplacian_variance;

        const darkening =
            mean < t.mean_low &&
            (
                p05 < t.p05_low ||
                darkFraction > t.dark_high
            );

        const brightness =
            mean > t.mean_high &&
            p05 > t.p05_high &&
            contrast < t.contrast_low;

        const lowTexture =
            laplacian < t.laplacian_low;

        const rules = {
            darkening: darkening,
            brightness: brightness,
            low_texture: lowTexture
        };

        const reasons = [];

        if (darkening) {
            reasons.push("darkening");
        }

        if (brightness) {
            reasons.push("brightness");
        }

        if (lowTexture) {
            reasons.push("low_texture");
        }

        const alertCount = reasons.length;

        const state =
            alertCount === 0
                ? "no_alert"
                : alertCount === 1
                    ? "attention"
                    : "multiple_alerts";

        return {
            available: true,
            state: state,
            alertCount: alertCount,
            anyAlert: alertCount > 0,
            rules: rules,
            reasons: reasons,
            invalidMetrics: [],
            observationOnly: true,
            clinicalUse: false
        };
    }

    class OpticalObserver {

        evaluate(metrics) {
            return evaluate(metrics);
        }
    }

    root.SonoBlockObserverV024 = Object.freeze({
        version: VERSION,
        profile: "intermediario",
        configSha256: CONFIG_SHA256,
        thresholds: THRESHOLDS,
        requiredMetrics: REQUIRED_METRICS,

        observationOnly: true,
        automaticImageRejection: false,
        automaticRecognitionControl: false,
        temporalStabilization: false,
        clinicalUse: false,

        OpticalObserver,
        validateMetrics,
        evaluate
    });

})(
    typeof window !== "undefined"
        ? window
        : globalThis
);