
(function(root){

'use strict';

const W=256;
const H=256;
const N=W*H;
const C=5;

function validateROI(roi){

    if(!roi || typeof roi!=='object'){
        throw Error('ROI invalida');
    }

    const {x,y,size}=roi;

    if(
        ![x,y,size].every(Number.isFinite) ||
        x<0 || x>1 ||
        y<0 || y>1 ||
        size<0.2 || size>1
    ){
        throw Error('Parametros ROI invalidos');
    }

    return {x,y,size};
}

function roiRect(width,height,roi){

    if(
        !Number.isFinite(width) ||
        !Number.isFinite(height) ||
        width<=0 || height<=0
    ){
        throw Error('Dimensao de video invalida');
    }

    const r=validateROI(roi);

    const side=Math.min(width,height)*r.size;

    return {
        x:(width-side)*r.x,
        y:(height-side)*r.y,
        width:side,
        height:side
    };
}

function rgbaToGray(rgba){

    if(rgba.length!==N*4){
        throw Error('Imagem RGBA invalida');
    }

    const gray=new Uint8Array(N);

    for(let i=0;i<N;i++){

        const k=i*4;

        gray[i]=Math.round(
            0.299*rgba[k]+
            0.587*rgba[k+1]+
            0.114*rgba[k+2]
        );
    }

    return gray;
}

function maskAreas(masks){

    if(!masks || masks.length!==C){
        throw Error('Cinco mascaras exigidas');
    }

    return masks.map(mask=>{

        if(mask.length!==N){
            throw Error('Dimensao de mascara invalida');
        }

        let area=0;

        for(let i=0;i<N;i++){
            area+=mask[i]?1:0;
        }

        return area;
    });
}

function summarize(rows){

    if(!rows.length){

        return {
            frames:0,
            fps:0,
            inferenceMeanMs:0,
            engineMeanMs:0,
            endToEndMeanMs:0,
            endToEndP95Ms:0
        };
    }

    const mean=key=>{
        const values=rows.map(r=>r[key])
            .filter(Number.isFinite);

        return values.length
            ? values.reduce((a,b)=>a+b,0)
                /values.length
            : null;
    };

    const times=rows.map(
        r=>r.endToEndMs
    ).sort((a,b)=>a-b);

    const duration=
        rows[rows.length-1].timestamp-
        rows[0].timestamp;

    const fps=
        rows.length>1 && duration>0
        ? 1000*(rows.length-1)/duration
        : 0;

    return {
        frames:rows.length,
        fps,
        inferenceMeanMs:mean('inferenceMs'),
        engineMeanMs:mean('engineMs'),
        endToEndMeanMs:mean('endToEndMs'),
        endToEndP95Ms:times[
            Math.ceil(times.length*0.95)-1
        ]
    };
}


function unavailableObservation(){

    return {
        available:false,
        state:'unavailable',
        alertCount:null,
        anyAlert:null,
        rules:null,
        reasons:[],
        invalidMetrics:[],
        observationOnly:true,
        clinicalUse:false
    };
}

function copyObservation(value){

    if(!value){
        return unavailableObservation();
    }

    return {
        available:value.available,
        state:value.state,
        alertCount:value.alertCount,
        anyAlert:value.anyAlert,

        rules:value.rules
            ? {...value.rules}
            : null,

        reasons:[...value.reasons],

        invalidMetrics:[
            ...value.invalidMetrics
        ],

        observationOnly:true,
        clinicalUse:false
    };
}

function createObserver(){

    try{

        const module=
            root.SonoBlockObserverV024;

        if(
            !module ||
            module.observationOnly!==true ||
            module.clinicalUse!==false ||
            module.automaticRecognitionControl
                !==false ||
            module.automaticImageRejection
                !==false ||
            module.configSha256!==
                'c577ebd79a83bd9fd4e221183d4bed7a30b35d3d309e0e0fb8ad551d16bb3d09' ||
            typeof module.OpticalObserver
                !=='function'
        ){
            return null;
        }

        return new module.OpticalObserver();

    }catch(e){

        return null;
    }
}

function evaluateObservation(observer,metrics){

    if(!observer){

        return {
            observation:
                unavailableObservation(),

            observerError:'module_unavailable'
        };
    }

    try{

        const result=observer.evaluate(
            metrics
        );

        if(
            !result ||
            typeof result.available
                !=='boolean' ||
            result.observationOnly!==true ||
            result.clinicalUse!==false ||
            !Array.isArray(result.reasons) ||
            !Array.isArray(
                result.invalidMetrics
            )
        ){
            throw Error(
                'Invalid observer response'
            );
        }

        if(result.available){

            if(
                !result.rules ||
                !Number.isInteger(
                    result.alertCount
                ) ||
                result.alertCount<0 ||
                result.alertCount>2 ||
                result.alertCount!==
                    result.reasons.length ||
                result.anyAlert!==
                    (result.alertCount>0) ||
                result.state!==(
                    result.alertCount===0
                        ? 'no_alert'
                        : result.alertCount===1
                            ? 'attention'
                            : 'multiple_alerts'
                )
            ){
                throw Error(
                    'Inconsistent observer response'
                );
            }

        }else{

            if(
                result.state!=='unavailable' ||
                result.alertCount!==null ||
                result.anyAlert!==null ||
                result.rules!==null
            ){
                throw Error(
                    'Invalid unavailable state'
                );
            }
        }

        return {
            observation:
                copyObservation(result),

            observerError:null
        };

    }catch(e){

        return {
            observation:
                unavailableObservation(),

            observerError:'evaluation_failed'
        };
    }
}

function summarizeObserver(rows){

    const times=rows.map(
        r=>r.observerMs
    ).filter(Number.isFinite);

    const states={
        unavailable:0,
        no_alert:0,
        attention:0,
        multiple_alerts:0
    };

    let errors=0;

    for(const row of rows){

        const state=row.observer?.state;

        if(
            Object.prototype.hasOwnProperty.call(
                states,state
            )
        ){
            states[state]++;
        }

        if(row.observerError!==null &&
           row.observerError!==undefined){

            errors++;
        }
    }

    const available=
        states.no_alert+
        states.attention+
        states.multiple_alerts;

    const alerts=
        states.attention+
        states.multiple_alerts;

    return {
        frames:rows.length,

        availableFrames:available,

        unavailableFrames:
            states.unavailable,

        alertFrames:alerts,

        alertRate:available
            ? alerts/available
            : null,

        states,

        errors,

        meanMs:times.length
            ? times.reduce((a,b)=>a+b,0)
                /times.length
            : null
    };
}

class LiveEngine{


    constructor(engine,video,callbacks={}){

        if(!engine ||
           typeof engine.infer!=='function'){
            throw Error('Motor V027 invalido');
        }

        if(!video){
            throw Error('Elemento de video exigido');
        }

        this.engine=engine;
        this.video=video;
        this.callbacks=callbacks;

        if(
            !root.SonoBlockOpticalV023 ||
            typeof root.SonoBlockOpticalV023
                .OpticalDiagnostics!=='function'
        ){
            throw Error(
                'Modulo optico V023 indisponivel'
            );
        }

        this.optical=
            new root.SonoBlockOpticalV023
                .OpticalDiagnostics();

        this.observer=createObserver();

        this.previousCaptureTimestamp=null;
        this.roiDiscardedRows=0;

        this.stream=null;
        this.running=false;
        this.starting=false;
        this.inFlight=false;

        this.recognitionEnabled=false;
        this.recognitionRevision=0;
        this.recognitionEvents=[];
        this.inferenceCount=0;
        this.skippedInferenceCount=0;
        this.discardedInferenceCount=0;

        this.generation=0;
        this.raf=null;

        this.roi={
            x:0.5,
            y:0.5,
            size:1
        };

        this.roiRevision=0;

        this.canvas=document.createElement(
            'canvas'
        );

        this.canvas.width=W;
        this.canvas.height=H;

        this.ctx=this.canvas.getContext(
            '2d',
            {willReadFrequently:true}
        );

        if(!this.ctx){
            throw Error('Canvas indisponivel');
        }

        this.rows=[];
        this.frameCount=0;
        this.lastMediaTime=-1;
        this.startedAt=0;

        this.latest=null;
    }

    setRecognition(enabled,reason='manual'){

        if(typeof enabled!=='boolean'){
            throw Error('Estado de reconhecimento invalido');
        }

        if(enabled && !this.running){
            throw Error('Inicie a camera primeiro');
        }

        if(enabled===this.recognitionEnabled){
            return this.recognitionEnabled;
        }

        this.recognitionEnabled=enabled;
        this.recognitionRevision++;

        this.latest=null;

        this.optical.reset();
        this.previousCaptureTimestamp=null;

        this.recognitionEvents.push({
            enabled,
            reason,
            timestamp:performance.now(),
            frame:this.frameCount,
            roiRevision:this.roiRevision,
            recognitionRevision:this.recognitionRevision
        });

        this.callbacks.onClear?.();

        this.callbacks.onRecognition?.({
            enabled,
            reason,
            revision:this.recognitionRevision
        });

        return this.recognitionEnabled;
    }

    setROI(roi){

        this.roi=validateROI(roi);

        this.roiRevision++;

        this.setRecognition(false,'roi_changed');

        this.optical.reset();

        this.previousCaptureTimestamp=null;

        this.roiDiscardedRows+=this.rows.length;

        this.rows=[];

        this.latest=null;

        this.callbacks.onClear?.();

        return {...this.roi};
    }

    async start(){

        if(
            this.running ||
            this.starting ||
            this.inFlight
        ){
            throw Error('Motor Live ocupado');
        }

        if(!this.engine.session ||
           !this.engine.config){
            throw Error('Carregue a V027 primeiro');
        }

        if(!navigator.mediaDevices?.getUserMedia){
            throw Error('Camera indisponivel');
        }

        this.starting=true;

        const token=++this.generation;

        let stream=null;

        try{

            stream=await navigator.mediaDevices
                .getUserMedia({

                    audio:false,

                    video:{
                        facingMode:{
                            ideal:'environment'
                        },
                        width:{ideal:1280},
                        height:{ideal:720}
                    }
                });

            if(token!==this.generation){

                stream.getTracks().forEach(
                    t=>t.stop()
                );

                return;
            }

            this.stream=stream;

            this.video.muted=true;
            this.video.playsInline=true;
            this.video.autoplay=true;

            this.video.srcObject=stream;

            await this.video.play();

            if(token!==this.generation){
                return;
            }

            if(!this.video.videoWidth ||
               !this.video.videoHeight){
                throw Error('Video sem dimensoes');
            }

            this.rows=[];
            this.frameCount=0;

            this.recognitionEnabled=false;
            this.recognitionRevision++;
            this.recognitionEvents=[];
            this.inferenceCount=0;
            this.skippedInferenceCount=0;
            this.discardedInferenceCount=0;

            this.optical.reset();

            this.observer=createObserver();

            this.previousCaptureTimestamp=null;
            this.roiDiscardedRows=0;
            this.lastMediaTime=-1;
            this.latest=null;

            this.startedAt=performance.now();

            this.running=true;

            for(const track of stream.getTracks()){

                track.addEventListener(
                    'ended',
                    ()=>{

                        if(token===this.generation){
                            this.stop();
                        }
                    },
                    {once:true}
                );
            }

            const settings=
                stream.getVideoTracks()[0]
                    ?.getSettings() || {};

            this.callbacks.onStatus?.({
                state:'running',
                recognitionEnabled:false,
                width:this.video.videoWidth,
                height:this.video.videoHeight,
                cameraSettings:settings
            });

            this.schedule(token);

        }catch(e){

            if(token===this.generation){

                this.stop();

                this.callbacks.onError?.(
                    e.message
                );
            }

            throw e;

        }finally{

            this.starting=false;
        }
    }

    schedule(token){

        if(
            !this.running ||
            token!==this.generation ||
            this.raf!==null
        ){
            return;
        }

        this.raf=requestAnimationFrame(()=>{

            this.raf=null;

            this.tick(token);
        });
    }

    async tick(token){

        if(
            !this.running ||
            token!==this.generation
        ){
            return;
        }

        if(this.inFlight){

            this.schedule(token);

            return;
        }

        if(
            this.video.readyState<2 ||
            this.video.currentTime===
                this.lastMediaTime
        ){
            this.schedule(token);

            return;
        }

        this.inFlight=true;

        const t0=performance.now();

        const revision=this.roiRevision;

        const recognitionRevision=
            this.recognitionRevision;

        const recognitionEnabled=
            this.recognitionEnabled;

        try{

            const rect=roiRect(
                this.video.videoWidth,
                this.video.videoHeight,
                this.roi
            );

            this.lastMediaTime=
                this.video.currentTime;

            this.ctx.imageSmoothingEnabled=true;

            this.ctx.drawImage(
                this.video,
                rect.x,
                rect.y,
                rect.width,
                rect.height,
                0,0,W,H
            );

            const rgba=this.ctx.getImageData(
                0,0,W,H
            ).data;

            const gray=rgbaToGray(rgba);

            let result=null;

            if(recognitionEnabled){

                this.inferenceCount++;

                result=await this.engine.infer(gray);

            }else{

                this.skippedInferenceCount++;
            }

            // Descartar inferencia antiga se
            // a camera parou ou a ROI mudou.

            if(
                !this.running ||
                token!==this.generation ||
                revision!==this.roiRevision ||
                recognitionRevision!==
                    this.recognitionRevision
            ){
                if(result!==null){
                    this.discardedInferenceCount++;
                }

                return;
            }

            const areas=result
                ? maskAreas(result.masks)
                : null;

            const opticalStart=performance.now();

            const opticalMetrics=
                this.optical.measure(gray);

            const opticalMs=
                performance.now()-opticalStart;

            const observerStart=
                performance.now();

            const {
                observation,
                observerError
            }=evaluateObservation(
                this.observer,
                opticalMetrics
            );

            const observerMs=
                performance.now()-observerStart;

            const frameIntervalMs=
                this.previousCaptureTimestamp===null
                    ? null
                    : t0-this.previousCaptureTimestamp;

            this.previousCaptureTimestamp=t0;

            const t1=performance.now();

            this.frameCount++;

            const row={
                timestamp:t1,
                frame:this.frameCount,
                recognitionEnabled,
                recognitionRevision,
                inferencePerformed:result!==null,
                inferenceMs:result
                    ? result.inferenceMs : null,
                engineMs:result
                    ? result.totalMs : null,
                endToEndMs:t1-t0,
                opticalMs,
                optical:{...opticalMetrics},
                observer:copyObservation(
                    observation
                ),
                observerMs,
                observerError,
                frameIntervalMs,
                captureTimestamp:t0,
                roiRevision:revision,
                conflicts:result ? result.conflicts : null,
                areas
            };

            // Somente telemetria numerica.
            // Janela movel de 1200 quadros.

            this.rows.push(row);

            if(this.rows.length>1200){
                this.rows.shift();
            }

            // A imagem e as mascaras pertencem
            // exatamente ao mesmo quadro.

            this.latest={
                frame:this.frameCount,
                image:gray,
                masks:result ? result.masks : null,
                recognitionEnabled,
                recognitionRevision,
                inferencePerformed:result!==null,
                roi:rect,
                areas,
                conflicts:result ? result.conflicts : null,
                captureTimestamp:t0,
                completedTimestamp:t1,
                optical:{...opticalMetrics},
                opticalMs,
                observer:copyObservation(
                    observation
                ),
                observerMs,
                observerError,
                frameIntervalMs,
                roiRevision:revision
            };

            this.callbacks.onFrame?.(
                this.latest,
                this.getMetrics()
            );

        }catch(e){

            if(token===this.generation){

                this.stop();

                this.callbacks.onError?.(
                    e.message
                );
            }

        }finally{

            this.inFlight=false;

            if(
                this.running &&
                token===this.generation
            ){
                this.schedule(token);
            }
        }
    }

    getMetrics(){

        return {
            ...summarize(this.rows),

            opticalObserver:
                summarizeObserver(this.rows),

            observerModuleAvailable:
                this.observer!==null,

            latestObservation:
                copyObservation(
                    this.latest?.observer
                ),

            latestObserverMs:
                this.latest?.observerMs
                    ?? null,

            latestObserverError:
                this.latest?.observerError
                    ?? null,

            totalFrames:this.frameCount,
            running:this.running,
            inFlight:this.inFlight,
            roi:{...this.roi},
            recognitionEnabled:
                this.recognitionEnabled,
            recognitionRevision:
                this.recognitionRevision,
            inferenceCount:this.inferenceCount,
            skippedInferenceCount:
                this.skippedInferenceCount,
            discardedInferenceCount:
                this.discardedInferenceCount,
            latestAreas:this.latest?.areas
                ? [...this.latest.areas]
                : null
        };
    }

    exportTelemetry(){

        return {
            version:'0.24-experimental',
            model:'V027',
            syntheticModel:true,
            clinicalUse:false,
            temporalStabilization:false,
            imagesIncluded:false,
            masksIncluded:false,
            opticalDiagnostics:true,

            opticalObserver:true,

            opticalObserverProfile:
                'intermediario',

            opticalObserverConfigSha256:
                'c577ebd79a83bd9fd4e221183d4bed7a30b35d3d309e0e0fb8ad551d16bb3d09',

            opticalObserverObservationOnly:
                true,

            opticalObserverIndependentValidation:
                false,

            automaticRecognitionControl:false,

            automaticImageRejection:false,
            telemetryCapacity:1200,
            manualRecognitionControl:true,
            recognitionEnabled:
                this.recognitionEnabled,
            recognitionRevision:
                this.recognitionRevision,
            recognitionEvents:
                this.recognitionEvents.map(
                    event=>({...event})
                ),
            inferenceCount:this.inferenceCount,
            skippedInferenceCount:
                this.skippedInferenceCount,
            discardedInferenceCount:
                this.discardedInferenceCount,
            roiDiscardedRows:this.roiDiscardedRows,
            roiRevision:this.roiRevision,
            totalFrames:this.frameCount,
            metrics:this.getMetrics(),
            rows:this.rows.map(r=>({
                ...r,
                areas:r.areas
                    ? [...r.areas] : null,
                optical:{...r.optical},

                observer:copyObservation(
                    r.observer
                )
            }))
        };
    }

    stop(){

        this.generation++;

        this.running=false;

        this.setRecognition(false,'camera_stopped');

        this.optical.reset();

        this.previousCaptureTimestamp=null;

        if(this.raf!==null){

            cancelAnimationFrame(this.raf);

            this.raf=null;
        }

        if(this.stream){

            this.stream.getTracks().forEach(
                track=>track.stop()
            );
        }

        this.stream=null;

        this.video.pause();

        this.video.srcObject=null;

        this.latest=null;

        this.lastMediaTime=-1;

        this.ctx.clearRect(0,0,W,H);

        this.callbacks.onClear?.();

        this.callbacks.onStatus?.({
            state:'stopped'
        });

        return this.getMetrics();
    }
}

root.SonoBlockLiveV024=Object.freeze({

    version:'0.24-experimental',

    clinicalUse:false,

    LiveEngine,

    validateROI,

    roiRect,

    rgbaToGray,

    maskAreas,

    summarize,

    opticalObserverIntegrated:true,

    opticalObserverObservationOnly:true,

    automaticRecognitionControl:false,

    automaticImageRejection:false,

    unavailableObservation,

    copyObservation,

    createObserver,

    evaluateObservation,

    summarizeObserver
});

})(globalThis);
