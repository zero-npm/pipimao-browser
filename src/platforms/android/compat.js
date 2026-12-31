if (!Array.prototype.at) Object.defineProperty(Array.prototype,'at',{value:function(index){index=Math.trunc(index)||0;return this[index<0?this.length+index:index];}});
if (!String.prototype.at) Object.defineProperty(String.prototype,'at',{value:function(index){index=Math.trunc(index)||0;return this[index<0?this.length+index:index];}});
// Trusted service document only. Native Handler timers keep the scheduler independent
// of Activity visibility; the user-visible foreground service owns their lifetime.
if (!Object.hasOwn) Object.hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
if (!globalThis.structuredClone) globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));
if (!crypto.randomUUID) crypto.randomUUID = () => {
  const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const text=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');return `${text.slice(0,8)}-${text.slice(8,12)}-${text.slice(12,16)}-${text.slice(16,20)}-${text.slice(20)}`;
};
if (!AbortSignal.prototype.throwIfAborted) AbortSignal.prototype.throwIfAborted=function(){if(this.aborted)throw this.reason||Error('操作已取消');};
