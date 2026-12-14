(function(root){
    'use strict';

    const W = 256;
    const H = 256;
    const N = W * H;
    const C = 5;

    const MODEL_SHA =
        'c1cd493da8b74d18405f6445a8685001c5132a7b1020207c043876234de4409e';

    const CONFIG_SHA =
        'f1762688007d129d0b1fc52411a6e730601cf8c635eb271af6c72ddc4173cfa8';

    function validateConfig(cfg){

        if(
            !cfg ||
            cfg.version !== 'V027' ||
            cfg.synthetic_only !== true ||
            cfg.clinical_use !== false ||
            cfg.normalization !== 255 ||
            cfg.activation !== 'sigmoid' ||
            cfg.connectivity !== 8 ||
            cfg.input_channels !== 1 ||
            cfg.output_channels !== C ||
            cfg.input_size?.join(',') !== '256,256' ||
            cfg.classes?.length !== C
        ){
            throw Error('Configuracao V027 invalida');
        }

        cfg.classes.forEach((cl,i)=>{
            if(
                cl.id !== i ||
                !Number.isFinite(cl.threshold) ||
                cl.threshold <= 0 ||
                cl.threshold >= 1 ||
                !Number.isInteger(cl.min_area) ||
                cl.min_area < 0 ||
                cl.min_area > N ||
                !/^#[0-9a-f]{6}$/i.test(cl.color)
            ){
                throw Error('Classe invalida: '+i);
            }
        });

        return cfg;
    }


    function filterArea(prob,threshold,area){

        if(prob.length!==N){
            throw Error('Canal invalido');
        }

        const t=Math.fround(threshold);
        const mask=new Uint8Array(N);

        for(let i=0;i<N;i++){
            mask[i]=prob[i]>=t?1:0;
        }

        if(area<=1)return mask;

        const queue=new Int32Array(N);

        // 0 = fundo
        // 1 = positivo ainda nao visitado
        // 2 = positivo visitado

        for(let i=0;i<N;i++){

            if(mask[i]!==1)continue;

            let head=0;
            let tail=1;

            queue[0]=i;
            mask[i]=2;

            while(head<tail){

                const k=queue[head++];

                const x=k&255;
                const y=k>>>8;

                const xmin=x>0?-1:0;
                const xmax=x<255?1:0;
                const ymin=y>0?-1:0;
                const ymax=y<255?1:0;

                for(let dy=ymin;dy<=ymax;dy++){

                    const row=k+dy*256;

                    for(let dx=xmin;dx<=xmax;dx++){

                        const j=row+dx;

                        if(mask[j]===1){
                            mask[j]=2;
                            queue[tail++]=j;
                        }
                    }
                }
            }

            if(tail<area){

                for(let j=0;j<tail;j++){
                    mask[queue[j]]=0;
                }
            }
        }

        for(let i=0;i<N;i++){
            mask[i]=mask[i]===2?1:0;
        }

        return mask;
    }


    function postprocess(prob,cfg){

        validateConfig(cfg);

        if(prob.length!==C*N){
            throw Error('Probabilidades invalidas');
        }

        const masks=cfg.classes.map((cl,c)=>
            filterArea(
                prob.subarray(c*N,(c+1)*N),
                cl.threshold,
                cl.min_area
            )
        );

        const thresholds=cfg.classes.map(
            cl=>Math.fround(cl.threshold)
        );

        const denominators=thresholds.map(
            t=>Math.fround(1-t)
        );

        const m0=masks[0];
        const m1=masks[1];
        const m2=masks[2];
        const m3=masks[3];
        const m4=masks[4];

        let conflicts=0;

        for(let i=0;i<N;i++){

            const count=
                m0[i]+m1[i]+m2[i]+m3[i]+m4[i];

            if(count<=1)continue;

            conflicts++;

            let winner=-1;
            let best=-Infinity;

            for(let c=0;c<C;c++){

                if(!masks[c][i])continue;

                const margin=Math.fround(
                    Math.fround(
                        prob[c*N+i]-thresholds[c]
                    )/denominators[c]
                );

                if(margin>best){
                    best=margin;
                    winner=c;
                }
            }

            for(let c=0;c<C;c++){
                masks[c][i]=c===winner?1:0;
            }
        }

        return {masks,conflicts};
    }

    function sigmoid(logits){

        if(logits.length!==C*N){
            throw Error('Dimensao de saida invalida');
        }

        return Float32Array.from(logits,x=>{

            if(!Number.isFinite(x)){
                throw Error('Logit nao finito');
            }

            return 1/(1+Math.exp(-x));
        });
    }

    async function verifiedFetch(url,expected){

        const r=await fetch(url,{
            cache:'no-cache'
        });

        if(!r.ok){
            throw Error('HTTP '+r.status+': '+url);
        }

        const data=await r.arrayBuffer();

        const digest=await crypto.subtle.digest(
            'SHA-256',data
        );

        const sha=Array.from(
            new Uint8Array(digest),
            x=>x.toString(16).padStart(2,'0')
        ).join('');

        if(sha!==expected){
            throw Error('SHA256 divergente: '+url);
        }

        return data;
    }

    class Engine{

        constructor(){
            this.session=null;
            this.config=null;
            this.busy=false;
        }

        async load(base='./'){

            if(this.busy){
                throw Error('Motor ocupado');
            }

            this.busy=true;

            let next=null;

            try{

                if(!root.ort){
                    throw Error('ONNX Runtime indisponivel');
                }

                const cfgBytes=await verifiedFetch(
                    base+'SonoBlock_V027_Config_Final.json',
                    CONFIG_SHA
                );

                const cfg=validateConfig(
                    JSON.parse(
                        new TextDecoder().decode(cfgBytes)
                    )
                );

                const model=await verifiedFetch(
                    base+'SonoBlock_V027_MultiAnatomy.onnx',
                    MODEL_SHA
                );

                next=await root.ort.InferenceSession.create(
                    model,
                    {executionProviders:['wasm']}
                );

                if(
                    next.inputNames.join(',')!=='input' ||
                    next.outputNames.join(',')!=='logits'
                ){
                    throw Error('Modelo incompativel');
                }

                if(this.session){
                    await this.session.release();
                }

                this.session=next;
                this.config=cfg;
                next=null;

                return cfg;

            }finally{

                try{
                    if(next)await next.release();
                }finally{
                    this.busy=false;
                }
            }
        }

        async infer(image){

            if(!this.session||!this.config){
                throw Error('Carregue a V027 primeiro');
            }

            if(this.busy){
                throw Error('Motor ocupado');
            }

            if(
                !(image instanceof Uint8Array) ||
                image.length!==N
            ){
                throw Error('Imagem uint8 256x256 exigida');
            }

            this.busy=true;

            let input,out;

            const start=performance.now();

            try{

                const a=Float32Array.from(
                    image,x=>x/255
                );

                input=new root.ort.Tensor(
                    'float32',a,[1,1,H,W]
                );

                const t=performance.now();

                out=await this.session.run({
                    input:input
                });

                const inferenceMs=performance.now()-t;

                const raw=out.logits;

                if(
                    !raw ||
                    raw.dims.join(',')!=='1,5,256,256'
                ){
                    throw Error('Saida V027 invalida');
                }

                const prob=sigmoid(raw.data);

                const result=postprocess(
                    prob,this.config
                );

                return {
                    masks:result.masks,
                    conflicts:result.conflicts,
                    probabilities:prob,
                    inferenceMs,
                    totalMs:performance.now()-start
                };

            }finally{

                try{
                    input?.dispose();

                    if(out){
                        Object.values(out).forEach(
                            x=>x.dispose()
                        );
                    }
                }finally{
                    this.busy=false;
                }
            }
        }

        async release(){

            if(this.busy){
                throw Error('Motor ocupado');
            }

            this.busy=true;

            try{
                if(this.session){
                    await this.session.release();
                }
                this.session=null;
                this.config=null;
            }finally{
                this.busy=false;
            }
        }
    }

    root.SonoBlockV027=Object.freeze({
        version:'V027',
        syntheticOnly:true,
        clinicalUse:false,
        Engine,
        validateConfig,
        filterArea,
        sigmoid,
        postprocess
    });

})(globalThis);
