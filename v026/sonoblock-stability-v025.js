
(function(root){

    'use strict';

    const VERSION = 'V025-S01';
    const WINDOW_MS = 5000;
    const REGION_COUNT = 16;

    function validMAD(value){
        return typeof value === 'number' &&
            Number.isFinite(value) &&
            value >= 0 &&
            value <= 255;
    }

    function validInteger(value){
        return Number.isInteger(value) && value >= 0;
    }

    function regionalValues(regional){

        if(
            !regional ||
            regional.error ||
            regional.diagnostics?.previous_frame_available
                !== true
        ){
            return null;
        }

        const regions = regional.diagnostics.regions;

        if(
            !Array.isArray(regions) ||
            regions.length !== REGION_COUNT
        ){
            return null;
        }

        const values = Array(REGION_COUNT).fill(null);
        const seen = new Set();

        for(const region of regions){

            const index = region.index;
            const value =
                region.metrics?.frame_mean_absolute_difference;

            if(
                !validInteger(index) ||
                index >= REGION_COUNT ||
                seen.has(index) ||
                !validMAD(value)
            ){
                return null;
            }

            seen.add(index);
            values[index] = value;
        }

        return values;
    }

    function mostVariable(values){

        if(!values){
            return null;
        }

        let index = 0;

        for(let i = 1; i < values.length; i++){

            if(values[i] > values[index]){
                index = i;
            }
        }

        return {
            index,
            id: 'R' + String(index + 1).padStart(2, '0'),
            mad: values[index]
        };
    }

    class OpticalStability{

        constructor(){
            this.reset();
        }

        reset(){

            this._history = [];
            this._context = null;
            this._lastTimestamp = null;
            this._lastFrame = null;
            this._current = null;
        }

        update(frame, context){

            if(
                !frame ||
                !context ||
                !validInteger(context.sessionRevision) ||
                !validInteger(context.roiRevision) ||
                !validInteger(context.recognitionRevision)
            ){
                this.reset();
                return this.snapshot();
            }

            const key = [
                context.sessionRevision,
                context.roiRevision,
                context.recognitionRevision
            ].join(':');

            if(this._context !== key){

                this.reset();
                this._context = key;
            }

            const timestamp = frame.captureTimestamp;
            const frameNumber = frame.frame;

            if(
                !Number.isFinite(timestamp) ||
                timestamp < 0 ||
                !validInteger(frameNumber)
            ){
                this.reset();
                return this.snapshot();
            }

            // Rejeita duplicatas e quadros fora de ordem.
            if(
                this._lastTimestamp !== null &&
                (
                    timestamp <= this._lastTimestamp ||
                    frameNumber <= this._lastFrame
                )
            ){
                return this.snapshot();
            }

            const first = this._lastTimestamp === null;

            const intervalMs = first
                ? null
                : timestamp - this._lastTimestamp;

            this._lastTimestamp = timestamp;
            this._lastFrame = frameNumber;

            // Nao compara o primeiro quadro de um contexto.
            const rawMAD =
                frame.optical?.frame_mean_absolute_difference;

            const globalMAD =
                !first && validMAD(rawMAD)
                    ? rawMAD
                    : null;

            const values = first
                ? null
                : regionalValues(frame.regional);

            this._current = {
                timestamp,
                frame: frameNumber,
                globalMAD,
                regionalMAD: values,
                mostVariableRegion: mostVariable(values),
                intervalMs
            };

            // Mantem somente observacoes validas na janela.
            if(globalMAD !== null){

                this._history.push({
                    timestamp,
                    mad: globalMAD,
                    intervalMs
                });
            }

            const cutoff = timestamp - WINDOW_MS;

            while(
                this._history.length &&
                this._history[0].timestamp < cutoff
            ){
                this._history.shift();
            }

            return this.snapshot();
        }

        snapshot(){

            const current = this._current;
            const history = this._history;

            const mean = history.length
                ? history.reduce((sum, row) =>
                    sum + row.mad, 0) / history.length
                : null;

            return {
                version: VERSION,

                available:
                    current?.globalMAD != null,

                regionalAvailable:
                    current?.regionalMAD != null,

                globalMAD:
                    current?.globalMAD ?? null,

                regionalMAD:
                    current?.regionalMAD
                        ? [...current.regionalMAD]
                        : null,

                mostVariableRegion:
                    current?.mostVariableRegion
                        ? {...current.mostVariableRegion}
                        : null,

                intervalMs:
                    current?.intervalMs ?? null,

                recentMeanMAD: mean,

                historyCount: history.length,

                historyWindowMs: WINDOW_MS,

                history: history.map(row => ({...row})),

                observationOnly: true,
                thresholdsCalibrated: false,
                qualityClassification: false,
                physicalMotionIdentification: false,
                perspectiveMeasurement: false,
                arterialPulsatilityAnalysis: false,
                preservePhysiologicalMotion: true,
                automaticRecognitionControl: false,
                automaticMaskSuppression: false,
                temporalStabilization: false,
                additionalImageProcessing: false,
                clinicalUse: false
            };
        }
    }

    root.SonoBlockStabilityV025 = Object.freeze({
        version: VERSION,
        windowMs: WINDOW_MS,
        regionCount: REGION_COUNT,
        observationOnly: true,
        clinicalUse: false,
        OpticalStability
    });

})(globalThis);
