
(function(root){

'use strict';

const VERSION='V025';

class FrameScheduler{

    constructor({

        video,

        onFrame,

        isBusy=()=>false,

        isReady=null,

        onError=()=>{},

        requestAnimationFrame=null,

        cancelAnimationFrame=null

    }={}){

        const api=root.SonoBlockFrameV025;

        if(!api || api.revision!=='V025-R02'){

            throw Error(
                'Identificador V025-R02 obrigatorio'
            );
        }

        if(!video || typeof onFrame!=='function'){

            throw TypeError(
                'Video e onFrame obrigatorios'
            );
        }

        if(
            typeof isBusy!=='function' ||
            typeof onError!=='function' ||
            (
                isReady!==null &&
                typeof isReady!=='function'
            )
        ){

            throw TypeError('Callbacks invalidos');
        }

        this.video=video;

        this.onFrame=onFrame;

        this.isBusy=isBusy;

        this.isReady=isReady || (()=>(

            this.video.readyState>=2 &&

            this.video.videoWidth>0 &&

            this.video.videoHeight>0 &&

            !this.video.paused &&

            !this.video.ended
        ));

        this.onError=onError;

        this.mode=api.selectCaptureMode(video);

        this.requestRAF=requestAnimationFrame ||

            (
                typeof root.requestAnimationFrame==='function'

                    ? root.requestAnimationFrame.bind(root)

                    : null
            );

        this.cancelRAF=cancelAnimationFrame ||

            (
                typeof root.cancelAnimationFrame==='function'

                    ? root.cancelAnimationFrame.bind(root)

                    : null
            );

        if(
            this.mode==='animation_frame_fallback' &&
            (
                typeof this.requestRAF!=='function' ||
                typeof this.cancelRAF!=='function'
            )
        ){

            throw Error('Fallback indisponivel');
        }

        this.identifier=new api.FrameDeduplicator(
            this.mode
        );

        this.running=false;

        this.generation=0;

        this.pending=null;

        this.activeWork=null;

        this.resetCounters();
    }

    resetCounters(){

        this.counters={

            requests:0,

            callbacksReceived:0,

            cancellations:0,

            cancellationErrors:0,

            requestErrors:0,

            handlerErrors:0,

            staleCallbacks:0,

            deliveredFrames:0,

            completedFrames:0,

            staleCompletions:0
        };
    }

    start(){

        if(this.running){

            return false;
        }

        this.generation++;

        this.identifier.reset();

        this.resetCounters();

        this.running=true;

        this.schedule();

        return this.running;
    }

    schedule(){

        if(!this.running || this.pending!==null){

            return false;
        }

        const generation=this.generation;

        const token={

            generation,

            id:null
        };

        this.pending=token;

        const callback=(now,metadata)=>{

            this.handleCallback(
                token,
                now,
                metadata
            );
        };

        try{

            token.id=

                this.mode==='video_frame_callback'

                    ? this.video.requestVideoFrameCallback(
                        callback
                    )

                    : this.requestRAF(callback);

            this.counters.requests++;

            return true;

        }catch(error){

            if(this.pending===token){

                this.pending=null;
            }

            this.counters.requestErrors++;

            this.fail(error);

            return false;
        }
    }

    handleCallback(token,now,metadata){

        if(
            !this.running ||
            token.generation!==this.generation ||
            this.pending!==token
        ){

            this.counters.staleCallbacks++;

            return;
        }

        this.pending=null;

        this.counters.callbacksReceived++;

        let result;

        try{

            const ready=this.isReady();

            const externalBusy=this.isBusy();

            if(
                typeof ready!=='boolean' ||
                typeof externalBusy!=='boolean'
            ){

                throw TypeError(
                    'Estados de captura invalidos'
                );
            }

            result=this.identifier.observe({

                callbackTime:now,

                metadata:metadata || null,

                currentTime:this.video.currentTime,

                ready,

                busy:

                    this.activeWork!==null ||

                    externalBusy
            });

        }catch(error){

            this.counters.handlerErrors++;

            this.fail(error);

            return;
        }

        if(
            !this.running ||
            token.generation!==this.generation
        ){

            return;
        }

        // Continuar observando novos quadros mesmo
        // durante o processamento assincrono.

        this.schedule();

        if(
            !this.running ||
            token.generation!==this.generation ||
            !result.accepted
        ){

            return;
        }

        const work={

            generation:token.generation
        };

        this.activeWork=work;

        this.counters.deliveredFrames++;

        const context=Object.freeze({

            generation:work.generation,

            isCurrent:()=>(

                this.running &&

                this.generation===work.generation &&

                this.activeWork===work
            )
        });

        let output;

        try{

            output=this.onFrame(

                Object.freeze({...result}),

                context
            );

        }catch(error){

            this.finish(work,error,true);

            return;
        }

        Promise.resolve(output).then(

            ()=>this.finish(work,null,false),

            error=>this.finish(work,error,true)
        );
    }

    finish(work,error,failed){

        if(this.activeWork===work){

            this.activeWork=null;
        }

        if(
            !this.running ||
            work.generation!==this.generation
        ){

            this.counters.staleCompletions++;

            return;
        }

        if(failed){

            this.counters.handlerErrors++;

            this.fail(error);

            return;
        }

        this.counters.completedFrames++;
    }

    fail(error){

        this.stop();

        try{

            this.onError(error);

        }catch(_ignored){

            // Evitar uma segunda falha no tratador.
        }
    }

    stop(){

        const wasRunning=this.running;

        this.running=false;

        this.generation++;

        const token=this.pending;

        this.pending=null;

        if(token!==null){

            try{

                if(
                    this.mode==='video_frame_callback'
                ){

                    this.video.cancelVideoFrameCallback(
                        token.id
                    );

                }else{

                    this.cancelRAF(token.id);
                }

                this.counters.cancellations++;

            }catch(error){

                this.counters.cancellationErrors++;
            }
        }

        // Trabalho antigo nao pode ser cancelado
        // genericamente. Permanece ocupado ate terminar.

        return wasRunning;
    }

    snapshot(){

        return {

            version:VERSION,

            mode:this.mode,

            running:this.running,

            generation:this.generation,

            pendingCallback:this.pending!==null,

            processingBusy:this.activeWork!==null,

            ...this.counters,

            identifier:this.identifier.snapshot(),

            physicalCameraIdentityGuaranteed:false,

            automaticRecognitionControl:false,

            temporalStabilization:false,

            clinicalUse:false
        };
    }
}

root.SonoBlockSchedulerV025=Object.freeze({

    version:VERSION,

    observationOnly:true,

    clinicalUse:false,

    FrameScheduler
});

})(globalThis);
