
(function(root){

    'use strict';

    const VERSION='V025-R01';

    function getCodec(){

        const codec=
            root.SonoBlockTelemetryV025;

        if(!codec ||
           codec.version!==VERSION ||
           typeof codec.encode!=='function' ||
           typeof codec.decode!=='function'){

            throw new Error(
                'Compactador indisponivel'
            );
        }

        return codec;
    }

    function validateTelemetry(value){

        if(!value ||
           typeof value!=='object' ||
           Array.isArray(value) ||
           !Array.isArray(value.rows)){

            throw new Error(
                'Telemetria invalida'
            );
        }

        if(value.clinicalUse!==false ||
           value.imagesIncluded!==false ||
           value.masksIncluded!==false){

            throw new Error(
                'Contrato experimental invalido'
            );
        }

        return value;
    }

    function prepare(live,options={}){

        const mode=options.mode===undefined
            ? 'standard'
            : options.mode;

        if(mode!=='standard' &&
           mode!=='compact'){

            throw new Error(
                'Modo de exportacao invalido'
            );
        }

        if(!live ||
           typeof live.exportTelemetry
                !=='function'){

            throw new Error(
                'Motor Live invalido'
            );
        }

        // A exportacao deve ocorrer fora
        // do ciclo ativo de captura.

        if(live.running!==false ||
           live.inFlight!==false){

            throw new Error(
                'Pare a camera e aguarde '+
                'a conclusao do processamento'
            );
        }

        const t0=performance.now();

        // Capturar apenas uma vez.

        const telemetry=validateTelemetry(
            live.exportTelemetry()
        );

        const originalText=
            JSON.stringify(telemetry);

        const original=
            JSON.parse(originalText);

        let text=originalText;

        if(mode==='compact'){

            text=JSON.stringify(
                getCodec().encode(original)
            );
        }

        const encoder=new TextEncoder();

        const originalBytes=
            encoder.encode(originalText).length;

        const exportedBytes=
            encoder.encode(text).length;

        return {

            version:VERSION,

            mode,

            filename:mode==='compact'
                ? 'SonoBlock_V025_Telemetry_Compact.json'
                : 'SonoBlock_V025_Telemetry.json',

            mimeType:'application/json',

            text,

            originalBytes,

            exportedBytes,

            reductionPercent:
                100*(1-exportedBytes/originalBytes),

            frames:original.rows.length,

            preparationMs:
                performance.now()-t0,

            imagesIncluded:false,

            masksIncluded:false,

            clinicalUse:false
        };
    }

    function restore(text){

        if(typeof text!=='string'){

            throw new Error(
                'Conteudo JSON invalido'
            );
        }

        const parsed=JSON.parse(text);

        const value=parsed &&
            parsed.format===
                'SonoBlock_JSON_Schema_V025_R01'

            ? getCodec().decode(parsed)

            : parsed;

        return validateTelemetry(value);
    }

    root.SonoBlockExportV025=Object.freeze({

        version:VERSION,

        prepare,

        restore,

        requiresStoppedCapture:true,

        automaticRecognitionControl:false,

        temporalStabilization:false,

        clinicalUse:false
    });

})(globalThis);
