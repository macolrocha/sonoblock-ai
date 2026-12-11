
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

    const mean=key=>rows.reduce(
        (sum,r)=>sum+r[key],0
    )/rows.length;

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

        this.previousCaptureTimestamp=null;
        this.roiDiscardedRows=0;

        this.stream=null;
        this.running=false;
        this.starting=false;
        this.inFlight=false;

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

    setROI(roi){

        this.roi=validateROI(roi);

        this.roiRevision++;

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

            this.optical.reset();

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

            const result=await this.engine.infer(
                gray
            );

            // Descartar inferencia antiga se
            // a camera parou ou a ROI mudou.

            if(
                !this.running ||
                token!==this.generation ||
                revision!==this.roiRevision
            ){
                return;
            }

            const areas=maskAreas(result.masks);

            const opticalStart=performance.now();

            const opticalMetrics=
                this.optical.measure(gray);

            const opticalMs=
                performance.now()-opticalStart;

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
                inferenceMs:result.inferenceMs,
                engineMs:result.totalMs,
                endToEndMs:t1-t0,
                opticalMs,
                optical:{...opticalMetrics},
                frameIntervalMs,
                captureTimestamp:t0,
                roiRevision:revision,
                conflicts:result.conflicts,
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
                masks:result.masks,
                roi:rect,
                areas,
                conflicts:result.conflicts,
                captureTimestamp:t0,
                completedTimestamp:t1,
                optical:{...opticalMetrics},
                opticalMs,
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
            totalFrames:this.frameCount,
            running:this.running,
            inFlight:this.inFlight,
            roi:{...this.roi},
            latestAreas:this.rows.length
                ? [...this.rows[
                    this.rows.length-1
                ].areas]
                : [0,0,0,0,0]
        };
    }

    exportTelemetry(){

        return {
            version:'0.23-experimental',
            model:'V027',
            syntheticModel:true,
            clinicalUse:false,
            temporalStabilization:false,
            imagesIncluded:false,
            masksIncluded:false,
            opticalDiagnostics:true,
            automaticImageRejection:false,
            telemetryCapacity:1200,
            roiDiscardedRows:this.roiDiscardedRows,
            roiRevision:this.roiRevision,
            totalFrames:this.frameCount,
            metrics:this.getMetrics(),
            rows:this.rows.map(r=>({
                ...r,
                areas:[...r.areas],
                optical:{...r.optical}
            }))
        };
    }

    stop(){

        this.generation++;

        this.running=false;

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

root.SonoBlockLiveV023=Object.freeze({

    version:'0.23-experimental',

    clinicalUse:false,

    LiveEngine,

    validateROI,

    roiRect,

    rgbaToGray,

    maskAreas,

    summarize
});

})(globalThis);
