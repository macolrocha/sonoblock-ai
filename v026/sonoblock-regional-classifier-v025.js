
(function (root) {

    "use strict";

    const VERSION = "V025-R01";

    const REGION_COUNT = 16;

    const BASE_FEATURES = Object.freeze([

        "mean_intensity",
        "std_intensity",
        "intensity_p05",
        "intensity_p95",
        "dark_pixel_fraction",
        "bright_pixel_fraction",
        "log_laplacian"
    ]);

    const FEATURES = Object.freeze(

        BASE_FEATURES.map(

            name => "relative_" + name
        )
    );

    function requireCondition(condition, message) {

        if (!condition) {

            throw new Error(message);
        }
    }

    function finiteNumber(value, name) {

        requireCondition(

            typeof value === "number" &&
            Number.isFinite(value),

            "Invalid numeric value: " + name
        );

        return value;
    }

    function validateVector(values, name) {

        requireCondition(

            Array.isArray(values) &&
            values.length === 7,

            "Invalid vector: " + name
        );

        return values.map(

            (value, index) => finiteNumber(

                value,

                name + "[" + index + "]"
            )
        );
    }

    function validateConfig(config) {

        requireCondition(

            config && typeof config === "object",

            "Invalid configuration"
        );

        requireCondition(

            config.classifier_version === VERSION,

            "Invalid classifier version"
        );

        requireCondition(

            config.strategy === "B_relative" &&
            config.profile === "balanced",

            "Invalid classifier strategy"
        );

        requireCondition(

            config.observation_only === true &&
            config.synthetic_only === true &&
            config.clinical_use === false &&
            config.clinical_validation === false,

            "Invalid safety configuration"
        );

        requireCondition(

            config.input.width === 256 &&
            config.input.height === 256 &&
            config.input.grid_rows === 4 &&
            config.input.grid_columns === 4 &&
            config.input.region_count === 16 &&
            config.input.region_width === 64 &&
            config.input.region_height === 64,

            "Invalid input geometry"
        );

        requireCondition(

            config.features.count === 7 &&

            JSON.stringify(config.features.order) ===
            JSON.stringify(FEATURES) &&

            JSON.stringify(config.features.base_features) ===
            JSON.stringify(BASE_FEATURES),

            "Invalid feature order"
        );

        requireCondition(

            config.features.laplacian_transform ===
                "log1p" &&

            config.features.relative_transform ===
                "regional_value_minus_same_frame_median" &&

            config.features.median_definition ===
                "mean_of_two_middle_sorted_values_for_16_regions" &&

            config.features.paired_reference_required === false &&

            config.features.temporal_features_used === false,

            "Invalid feature transform"
        );

        requireCondition(

            config.normalization.method ===
                "standard_scaler",

            "Invalid normalization"
        );

        requireCondition(

            config.classifier.type ===
                "logistic_regression" &&

            config.classifier.activation ===
                "sigmoid" &&

            config.classifier.positive_class === 1,

            "Invalid classifier"
        );

        requireCondition(

            config.decision.threshold === 0.70 &&

            config.decision.comparison ===
                "greater_or_equal" &&

            config.decision.score_is_calibrated_probability
                === false,

            "Invalid decision configuration"
        );

        requireCondition(

            config.control.automatic_recognition_activation
                === false &&

            config.control.automatic_recognition_deactivation
                === false &&

            config.control.automatic_mask_suppression
                === false &&

            config.control.anatomical_mask_modification
                === false &&

            config.control.temporal_stabilization
                === false &&

            config.control.preserve_physiological_motion
                === true,

            "Invalid recognition control"
        );

        const mean = validateVector(

            config.normalization.mean,

            "mean"
        );

        const scale = validateVector(

            config.normalization.scale,

            "scale"
        );

        const coefficient = validateVector(

            config.classifier.coefficient,

            "coefficient"
        );

        requireCondition(

            scale.every(value => value > 0),

            "Invalid normalization scale"
        );

        const intercept = finiteNumber(

            config.classifier.intercept,

            "intercept"
        );

        return Object.freeze({

            mean: Object.freeze(mean),

            scale: Object.freeze(scale),

            coefficient: Object.freeze(coefficient),

            intercept,

            threshold: config.decision.threshold
        });
    }

    function median16(values) {

        requireCondition(

            Array.isArray(values) &&
            values.length === REGION_COUNT,

            "Median requires 16 values"
        );

        const sorted = values.map(

            value => finiteNumber(value, "median")

        ).sort((a, b) => a - b);

        return (sorted[7] + sorted[8]) / 2;
    }

    function sigmoid(z) {

        finiteNumber(z, "logit");

        if (z >= 0) {

            return 1 / (1 + Math.exp(-z));
        }

        const ez = Math.exp(z);

        return ez / (1 + ez);
    }

    function validateMetrics(metrics) {

        requireCondition(

            metrics && typeof metrics === "object",

            "Invalid regional metrics"
        );

        const mean = finiteNumber(

            metrics.mean_intensity,

            "mean_intensity"
        );

        const std = finiteNumber(

            metrics.std_intensity,

            "std_intensity"
        );

        const p05 = finiteNumber(

            metrics.intensity_p05,

            "intensity_p05"
        );

        const p95 = finiteNumber(

            metrics.intensity_p95,

            "intensity_p95"
        );

        const dark = finiteNumber(

            metrics.dark_pixel_fraction,

            "dark_pixel_fraction"
        );

        const bright = finiteNumber(

            metrics.bright_pixel_fraction,

            "bright_pixel_fraction"
        );

        const laplacian = finiteNumber(

            metrics.laplacian_variance,

            "laplacian_variance"
        );

        requireCondition(

            mean >= 0 && mean <= 255 &&

            std >= 0 && std <= 127.5 &&

            p05 >= 0 && p05 <= p95 &&
            p95 <= 255 &&

            dark >= 0 && dark <= 1 &&

            bright >= 0 && bright <= 1 &&

            dark + bright <= 1 &&

            laplacian >= 0 &&
            laplacian <= 1040400,

            "Regional metrics outside valid ranges"
        );

        return [

            mean,

            std,

            p05,

            p95,

            dark,

            bright,

            Math.log1p(laplacian)
        ];
    }

    function extractFeatures(regionalResult) {

        requireCondition(

            regionalResult &&
            regionalResult.version === "V025" &&
            regionalResult.width === 256 &&
            regionalResult.height === 256 &&
            regionalResult.grid_rows === 4 &&
            regionalResult.grid_columns === 4 &&
            regionalResult.region_count === 16 &&
            regionalResult.observation_only === true &&
            regionalResult.clinical_use === false,

            "Invalid regional diagnostic result"
        );

        const regions = regionalResult.regions;

        requireCondition(

            Array.isArray(regions) &&
            regions.length === REGION_COUNT,

            "Expected 16 regions"
        );

        const matrix = regions.map((region, index) => {

            const row = Math.floor(index / 4);

            const column = index % 4;

            const id = "R" +

                String(index + 1).padStart(2, "0");

            requireCondition(

                region.index === index &&
                region.id === id &&
                region.row === row &&
                region.column === column &&
                region.x === column * 64 &&
                region.y === row * 64 &&
                region.width === 64 &&
                region.height === 64 &&
                region.pixel_count === 4096,

                "Invalid region geometry: " + id
            );

            return validateMetrics(region.metrics);
        });

        const medians = BASE_FEATURES.map(

            (_, j) => median16(

                matrix.map(row => row[j])
            )
        );

        const relative = matrix.map(

            row => row.map(

                (value, j) => value - medians[j]
            )
        );

        return {

            medians,

            relative
        };
    }

    class RegionalClassifier {

        constructor(config) {

            const parameters = validateConfig(config);

            Object.defineProperty(

                this,

                "parameters",

                {

                    value: parameters,

                    writable: false,

                    configurable: false,

                    enumerable: true
                }
            );

            Object.freeze(this);
        }

        predictVector(vector) {

            const values = validateVector(

                vector,

                "relative_features"
            );

            const p = this.parameters;

            let z = p.intercept;

            for (let j = 0; j < 7; j++) {

                z += (

                    (values[j] - p.mean[j]) /

                    p.scale[j]

                ) * p.coefficient[j];
            }

            const score = sigmoid(z);

            return {

                score,

                alert: score >= p.threshold
            };
        }

        evaluate(regionalResult) {

            const features = extractFeatures(

                regionalResult
            );

            const regions = features.relative.map(

                (vector, index) => {

                    const prediction = this.predictVector(

                        vector
                    );

                    return {

                        index,

                        id: "R" +

                            String(index + 1).padStart(2, "0"),

                        relative_features: vector.slice(),

                        score: prediction.score,

                        alert: prediction.alert
                    };
                }
            );

            const alertCount = regions.filter(

                region => region.alert
            ).length;

            return {

                version: VERSION,

                available: true,

                state: alertCount > 0 ?

                    "possible_optical_interference" :

                    "no_alert",

                threshold: this.parameters.threshold,

                region_count: REGION_COUNT,

                alert_count: alertCount,

                any_alert: alertCount > 0,

                max_score: Math.max(

                    ...regions.map(region => region.score)
                ),

                feature_medians: features.medians.slice(),

                regions,

                observation_only: true,

                synthetic_only: true,

                score_is_calibrated_probability: false,

                automatic_recognition_control: false,

                clinical_use: false
            };
        }
    }

    root.SonoBlockRegionalClassifierV025 = Object.freeze({

        version: VERSION,

        observationOnly: true,

        syntheticOnly: true,

        clinicalUse: false,

        RegionalClassifier,

        validateConfig,

        median16,

        sigmoid,

        extractFeatures,

        features: FEATURES
    });

})(globalThis);
