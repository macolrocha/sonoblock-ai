
(function(root){
    'use strict';

    const STATES = Object.freeze({
        IDLE: 'idle',
        PREVIEW: 'preview',
        ACQUIRING: 'acquiring',
        COMPLETED: 'completed'
    });

    class AcquisitionController {

        constructor(clock = () => performance.now()){
            this.clock = clock;
            this.state = STATES.IDLE;
            this.sessionId = 0;
            this.startedAt = null;
            this.endedAt = null;
            this.markers = [];
        }

        requireState(...allowed){
            if(!allowed.includes(this.state)){
                throw Error(
                    'Transicao invalida: ' + this.state
                );
            }
        }

        openPreview(){
            this.requireState(STATES.IDLE);
            this.state = STATES.PREVIEW;
            return this.snapshot();
        }

        start(){
            this.requireState(
                STATES.PREVIEW,
                STATES.COMPLETED
            );

            this.sessionId++;
            this.startedAt = this.clock();
            this.endedAt = null;
            this.markers = [];
            this.state = STATES.ACQUIRING;

            return this.snapshot();
        }

        canRecord(){
            return this.state === STATES.ACQUIRING;
        }

        canAdjustROI(){
            return this.state === STATES.PREVIEW;
        }

        mark(condition, frame = null){

            this.requireState(STATES.ACQUIRING);

            if(typeof condition !== 'string' ||
               !condition.trim()){
                throw Error('Marcador invalido');
            }

            if(frame !== null &&
               (!Number.isInteger(frame) || frame < 0)){
                throw Error('Quadro invalido');
            }

            const timestamp = this.clock();

            const marker = {
                condition: condition.trim(),
                timestamp,
                elapsedMs: timestamp - this.startedAt,
                frame,
                manual: true
            };

            this.markers.push(marker);

            return {...marker};
        }

        finish(){
            this.requireState(STATES.ACQUIRING);

            this.endedAt = this.clock();
            this.state = STATES.COMPLETED;

            return this.snapshot();
        }

        returnToPreview(){
            this.requireState(STATES.COMPLETED);
            this.state = STATES.PREVIEW;
            return this.snapshot();
        }

        closeCamera(){

            if(this.state === STATES.ACQUIRING){
                this.finish();
            }

            this.state = STATES.IDLE;

            return this.snapshot();
        }

        snapshot(){

            const end = this.endedAt !== null
                ? this.endedAt
                : this.clock();

            return {
                version: '0.26-experimental',
                state: this.state,
                sessionId: this.sessionId,
                cameraActive: this.state !== STATES.IDLE,
                acquisitionActive: this.canRecord(),
                roiLocked: !this.canAdjustROI(),
                startedAt: this.startedAt,
                endedAt: this.endedAt,
                durationMs: this.startedAt === null
                    ? 0
                    : Math.max(0, end - this.startedAt),
                markers: this.markers.map(m => ({...m})),
                markerTiming: 'manual_monotonic_clock',
                screenStateAutomaticallyVerified: false,
                clinicalUse: false
            };
        }
    }

    root.SonoBlockAcquisitionV026 = Object.freeze({
        STATES,
        AcquisitionController,
        clinicalUse: false
    });

})(globalThis);
