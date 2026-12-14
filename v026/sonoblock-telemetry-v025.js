
(function(root){

    'use strict';

    const FORMAT='SonoBlock_JSON_Schema_V025_R01';

    function encode(input){

        const schemas=[];
        const lookup=new Map();
        const active=new WeakSet();

        function visit(value){

            if(value===null){
                return null;
            }

            const type=typeof value;

            if(type==='string' ||
               type==='boolean'){
                return value;
            }

            if(type==='number'){

                if(!Number.isFinite(value)){
                    throw new Error(
                        'Numero nao finito'
                    );
                }

                if(Object.is(value,-0)){
                    throw new Error(
                        'Zero negativo nao suportado'
                    );
                }

                return value;
            }

            if(type!=='object'){

                throw new Error(
                    'Tipo nao suportado: '+type
                );
            }

            if(active.has(value)){

                throw new Error(
                    'Referencia circular'
                );
            }

            active.add(value);

            try{

                if(Array.isArray(value)){

                    const output=[-1];

                    for(let i=0;i<value.length;i++){

                        if(!Object.prototype
                            .hasOwnProperty
                            .call(value,i)){

                            throw new Error(
                                'Array esparso'
                            );
                        }

                        output.push(
                            visit(value[i])
                        );
                    }

                    return output;
                }

                const proto=
                    Object.getPrototypeOf(value);

                if(proto!==Object.prototype &&
                   proto!==null){

                    throw new Error(
                        'Objeto nao JSON'
                    );
                }

                const keys=Object.keys(value);

                const signature=
                    JSON.stringify(keys);

                let index=lookup.get(signature);

                if(index===undefined){

                    index=schemas.length;

                    schemas.push(keys);

                    lookup.set(
                        signature,index
                    );
                }

                return [

                    index,

                    ...keys.map(
                        key=>visit(value[key])
                    )
                ];

            }finally{

                active.delete(value);
            }
        }

        const data=visit(input);

        return {

            format:FORMAT,

            schemas,

            data
        };
    }

    function decode(envelope){

        if(!envelope ||
           envelope.format!==FORMAT ||
           !Array.isArray(envelope.schemas) ||
           !Object.prototype.hasOwnProperty
                .call(envelope,'data')){

            throw new Error(
                'Formato compactado invalido'
            );
        }

        const schemas=envelope.schemas;

        for(const keys of schemas){

            if(!Array.isArray(keys) ||
               !keys.every(
                   key=>typeof key==='string'
               ) ||
               new Set(keys).size!==keys.length){

                throw new Error(
                    'Esquema invalido'
                );
            }
        }

        function visit(value){

            if(value===null ||
               typeof value==='string' ||
               typeof value==='boolean'){

                return value;
            }

            if(typeof value==='number'){

                if(!Number.isFinite(value) ||
                   Object.is(value,-0)){

                    throw new Error(
                        'Numero invalido'
                    );
                }

                return value;
            }

            if(!Array.isArray(value) ||
               value.length===0){

                throw new Error(
                    'Registro compactado invalido'
                );
            }

            const index=value[0];

            if(index===-1){

                return value.slice(1).map(visit);
            }

            if(!Number.isInteger(index) ||
               index<0 ||
               index>=schemas.length){

                throw new Error(
                    'Indice de esquema invalido'
                );
            }

            const keys=schemas[index];

            if(value.length!==keys.length+1){

                throw new Error(
                    'Quantidade de campos invalida'
                );
            }

            return Object.fromEntries(

                keys.map((key,i)=>[

                    key,

                    visit(value[i+1])
                ])
            );
        }

        return visit(envelope.data);
    }

    root.SonoBlockTelemetryV025=Object.freeze({

        version:'V025-R01',

        format:FORMAT,

        encode,

        decode,

        numericPrecisionModified:false,

        clinicalUse:false
    });

})(globalThis);
