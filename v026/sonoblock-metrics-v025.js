
(function(root){

'use strict';

const VERSION='V025-M01';

const CAPACITY=1200;

function projectRow(row){

    if(!row || typeof row!=='object'){
        throw Error('Registro invalido');
    }

    const observation=row.regional?.observation;

    const available=observation?.available===true;

    const regionalAlerts=new Array(16).fill(0);

    if(available){

        if(!Array.isArray(observation.regions)){
            throw Error('Regioes invalidas');
        }

        for(const region of observation.regions){

            if(
                Number.isInteger(region.index) &&
                region.index>=0 &&
                region.index<16 &&
                region.alert===true
            ){
                regionalAlerts[region.index]++;
            }
        }
    }

    return {

        timestamp:row.timestamp,

        inferenceMs:row.inferenceMs,

        engineMs:row.engineMs,

        endToEndMs:row.endToEndMs,

        observerMs:row.observerMs,

        observerState:row.observer?.state,

        observerError:
            row.observerError!==null &&
            row.observerError!==undefined,

        regionalAvailable:available,

        regionalAlert:
            available &&
            observation.any_alert===true,

        regionalError:
            Boolean(row.regional?.error),

        regionalMs:row.regional?.totalMs,

        regionalAlerts
    };
}

function mean(sum,count){

    return count ? sum/count : null;
}

class MetricsWindow{

    constructor(capacity=CAPACITY){

        if(
            !Number.isInteger(capacity) ||
            capacity<1 ||
            capacity>CAPACITY
        ){
            throw Error('Capacidade invalida');
        }

        this.capacity=capacity;

        this.reset();
    }

    reset(){

        this._rows=[];
    }

    get size(){

        return this._rows.length;
    }

    append(row){

        const projected=projectRow(row);

        this._rows.push(projected);

        if(this._rows.length>this.capacity){

            this._rows.shift();
        }

        return this._rows.length;
    }

    snapshot(){

        const rows=this._rows;

        const n=rows.length;

        let inferenceSum=0;
        let inferenceCount=0;

        let engineSum=0;
        let engineCount=0;

        let endToEndSum=0;
        let endToEndCount=0;

        let observerSum=0;
        let observerCount=0;

        let regionalSum=0;
        let regionalCount=0;

        let observerErrors=0;

        let regionalAvailable=0;
        let regionalAlertFrames=0;
        let regionalErrors=0;

        const states={

            unavailable:0,

            no_alert:0,

            attention:0,

            multiple_alerts:0
        };

        const regionAlertCounts=
            new Array(16).fill(0);

        const times=[];

        for(const row of rows){

            if(Number.isFinite(row.inferenceMs)){

                inferenceSum+=row.inferenceMs;

                inferenceCount++;
            }

            if(Number.isFinite(row.engineMs)){

                engineSum+=row.engineMs;

                engineCount++;
            }

            if(Number.isFinite(row.endToEndMs)){

                endToEndSum+=row.endToEndMs;

                endToEndCount++;
            }

            // Preservar exatamente o conjunto de
            // valores usado pelo P95 original.

            times.push(row.endToEndMs);

            if(Number.isFinite(row.observerMs)){

                observerSum+=row.observerMs;

                observerCount++;
            }

            if(
                Object.prototype.hasOwnProperty.call(
                    states,
                    row.observerState
                )
            ){

                states[row.observerState]++;
            }

            if(row.observerError){

                observerErrors++;
            }

            if(Number.isFinite(row.regionalMs)){

                regionalSum+=row.regionalMs;

                regionalCount++;
            }

            if(row.regionalError){

                regionalErrors++;
            }

            if(row.regionalAvailable){

                regionalAvailable++;

                if(row.regionalAlert){

                    regionalAlertFrames++;
                }

                for(let i=0;i<16;i++){

                    regionAlertCounts[i]+=
                        row.regionalAlerts[i];
                }
            }
        }

        times.sort((a,b)=>a-b);

        const duration=n
            ? rows[n-1].timestamp-rows[0].timestamp
            : 0;

        const fps=n>1 && duration>0
            ? 1000*(n-1)/duration
            : 0;

        const available=

            states.no_alert+

            states.attention+

            states.multiple_alerts;

        const alerts=

            states.attention+

            states.multiple_alerts;

        const globalSummary={

            frames:n,

            fps,

            inferenceMeanMs:n
                ? mean(inferenceSum,inferenceCount)
                : 0,

            engineMeanMs:n
                ? mean(engineSum,engineCount)
                : 0,

            endToEndMeanMs:n
                ? mean(endToEndSum,endToEndCount)
                : 0,

            endToEndP95Ms:n
                ? times[Math.ceil(n*0.95)-1]
                : 0
        };

        const opticalObserver={

            frames:n,

            availableFrames:available,

            unavailableFrames:states.unavailable,

            alertFrames:alerts,

            alertRate:available
                ? alerts/available
                : null,

            states,

            errors:observerErrors,

            meanMs:mean(observerSum,observerCount)
        };

        const regionalObserver={

            frames:n,

            availableFrames:regionalAvailable,

            unavailableFrames:n-regionalAvailable,

            alertFrames:regionalAlertFrames,

            alertRate:regionalAvailable
                ? regionalAlertFrames/regionalAvailable
                : null,

            errors:regionalErrors,

            meanMs:mean(regionalSum,regionalCount),

            regionAlertCounts,

            observationOnly:true,

            clinicalUse:false
        };

        return {

            globalSummary,

            opticalObserver,

            regionalObserver
        };
    }
}

root.SonoBlockMetricsV025=Object.freeze({

    version:VERSION,

    capacity:CAPACITY,

    MetricsWindow,

    projectRow,

    observationOnly:true,

    automaticRecognitionControl:false,

    temporalStabilization:false,

    clinicalUse:false
});

})(typeof globalThis!=='undefined'
    ? globalThis
    : window);
