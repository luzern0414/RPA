const protectedStreams=new WeakSet();
export function protectOutput(stream){
 if(!stream||protectedStreams.has(stream))return;
 protectedStreams.add(stream);
 stream.on('error',error=>{if(error.code!=='EPIPE')throw error;});
}
protectOutput(process.stdout);protectOutput(process.stderr);
