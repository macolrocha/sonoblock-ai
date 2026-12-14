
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


// Observador regional V025-R01.
// Exclusivamente informativo.

const REGIONAL_CONFIG_V025 = {"project":"SonoBlock AI","version":"0.25-experimental","classifier_version":"V025-R01","name":"Regional Optical Observer","status":"frozen_before_reserved_test","strategy":"B_relative","profile":"balanced","observation_only":true,"synthetic_only":true,"clinical_use":false,"clinical_validation":false,"input":{"width":256,"height":256,"grid_rows":4,"grid_columns":4,"region_count":16,"region_width":64,"region_height":64,"regional_module_sha256":"4eb2aa1372f77adf4c6fe09309e3bd2f03c6795efe8cde82fd896d58b790b7fc"},"features":{"count":7,"order":["relative_mean_intensity","relative_std_intensity","relative_intensity_p05","relative_intensity_p95","relative_dark_pixel_fraction","relative_bright_pixel_fraction","relative_log_laplacian"],"base_features":["mean_intensity","std_intensity","intensity_p05","intensity_p95","dark_pixel_fraction","bright_pixel_fraction","log_laplacian"],"laplacian_transform":"log1p","relative_transform":"regional_value_minus_same_frame_median","median_definition":"mean_of_two_middle_sorted_values_for_16_regions","paired_reference_required":false,"temporal_features_used":false},"normalization":{"method":"standard_scaler","mean":[9.363893484395083,5.2225557768247395,0.8470437017994858,21.848329048843187,0.006421714331619538,0.00023598168380462725,-0.03645334524938874],"scale":[19.527863809279097,10.399177182614137,14.590436800044234,38.408658762081366,0.02748813593890402,0.002218072325968823,0.4309797005539196]},"classifier":{"type":"logistic_regression","coefficient":[1.4052744490819,2.272746863491252,0.09196118506363585,2.1201981392343083,-0.1381100188615538,0.08062841293268994,-1.627954581560585],"intercept":-3.0801220583903097,"activation":"sigmoid","positive_class":1,"class_weight":"balanced","C":1.0,"solver":"lbfgs","max_iter":2000},"decision":{"threshold":0.7,"comparison":"greater_or_equal","output":"possible_local_optical_interference","score_is_calibrated_probability":false,"synthetic_support_target":0.25},"training":{"source":"development_only","source_images":20,"regions":389,"positive_regions":69,"negative_regions":320,"reference_duplicates_removed":true,"sklearn_version":"1.6.1","numpy_version":"2.4.6","random_state":25025},"development_oof_metrics":{"strategy":"B_relative","threshold":0.7,"tp":67,"fn":2,"fp":5,"tn":315,"sensitivity":0.9710144927536232,"specificity":0.984375,"precision":0.9305555555555556,"f1":0.9503546099290779,"normal_images":20,"normal_images_with_alert":2,"normal_image_alert_rate":0.1,"positive_images":44,"positive_images_detected":42,"positive_image_detection_rate":0.9545454545454546,"weak_regions_detected":22,"weak_region_response":0.171875,"outside_support_alerts":13,"outside_support_response":0.01703800786369594},"selection_performance_is_independent":false,"reserved_test":{"images":240,"source_images":10,"loaded":false,"evaluated":false,"used_for_calibration":false},"control":{"automatic_recognition_activation":false,"automatic_recognition_deactivation":false,"automatic_mask_suppression":false,"anatomical_mask_modification":false,"temporal_stabilization":false,"preserve_physiological_motion":true},"provenance":{"V025_Regional_Development_Metrics.csv":"d5386f5f72539ae3049cdad23657db8f8b8467cee0332247fa81d239bf091b0f","V025_Regional_Discrimination_Report.json":"cfd3baa8ed9a3b703a590db6eb544b08e036258d34a8d2ff4a0bc6d0fb4a6ffe","V025_Regional_Operating_Points_Report.json":"c45f5b52c2c109aeca8078f85d96eea2646582cf8db6bec6c9ac09020d5353bd","V025_Architecture.json":"acae142da6759f92c0d74d98bbf47ee34111f688bfbc1e66fb08fdbf1ea37e96","sonoblock-regional-v025.js":"4eb2aa1372f77adf4c6fe09309e3bd2f03c6795efe8cde82fd896d58b790b7fc"}};

const REGIONAL_CONFIG_SHA256_V025 =
    '5f410f2bfb9cbd2c5e854cbcfd248fda4c83f9ccddad277bd6f10512deb57314';

function copyRegionalV025(value){

    return value == null
        ? null
        : JSON.parse(JSON.stringify(value));
}

function createRegionalV025(){

    try{

        const diagnosticsModule =
            root.SonoBlockRegionalV025;

        const classifierModule =
            root.SonoBlockRegionalClassifierV025;

        if(
            typeof diagnosticsModule?.RegionalDiagnostics
                !== 'function' ||
            typeof classifierModule?.RegionalClassifier
                !== 'function'
        ){
            return {
                diagnostics:null,
                classifier:null,
                error:'regional_module_unavailable'
            };
        }

        return {
            diagnostics:
                new diagnosticsModule.RegionalDiagnostics(),

            classifier:
                new classifierModule.RegionalClassifier(
                    copyRegionalV025(REGIONAL_CONFIG_V025)
                ),

            error:null
        };

    }catch(e){

        return {
            diagnostics:null,
            classifier:null,
            error:String(e?.message || e)
        };
    }
}

function resetRegionalV025(state){

    try{

        state?.diagnostics?.reset();

    }catch(e){

        if(state){

            state.diagnostics=null;
            state.classifier=null;
            state.error='regional_reset_failed';
        }
    }
}

function unavailableRegionalV025(){

    return {
        available:false,
        state:'unavailable',
        version:'V025-R01',
        threshold:0.70,
        region_count:16,
        alert_count:null,
        any_alert:null,
        max_score:null,
        regions:[],
        observation_only:true,
        synthetic_only:true,
        score_is_calibrated_probability:false,
        automatic_recognition_control:false,
        clinical_use:false
    };
}

function evaluateRegionalV025(state,image){

    const started=performance.now();

    let diagnostics=null;
    let observation=unavailableRegionalV025();
    let error=null;
    let extractionMs=null;
    let classifierMs=null;

    try{

        if(!state?.diagnostics || !state?.classifier){

            throw Error(
                state?.error ||
                'regional_module_unavailable'
            );
        }

        const extractionStart=performance.now();

        diagnostics=state.diagnostics.analyze(image);

        extractionMs=
            performance.now()-extractionStart;

        const classifierStart=performance.now();

        const result=
            state.classifier.evaluate(diagnostics);

        classifierMs=
            performance.now()-classifierStart;

        if(
            result?.available!==true ||
            result.version!=='V025-R01' ||
            result.observation_only!==true ||
            result.clinical_use!==false ||
            result.automatic_recognition_control!==false ||
            result.region_count!==16 ||
            !Array.isArray(result.regions) ||
            result.regions.length!==16
        ){
            throw Error('regional_result_invalid');
        }

        observation=copyRegionalV025(result);

    }catch(e){

        error=String(e?.message || e);

        observation=unavailableRegionalV025();

        // Nao interrompe captura nem inferencia.
        // Evita comparar com um quadro anterior a falha.
        resetRegionalV025(state);
    }

    return {
        diagnostics:copyRegionalV025(diagnostics),
        observation,
        error,
        extractionMs,
        classifierMs,
        totalMs:performance.now()-started
    };
}

function summarizeRegionalV025(rows){

    const available=rows.filter(
        r=>r.regional?.observation?.available===true
    );

    const alerts=available.filter(
        r=>r.regional.observation.any_alert===true
    );

    const errors=rows.filter(
        r=>Boolean(r.regional?.error)
    );

    const times=rows
        .map(r=>r.regional?.totalMs)
        .filter(Number.isFinite);

    const regionAlertCounts=
        Array.from({length:16},()=>0);

    for(const row of available){

        for(const region of row.regional.observation.regions){

            if(
                Number.isInteger(region.index) &&
                region.index>=0 &&
                region.index<16 &&
                region.alert===true
            ){
                regionAlertCounts[region.index]++;
            }
        }
    }

    return {
        frames:rows.length,
        availableFrames:available.length,
        unavailableFrames:rows.length-available.length,
        alertFrames:alerts.length,

        alertRate:available.length
            ? alerts.length/available.length
            : null,

        errors:errors.length,

        meanMs:times.length
            ? times.reduce((a,b)=>a+b,0)/times.length
            : null,

        regionAlertCounts,

        observationOnly:true,
        clinicalUse:false
    };
}



// ============================================================
// Metricas reduzidas V025-M01
// A telemetria completa permanece como fonte principal.
// ============================================================

function disableReducedMetricsV025(live,error){

    live.reducedMetricsWindow=null;

    live.reducedMetricsError=String(
        error?.message || error ||
        'Modulo de metricas indisponivel'
    );

    live.reducedMetricsFailureCount++;
}

function resetReducedMetricsV025(live){

    live.reducedMetricsWindow=null;
    live.reducedMetricsError=null;

    try{

        const api=root.SonoBlockMetricsV025;

        if(
            !api ||
            api.version!=='V025-M01' ||
            api.capacity!==1200 ||
            api.clinicalUse!==false ||
            api.automaticRecognitionControl!==false ||
            api.temporalStabilization!==false ||
            typeof api.MetricsWindow!=='function'
        ){
            throw Error(
                'Modulo de metricas V025-M01 indisponivel'
            );
        }

        const window=new api.MetricsWindow(1200);

        if(
            window.size!==0 ||
            typeof window.append!=='function' ||
            typeof window.snapshot!=='function'
        ){
            throw Error('Janela reduzida invalida');
        }

        live.reducedMetricsWindow=window;

    }catch(error){

        disableReducedMetricsV025(live,error);
    }
}

function appendReducedMetricsV025(live,row){

    const window=live.reducedMetricsWindow;

    if(!window){
        return;
    }

    try{

        const size=window.append(row);

        if(
            size!==live.rows.length ||
            window.size!==live.rows.length
        ){
            throw Error(
                'Dessincronizacao da janela reduzida'
            );
        }

    }catch(error){

        disableReducedMetricsV025(live,error);
    }
}

function originalMetricsV025(live){

    return {

        globalSummary:summarize(live.rows),

        opticalObserver:summarizeObserver(live.rows),

        regionalObserver:summarizeRegionalV025(
            live.rows
        )
    };
}

function readReducedMetricsV025(live){

    const window=live.reducedMetricsWindow;

    if(window){

        try{

            if(window.size!==live.rows.length){

                throw Error(
                    'Tamanho da janela reduzida divergente'
                );
            }

            const snapshot=window.snapshot();

            if(
                !snapshot ||
                snapshot.globalSummary?.frames
                    !==live.rows.length ||
                snapshot.opticalObserver?.frames
                    !==live.rows.length ||
                snapshot.regionalObserver?.frames
                    !==live.rows.length ||
                !Array.isArray(
                    snapshot.regionalObserver
                        .regionAlertCounts
                ) ||
                snapshot.regionalObserver
                    .regionAlertCounts.length!==16
            ){
                throw Error(
                    'Snapshot reduzido invalido'
                );
            }

            return snapshot;

        }catch(error){

            disableReducedMetricsV025(live,error);
        }
    }

    return originalMetricsV025(live);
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

        this.regionalState=createRegionalV025();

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
        this.scheduler=null;
        this.failedInferenceCount=0;
        this.discardedFrameCount=0;
        this.telemetryDroppedRows=0;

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
        this.reducedMetricsFailureCount=0;
        resetReducedMetricsV025(this);
        this.frameCount=0;
        this.startedAt=0;

        this.latest=null;

        const api=root.SonoBlockSchedulerV025;

        if(!api ||
           typeof api.FrameScheduler!=='function'){
            throw Error('Agendador V025 indisponivel');
        }

        if(root.SonoBlockFrameV025?.revision
            !=='V025-R02'){
            throw Error('Identificador R02 obrigatorio');
        }

        this.scheduler=new api.FrameScheduler({

            video:this.video,

            isBusy:()=>Boolean(
                this.inFlight || this.engine.busy
            ),

            onFrame:(frame,context)=>this.tick(
                this.generation,frame,context
            ),

            onError:error=>{

                if(this.running){

                    this.stop();

                    this.callbacks.onError?.(
                        String(error?.message || error)
                    );
                }
            }
        });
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
        resetRegionalV025(this.regionalState);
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

        this.requireAcquisitionRelease();


        if(this.acquisition &&
           ['acquiring','completed'].includes(
               this.acquisition.state
           )){
            throw Error('ROI bloqueada nesta etapa');
        }


        this.roi=validateROI(roi);

        this.roiRevision++;

        this.setRecognition(false,'roi_changed');

        this.optical.reset();
        resetRegionalV025(this.regionalState);

        this.previousCaptureTimestamp=null;

        this.roiDiscardedRows+=this.rows.length;

        this.rows=[];
        resetReducedMetricsV025(this);

        this.latest=null;

        this.callbacks.onClear?.();

        return {...this.roi};
    }

    async start(){

        if(this.stream){
            throw Error('Camera ja ativa');
        }

        if(!this.acquisition){
            this.acquisition =
                new root.SonoBlockAcquisitionV026
                    .AcquisitionController();
        }


        if(
            this.running ||
            this.starting ||
            this.inFlight ||
            this.scheduler.activeWork!==null ||
            Boolean(this.engine.busy)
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

            this.acquisition.openPreview();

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
                state:'preview',
                recognitionEnabled:false,
                width:this.video.videoWidth,
                height:this.video.videoHeight,
                cameraSettings:settings
            });

            if(token!==this.generation){
                return;
            }

            // Preview: camera ativa sem registro.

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



    hasProtectedAcquisition(){

        const state=this.acquisition?.snapshot();

        return Boolean(
            state &&
            state.sessionId>0 &&
            !state.acquisitionActive &&
            state.endedAt!==null &&
            this.releasedSessionId!==state.sessionId
        );
    }

    getAcquisitionProtection(){

        const state=this.acquisition?.snapshot();

        return {
            protected:this.hasProtectedAcquisition(),
            sessionId:state?.sessionId ?? null,
            releasedSessionId:
                this.releasedSessionId ?? null,
            explicitReleaseRequired:true,
            persistentStorage:false,
            clinicalUse:false
        };
    }

    requireAcquisitionRelease(){

        if(this.hasProtectedAcquisition()){

            throw Error(
                'Aquisicao protegida: exporte os dados '+
                'e autorize a liberacao da sessao'
            );
        }
    }

    releaseAcquisition(sessionId,confirmation){

        if(this.running ||
           this.starting ||
           this.inFlight ||
           this.scheduler.activeWork!==null ||
           Boolean(this.engine.busy)){

            throw Error('Motor ocupado');
        }

        if(!this.hasProtectedAcquisition()){

            throw Error(
                'Nenhuma aquisicao protegida'
            );
        }

        const state=this.acquisition.snapshot();

        if(sessionId!==state.sessionId){

            throw Error('Sessao incorreta');
        }

        if(confirmation!=='LIBERAR_AQUISICAO'){

            throw Error(
                'Confirmacao explicita obrigatoria'
            );
        }

        this.releasedSessionId=sessionId;

        return this.getAcquisitionProtection();
    }

    startAcquisition(){

        this.requireAcquisitionRelease();


        if(!this.stream ||
           this.starting ||
           this.running ||
           this.inFlight ||
           this.scheduler.activeWork!==null ||
           Boolean(this.engine.busy)){
            throw Error('Motor indisponivel');
        }

        if(!this.acquisition ||
           !['preview','completed'].includes(
               this.acquisition.state
           )){
            throw Error('Estado de aquisicao invalido');
        }

        const tracks=this.stream.getVideoTracks();

        if(!tracks.length ||
           tracks.some(
               track=>track.readyState==='ended'
           )){
            throw Error('Camera indisponivel');
        }

        this.acquisition.start();

        this.finalizationRequest=null;

        try{

            this.rows=[];
            this.reducedMetricsFailureCount=0;
            resetReducedMetricsV025(this);
            this.frameCount=0;

            this.recognitionEnabled=false;
            this.recognitionRevision++;
            this.recognitionEvents=[];
            this.inferenceCount=0;
            this.skippedInferenceCount=0;
            this.discardedInferenceCount=0;
            this.failedInferenceCount=0;
            this.discardedFrameCount=0;
            this.telemetryDroppedRows=0;

            this.optical.reset();
            resetRegionalV025(this.regionalState);

            this.observer=createObserver();

            this.regionalState=createRegionalV025();

            this.previousCaptureTimestamp=null;
            this.roiDiscardedRows=0;
            this.latest=null;

            this.startedAt=performance.now();

            this.running=true;



            if(!this.scheduler.start()){
                throw Error('Falha ao iniciar agendador');
            }

        }catch(error){

            this.running=false;
            this.scheduler.stop();

            if(this.acquisition.canRecord()){
                this.acquisition.finish();
            }

            throw error;
        }

        this.callbacks.onStatus?.({
            state:'acquiring',
            recognitionEnabled:false
        });

        return this.acquisition.snapshot();
    }


    getFinalizationState(){

        const request=this.finalizationRequest;

        return {
            pending:Boolean(
                request &&
                this.acquisition?.canRecord()
            ),
            reason:request?.reason ?? null,
            requestedAt:request?.requestedAt ?? null,
            sessionId:request?.sessionId ?? null,
            telemetryCapacity:1200,
            retainedRows:this.rows.length,
            rollingWindow:false,
            clinicalUse:false
        };
    }

    requestFinishAcquisition(reason='manual'){

        if(!this.acquisition?.canRecord()){
            throw Error('Nenhuma aquisicao ativa');
        }

        if(!['manual','telemetry_capacity'].includes(reason)){
            throw Error('Motivo de finalizacao invalido');
        }

        if(this.finalizationRequest){
            return this.getFinalizationState();
        }

        const request={
            reason,
            requestedAt:performance.now(),
            sessionId:this.acquisition.sessionId,
            generation:this.generation
        };

        this.finalizationRequest=request;

        const complete=()=>{

            if(
                this.finalizationRequest!==request ||
                this.generation!==request.generation ||
                this.acquisition?.sessionId!==request.sessionId ||
                !this.acquisition?.canRecord()
            ){
                return;
            }

            if(
                this.inFlight ||
                this.scheduler.activeWork!==null ||
                Boolean(this.engine.busy)
            ){
                setTimeout(complete,25);
                return;
            }

            try{

                this.finishAcquisition();

            }catch(error){

                this.callbacks.onError?.(
                    error.message
                );
            }
        };

        complete();

        return this.getFinalizationState();
    }


    finishAcquisition(){

        if(!this.acquisition?.canRecord()){
            throw Error('Nenhuma aquisicao ativa');
        }

        if(this.inFlight ||
           this.scheduler.activeWork!==null ||
           Boolean(this.engine.busy)){
            throw Error('Aguarde o quadro em processamento');
        }

        this.running=false;
        this.scheduler.stop();

        this.acquisition.finish();

        this.setRecognition(
            false,
            'acquisition_finished'
        );

        this.callbacks.onStatus?.({
            state:'completed',
            recognitionEnabled:false
        });

        return this.acquisition.snapshot();
    }

    returnToPreview(){

        this.requireAcquisitionRelease();


        if(!this.stream){
            throw Error('Camera indisponivel');
        }

        const state=
            this.acquisition.returnToPreview();

        this.callbacks.onStatus?.({
            state:'preview',
            recognitionEnabled:false
        });

        return state;
    }

    markAcquisition(condition){

        if(this.finalizationRequest){
            throw Error(
                'Encerramento da aquisicao em andamento'
            );
        }


        return this.acquisition.mark(
            condition,
            this.frameCount
        );
    }

    getAcquisitionState(){

        return this.acquisition
            ? this.acquisition.snapshot()
            : null;
    }

    async tick(token,frame,context){

        if(
            this.finalizationRequest ||
            !this.running ||
            token!==this.generation ||
            !frame?.accepted ||
            typeof context?.isCurrent!=='function' ||
            !context.isCurrent() ||
            this.inFlight
        ){
            return;
        }

        this.inFlight=true;

        const t0=performance.now();

        const revision=this.roiRevision;

        const recognitionRevision=
            this.recognitionRevision;

        const recognitionEnabled=
            this.recognitionEnabled;

        const frameIdentity={
            mode:frame.mode ?? null,
            identifierType:frame.identifierType ?? null,
            identifierValue:frame.identifierValue ?? null,
            presentedFrames:frame.presentedFrames ?? null,
            mediaTime:frame.mediaTime ?? null,
            callbackTime:frame.callbackTime ?? null,
            presentedFrameGap:frame.presentedFrameGap ?? null,
            physicalCameraFrameIdentityGuaranteed:false
        };

        const isCurrent=()=>(
            this.running &&
            token===this.generation &&
            context.isCurrent() &&
            revision===this.roiRevision &&
            recognitionRevision===this.recognitionRevision
        );

        let inferenceStarted=false;
        let inferenceResolved=false;
        try{

            const rect=roiRect(
                this.video.videoWidth,
                this.video.videoHeight,
                this.roi
            );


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
                inferenceStarted=true;

                result=await this.engine.infer(gray);

                inferenceResolved=true;

            }else{

                this.skippedInferenceCount++;
            }

            if(!isCurrent()){

                this.discardedFrameCount++;

                if(inferenceStarted){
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

            const regional=evaluateRegionalV025(
                this.regionalState,
                gray
            );

            const frameIntervalMs=
                this.previousCaptureTimestamp===null
                    ? null
                    : t0-this.previousCaptureTimestamp;

            this.previousCaptureTimestamp=t0;

            const t1=performance.now();

            this.frameCount++;

            const row={
                frameIdentity:{...frameIdentity},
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
                regional:copyRegionalV025(regional),
                frameIntervalMs,
                captureTimestamp:t0,
                roiRevision:revision,
                conflicts:result ? result.conflicts : null,
                areas
            };

            // Somente telemetria numerica.
            // Capacidade experimental protegida.
// Nao descartar registros anteriores.

            this.rows.push(row);

            if(this.rows.length>=1200){

                this.requestFinishAcquisition(
                    'telemetry_capacity'
                );
            }

            appendReducedMetricsV025(this,row);

            // A imagem e as mascaras pertencem
            // exatamente ao mesmo quadro.

            this.latest={
                frameIdentity:{...frameIdentity},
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
                regional:copyRegionalV025(regional),
                frameIntervalMs,
                roiRevision:revision
            };

            this.callbacks.onFrame?.(
                this.latest,
                this.getMetrics()
            );

        }catch(e){

            if(inferenceStarted &&
               !inferenceResolved){
                this.failedInferenceCount++;
            }

            if(!isCurrent()){

                this.discardedFrameCount++;

                if(inferenceStarted){
                    this.discardedInferenceCount++;
                }

                return;
            }

            throw e;

        }finally{

            this.inFlight=false;
        }
    }

    getMetrics(){

        const summaries=readReducedMetricsV025(this);

        const capture=this.scheduler.snapshot();

        const elapsedMs=this.rows.length>1
            ? this.rows[this.rows.length-1].captureTimestamp
                -this.rows[0].captureTimestamp
            : 0;

        const processedFrameRate=elapsedMs>0
            ? 1000*(this.rows.length-1)/elapsedMs
            : null;

        return {
            ...summaries.globalSummary,

            regionalObserverIntegrated:true,

            regionalObserverAvailable:Boolean(
                this.regionalState?.diagnostics &&
                this.regionalState?.classifier
            ),

            regionalObserver:
                summaries.regionalObserver,

            latestRegional:
                copyRegionalV025(
                    this.latest?.regional
                ),

            captureScheduler:capture,

            captureMode:capture.mode,

            observedUniqueFrameRate:
                capture.identifier.observedUniqueRate ?? null,

            estimatedPresentedFrameRate:
                capture.identifier.estimatedPresentedRate ?? null,

            processedFrameRate,

            processedFrameRateScope:
                'retained_telemetry_window',

            physicalCameraSensorRateKnown:false,

            frameIdentityRevision:'V025-R02',

            discardedFrameCount:
                this.discardedFrameCount,

            failedInferenceCount:
                this.failedInferenceCount,

            telemetryDroppedRows:
                this.telemetryDroppedRows,

            opticalObserver:
                summaries.opticalObserver,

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
            version:'0.26-experimental',

            acquisition:
                this.getAcquisitionState(),

            acquisitionProtection:
                this.getAcquisitionProtection(),

            acquisitionFinalization:
                this.getFinalizationState(),

            motorRevision:'V026-R04',

            telemetryRetentionPolicy:
                'stop_at_capacity_no_rolling_discard',
            model:'V027',
            syntheticModel:true,

            frameSchedulerIntegrated:true,
            frameIdentityRevision:'V025-R02',
            regionalObserverIntegrated:true,
            regionalObserverObservationOnly:true,
            regionalObserverSyntheticOnly:true,
            regionalObserverIndependentPhysicalValidation:false,
            regionalObserverConfigSha256:
                REGIONAL_CONFIG_SHA256_V025,

            physicalCameraSensorRateKnown:false,
            physicalCameraFrameIdentityGuaranteed:false,
            visualSimilarityUsed:false,

            captureScheduler:this.scheduler.snapshot(),

            discardedFrameCount:this.discardedFrameCount,
            failedInferenceCount:this.failedInferenceCount,
            telemetryDroppedRows:this.telemetryDroppedRows,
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
                frameIdentity:{...r.frameIdentity},

                regional:copyRegionalV025(
                    r.regional
                ),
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

        this.acquisition?.closeCamera();

        this.generation++;

        this.running=false;

        this.setRecognition(false,'camera_stopped');

        this.optical.reset();
        resetRegionalV025(this.regionalState);

        this.previousCaptureTimestamp=null;

        this.scheduler.stop();

        if(this.stream){

            this.stream.getTracks().forEach(
                track=>track.stop()
            );
        }

        this.stream=null;

        this.video.pause();

        this.video.srcObject=null;

        this.latest=null;


        this.ctx.clearRect(0,0,W,H);

        this.callbacks.onClear?.();

        this.callbacks.onStatus?.({
            state:'stopped'
        });

        return this.getMetrics();
    }
}

root.SonoBlockLiveV026=Object.freeze({

    reducedMetricsIntegrated:true,
    reducedMetricsRevision:'V025-M01',
    reducedMetricsFallback:true,

    version:'0.26-experimental',

    frameSchedulerIntegrated:true,
    frameIdentityRevision:'V025-R02',
    regionalObserverIntegrated:true,
            regionalObserverObservationOnly:true,
            regionalObserverSyntheticOnly:true,
            regionalObserverIndependentPhysicalValidation:false,
            regionalObserverConfigSha256:
                REGIONAL_CONFIG_SHA256_V025,
    temporalStabilization:false,
    manualRecognitionControl:true,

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
