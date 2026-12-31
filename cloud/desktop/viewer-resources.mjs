// Only the display transport is leased. Browser pages and scripts are never stopped here.
export class ViewerResources {
  constructor({start,stop,observe,graceMs=3000}){this.start=start;this.stop=stop;this.observe=observe;this.graceMs=graceMs;this.count=0;this.resource=null;this.queue=Promise.resolve();this.timer=null;this.closed=false;}
  serial(fn){const p=this.queue.then(fn);this.queue=p.catch(()=>{});return p;}
  async acquire(){
    if(this.closed)throw Error('Viewer service closed');clearTimeout(this.timer);this.count++;
    let released=false;
    const release=()=>{if(released)return;released=true;this.count--;if(!this.count){void this.observe(false).catch(()=>{});this.timer=setTimeout(()=>{void this.serial(async()=>{if(!this.count&&this.resource){const r=this.resource;this.resource=null;await this.stop(r);}});},this.graceMs);this.timer.unref?.();}};
    try{await this.serial(async()=>{if(!this.resource)this.resource=await this.start();});if(this.closed)throw Error('Viewer service closed');await this.observe(true);return release;}
    catch(error){release();throw error;}
  }
  async close(){this.closed=true;clearTimeout(this.timer);await this.serial(async()=>{if(this.resource){const r=this.resource;this.resource=null;await this.stop(r);}});}
}
