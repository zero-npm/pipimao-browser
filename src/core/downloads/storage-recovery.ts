/** Only a destination-creation failure, before network dispatch, may offer another destination. */
export const publicStorageUnavailable = 'PIPIMAO_PUBLIC_STORAGE_UNAVAILABLE:';
export async function startWithStorageRecovery(
  input: {action:string;destination:string;directory:string},
  port: {start(localFallback:boolean):Promise<void>;confirmLocal():Promise<boolean>;cancel():Promise<void>},
):Promise<void>{
  try{await port.start(false);}
  catch(error){
    if(input.action!=='retry'||input.destination||input.directory.startsWith('content://')||
      !(error instanceof Error)||!error.message.startsWith(publicStorageUnavailable))throw error;
    if(!await port.confirmLocal()){await port.cancel();return;}
    await port.start(true);
  }
}
