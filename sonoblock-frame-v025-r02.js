
(function(root){

'use strict';

const VERSION='V025';

function validTime(value){

    return Number.isFinite(value) && value>=0;
}

function validFrameNumber(value){

    return Number.isSafeInteger(value) && value>=0;
}

function selectCaptureMode(video){

    if(
        video &&
        typeof video.requestVideoFrameCallback==='function' &&
        typeof video.cancelVideoFrameCallback==='function'
    ){

        return 'video_frame_callback';
    }

    return 'animation_frame_fallback';
}

class FrameDeduplicator{

    constructor(mode='video_frame_callback'){

        if(
            mode!=='video_frame_callback' &&
            mode!=='animation_frame_fallback'
        ){

            throw Error('Modo de captura invalido');
        }

        this.mode=mode;

        this.reset();
    }

    reset(){

        this.lastPresentedFrames=null;
        this.previousHadPresentedFrames=false;
        this.lastAcceptedHadMediaTime=false;
        this.uncertainPresentedIntervals=0;
        this.lastMediaTime=null;
        this.lastCallbackTime=null;

        this.firstObservedTime=null;
        this.lastObservedTime=null;

        this.firstPresentedNumber=null;
        this.lastPresentedNumber=null;

        this.counters={

            callbacks:0,

            uniqueFrames:0,

            duplicateCallbacks:0,

            invalidMetadata:0,

            outOfOrderCallbacks:0,

            busySkips:0,

            notReadySkips:0,

            acceptedFrames:0,

            presentedFrameGaps:0,

            presentedFrameIdentifiers:0,

            mediaTimeIdentifiers:0,

            fallbackIdentifiers:0
        };
    }

    observe({

        callbackTime,

        metadata=null,

        currentTime=null,

        ready=true,

        busy=false

    }={}){

        const c=this.counters;

        c.callbacks++;

        const response=(status,extra={})=>({

            status,

            accepted:status==='accepted',

            mode:this.mode,

            ...extra
        });

        if(
            !validTime(callbackTime) ||
            typeof ready!=='boolean' ||
            typeof busy!=='boolean'
        ){

            c.invalidMetadata++;

            return response('invalid_metadata');
        }

        if(
            this.lastCallbackTime!==null &&
            callbackTime<this.lastCallbackTime
        ){

            c.outOfOrderCallbacks++;

            return response('out_of_order');
        }

        this.lastCallbackTime=callbackTime;

        let presentedFrames=null;
        let mediaTime=null;
        let identifierType=null;

        if(this.mode==='video_frame_callback'){

            if(metadata && typeof metadata==='object'){

                if(
                    validFrameNumber(
                        metadata.presentedFrames
                    )
                ){

                    presentedFrames=
                        metadata.presentedFrames;
                }

                if(validTime(metadata.mediaTime)){

                    mediaTime=metadata.mediaTime;
                }
            }

            if(presentedFrames!==null){

                identifierType='presentedFrames';

            }else if(mediaTime!==null){

                identifierType='mediaTime';

            }else{

                c.invalidMetadata++;

                return response('invalid_metadata');
            }

        }else{

            if(!validTime(currentTime)){

                c.invalidMetadata++;

                return response('invalid_metadata');
            }

            mediaTime=currentTime;

            identifierType='currentTime';
        }

        // Identificador prioritario:
        // contador de quadros apresentados.

        if(
            presentedFrames!==null &&
            this.lastPresentedFrames!==null
        ){

            if(
                presentedFrames<
                this.lastPresentedFrames
            ){

                c.outOfOrderCallbacks++;

                return response('out_of_order');
            }

            if(
                presentedFrames===
                this.lastPresentedFrames
            ){

                c.duplicateCallbacks++;

                return response('duplicate');
            }

        }else if(
            mediaTime!==null &&
            this.lastMediaTime!==null &&
            this.lastAcceptedHadMediaTime
        ){

            // Identificacao secundaria ou fallback.

            if(mediaTime<this.lastMediaTime){

                c.outOfOrderCallbacks++;

                return response('out_of_order');
            }

            if(mediaTime===this.lastMediaTime){

                c.duplicateCallbacks++;

                return response('duplicate');
            }

        }else if(c.uniqueFrames>0){

            // Sem identificador comparavel ao anterior:
            // nao presumir que o quadro seja novo.

            c.invalidMetadata++;

            return response('invalid_metadata');
        }

        if(
            presentedFrames!==null &&
            this.lastPresentedFrames!==null &&
            !this.previousHadPresentedFrames
        ){

            if(
                mediaTime===null ||
                this.lastMediaTime===null ||
                !this.lastAcceptedHadMediaTime
            ){

                c.invalidMetadata++;

                return response('invalid_metadata');
            }

            if(mediaTime<this.lastMediaTime){

                c.outOfOrderCallbacks++;

                return response('out_of_order');
            }

            if(mediaTime===this.lastMediaTime){

                c.duplicateCallbacks++;

                return response('duplicate');
            }
        }

        let gap=0;

        if(presentedFrames!==null){

            if(
                this.lastPresentedFrames!==null &&
                !this.previousHadPresentedFrames
            ){

                this.uncertainPresentedIntervals++;
            }

            if(
                this.lastPresentedFrames!==null &&
                this.previousHadPresentedFrames
            ){

                gap=Math.max(

                    0,

                    presentedFrames-
                    this.lastPresentedFrames-1
                );

                c.presentedFrameGaps+=gap;
            }

            if(this.firstPresentedNumber===null){

                this.firstPresentedNumber=
                    presentedFrames;
            }

            this.lastPresentedNumber=
                presentedFrames;

            c.presentedFrameIdentifiers++;
        }

        if(identifierType==='mediaTime'){

            c.mediaTimeIdentifiers++;
        }

        if(identifierType==='currentTime'){

            c.fallbackIdentifiers++;
        }

        // Registrar inclusive quadros ignorados
        // por motor ocupado ou video indisponivel.

        if(presentedFrames!==null){

            this.lastPresentedFrames=presentedFrames;
        }

        if(mediaTime!==null){

            this.lastMediaTime=mediaTime;
        }

        this.previousHadPresentedFrames=
            presentedFrames!==null;

        this.lastAcceptedHadMediaTime=
            mediaTime!==null;

        c.uniqueFrames++;

        if(this.firstObservedTime===null){

            this.firstObservedTime=callbackTime;
        }

        this.lastObservedTime=callbackTime;

        const info={

            identifierType,

            identifierValue:
                presentedFrames!==null
                    ? presentedFrames
                    : mediaTime,

            presentedFrames,

            mediaTime,

            callbackTime,

            presentedFrameGap:gap,

            physicalCameraFrameIdentityGuaranteed:false
        };

        if(!ready){

            c.notReadySkips++;

            return response('not_ready',info);
        }

        if(busy){

            c.busySkips++;

            return response('busy',info);
        }

        c.acceptedFrames++;

        return response('accepted',info);
    }

    snapshot(){

        const c={...this.counters};

        const durationMs=

            this.firstObservedTime!==null &&
            this.lastObservedTime!==null

                ? this.lastObservedTime-
                  this.firstObservedTime

                : 0;

        const observedUniqueRate=

            durationMs>0 && c.uniqueFrames>1

                ? 1000*(c.uniqueFrames-1)/durationMs

                : null;

        const completePresentedSeries=

            c.uniqueFrames>1 &&
            c.presentedFrameIdentifiers===
                c.uniqueFrames &&
            this.firstPresentedNumber!==null &&
            this.lastPresentedNumber!==null;

        const estimatedPresentedRate=

            completePresentedSeries && durationMs>0

                ? 1000*(
                    this.lastPresentedNumber-
                    this.firstPresentedNumber
                )/durationMs

                : null;

        return {

            version:VERSION,

            revision:'V025-R02',

            uncertainPresentedIntervals:
                this.uncertainPresentedIntervals,

            mode:this.mode,

            ...c,

            durationMs,

            observedUniqueRate,

            estimatedPresentedRate,

            observedRateIsCameraSensorRate:false,

            exactPhysicalCameraIdentity:false,

            fallbackIdentityApproximate:
                this.mode==='animation_frame_fallback',

            visualSimilarityUsed:false,

            pixelHashUsed:false,

            automaticRecognitionControl:false,

            clinicalUse:false,

            callbackAccountingValid:

                c.callbacks===

                    c.uniqueFrames+
                    c.duplicateCallbacks+
                    c.invalidMetadata+
                    c.outOfOrderCallbacks,

            uniqueFrameAccountingValid:

                c.uniqueFrames===

                    c.acceptedFrames+
                    c.busySkips+
                    c.notReadySkips
        };
    }
}

root.SonoBlockFrameV025=Object.freeze({

    version:VERSION,

    revision:'V025-R02',

    observationOnly:true,

    clinicalUse:false,

    automaticRecognitionControl:false,

    visualSimilarityUsed:false,

    selectCaptureMode,

    validTime,

    validFrameNumber,

    FrameDeduplicator
});

})(globalThis);
