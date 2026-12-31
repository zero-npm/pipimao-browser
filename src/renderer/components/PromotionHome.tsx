import {useEffect,useState} from 'react';
import {promotionRows,readPromotionFeed} from '../../shared/promotions.mjs';
import type {CSSProperties} from 'react';
import type {PromotionFeed} from '../../shared/promotions.mjs';

const storageKey='pipimao.home.promotions.v1';
const cacheLife=24*60*60*1000;
type Snapshot={time:number;feed:PromotionFeed};
let latest:Snapshot|null=null;
let pending:Promise<Snapshot>|undefined;

function cached(){
  try{
    if(!latest){
      const raw=JSON.parse(localStorage.getItem(storageKey)||'null');
      if(raw && Number.isFinite(raw.time))latest={time:raw.time,feed:readPromotionFeed(raw.feed)};
    }
    if(latest && Date.now()>=latest.time && Date.now()-latest.time<cacheLife)return latest;
  }catch{/* Storage may be unavailable. The live feed still works. */}
  return null;
}
function refresh(){
  if(!pending){
    pending=Promise.resolve().then(()=>window.pipimao.promotions()).then(value=>{
      latest={time:Date.now(),feed:readPromotionFeed(value)};
      try{localStorage.setItem(storageKey,JSON.stringify(latest));}catch{/* Keep the in-memory copy. */}
      return latest;
    }).finally(()=>{pending=undefined;});
  }
  return pending;
}

export function PromotionHome({open,privateMode,activation}:{open:(url:string)=>void;privateMode:boolean;activation:number}){
  const [snapshot,setSnapshot]=useState(cached);
  useEffect(()=>{
    let mounted=true;
    const update=()=>{
      if(document.hidden)return;
      void refresh().then(value=>{if(mounted)setSnapshot(value);},()=>{
        if(mounted)setSnapshot(cached());
      });
    };
    update();
    const timer=setInterval(update,60000);
    document.addEventListener('visibilitychange',update);
    window.addEventListener('online',update);
    return ()=>{mounted=false;clearInterval(timer);document.removeEventListener('visibilitychange',update);window.removeEventListener('online',update);};
  },[activation]);
  return <div className="page-scroll home-page promotion-home" data-testid="home-page">
    {privateMode && <p className="privacy-note">无痕窗口不会保存浏览历史。</p>}
    <nav className="promotion-links" aria-label="推广网站">
      {snapshot && promotionRows(snapshot.feed.items,snapshot.feed.columns,snapshot.feed.rowColumns).map((row,i)=>
      <div key={i} className="promotion-row" style={{'--columns':row.columns} as CSSProperties}>
      {row.items.map(ad=><a key={ad.id} href={ad.url} title={ad.title}
        onClick={event=>{event.preventDefault();open(ad.url);}}
        onAuxClick={event=>event.preventDefault()}><span>{ad.title}</span></a>)}</div>)}
    </nav>
  </div>;
}
