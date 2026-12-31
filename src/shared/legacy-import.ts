import {parseScriptFileText} from './script-files.ts';
import {normalizeRandomSettings} from './random-input.ts';
import {createDefaultScriptConfig,createClickTextStep,createSubmitFormStep,createFormInput,createNavigateUrlStep,createReloadPageStep,createRunLocalScriptStep,parseScriptConfig,maxScriptCycles} from './scripts.ts';
import type {ScriptConfig,ScriptStep} from './scripts.ts';
import {createAdvancedStep} from './advanced-scripts.ts';
import type {AdvancedType} from './advanced-scripts.ts';
export interface LegacyIssue {path:string;message:string;level:'error'|'warning'|'info'}
export interface LegacyConversion {config:ScriptConfig|null;files:Record<string,ScriptConfig>;issues:LegacyIssue[];sourceFormat:string}
export interface LegacyOptions {capInfinite?:boolean;allowPluginNetwork?:boolean;allowPluginWindows?:boolean}
const typeMap:Record<string,AdvancedType>={'脚本替换':'change-script','执行插件':'run-plugin','逻辑脚本-出现文字':'if-text','逻辑脚本-时间对比':'if-time','逻辑脚本-固定时间':'if-time','逻辑脚本-数值对比':'if-number','验证码图片识别':'captcha','数值对比':'compare-click','网页文字替换':'replace-text','网页源码替换':'replace-text','脚本暂停':'pause-script','脚本停止':'stop-script','新建窗口并执行脚本':'new-window','延时脚本':'delay','网页后退':'go-back','网页前进':'go-forward','点击图片':'click-image','脚本说明':'script-info','通知栏提醒':'script-notice','控制脚本开关':'control-enable','重置限制次数':'reset-limit','次数重置':'reset-limit'};
export function legacyRandomSettings(value:string){
  let pattern=value.startsWith('^')?value.slice(1):value;
  const trailing=/\\*$/.exec(pattern.slice(0,-1))?.[0].length||0;
  if(pattern.endsWith('$')&&trailing%2===0)pattern=pattern.slice(0,-1);
  let inClass=false;
  for(let i=0;i<pattern.length;i++){
    const c=pattern[i];
    if(c==='\\'){
      const next=pattern[++i];
      if(inClass||!next||!('dw\\[]{}().+*?^$|-'.includes(next)))throw Error('该正则转义暂不支持，请使用字符集及有界长度');
    }else if(c==='['){if(inClass||pattern[i+1]==='^')throw Error('该正则字符集暂不支持');inClass=true;}
    else if(c===']'){if(!inClass)throw Error('正则字符集括号无效');inClass=false;}
    else if(!inClass&&'.()|?*+^$'.includes(c))throw Error('该正则随机输入暂不支持，请使用字符集及有界长度');
  }
  if(inClass)throw Error('正则字符集括号未闭合');
  return normalizeRandomSettings({mode:'format',pattern});
}
export function convertLegacyText(text:string,options:LegacyOptions={}):LegacyConversion {
  const issues:LegacyIssue[]=[],files:Record<string,ScriptConfig>={};let sequence=0,visited=0;
  const issue=(path:string,message:string,level:LegacyIssue['level']='error')=>issues.push({path,message,level});
  if(typeof text!=='string'||new TextEncoder().encode(text).length>1024*1024)throw Error('脚本文件需为1 MiB以内明文');
  let raw:any,format='ZDS 逐行 JSON';
  const source=text.replace(/^\uFEFF/,'').trim();
  try{raw=JSON.parse(source);format='JSON';}catch{
    try{raw=source.split(/\r?\n/).filter(s=>s.trim()).map(s=>JSON.parse(s));}
    catch{throw Error('不是可识别的明文 JSON/ZDS。加密、授权限制或未知封装不能转换，请从原软件导出明文。');}
  }
  if(raw?.format==='pipimao-script-set'||raw?.version===1&&Array.isArray(raw.steps))return {config:parseScriptFileText(source),files,issues,sourceFormat:'皮皮猫 JSON'};
  function normalized(obj:any,path:string){
    if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error(path+'：脚本须为对象');
    const result:Record<string,any>={};
    for(const [key,value] of Object.entries(obj)){
      const clean=key.replace(/\s+/g,'').replace(/[:：]$/,'');
      if(Object.hasOwn(result,clean))throw Error(path+'：字段重复 '+clean);
      if(['__proto__','prototype','constructor'].includes(clean))throw Error('脚本包含非法字段');
      result[clean]=value;
    }
    return result;
  }
  function group(value:any,path:string,depth:number):ScriptConfig {
    if(depth>8)throw Error('内嵌脚本不能超过8层');
    const rows=Array.isArray(value)?value:[value],config=createDefaultScriptConfig();config.global.onError='continue';
    config.steps=[];
    for(let i=0;i<rows.length;i++){
      if(++visited>10000)throw Error('转换展开超过10000项');
      const where=path+'['+(i+1)+']',s=normalized(rows[i],where),used=new Set<string>();
      const take=(key:string,def:any='')=>{used.add(key);return Object.hasOwn(s,key)?s[key]:def;};
      const str=(key:string,def='')=>{const v=take(key,def);if(typeof v!=='string'&&typeof v!=='number')throw Error(key+'须为文字');return String(v);};
      const num=(key:string,def:number)=>{const v=take(key,def);if(v==='')return def;const n=typeof v==='number'?v:Number(v);if(!Number.isFinite(n))throw Error(key+'须为数值');return n;};
      const bool=(key:string,def=false)=>{const v=take(key,def);if(v===true||v===1||v==='true'||v==='1')return true;if(v===false||v===0||v==='false'||v==='0'||v==='')return false;throw Error(key+'须为开关');};
      const duration=()=>{const v=take('执行延迟',null),unit=str('时间单位','毫秒');if(v==null||v==='')return null;const units:Record<string,number>={'毫秒':1,'秒':1000,'分':60000,'分钟':60000,'小时':3600000};if(!Object.hasOwn(units,unit))throw Error('未知时间单位 '+unit);const n=Number(v)*units[unit];if(!Number.isSafeInteger(n)||n<0)throw Error('执行延迟无效');return n;};
      const reference=(value:any,label:string)=>{
        if(value==null||value==='')return '';
        if(typeof value==='string')return value;
        if(Object.keys(files).length>=31)throw Error('转换后的脚本文件不能超过32个');
        const name='__converted__/group-'+(++sequence)+'.json';files[name]=group(value,where+'.'+label,depth+1);return name;
      };
      const range=()=>{const after=str('在...之后'),before=str('在...之前');return {after,before,mode:after?(before?'between':'after'):(before?'before':'page')} as const;};
      const compare=(p:Record<string,any>)=>{
        Object.assign(p,range());p.index=num('多个筛选',1);
        const value=take('数值判断');
        if(typeof value!=='string')throw Error('数值判断须为 <、= 或 > 后跟数字的明文表达式');
        const m=/^\s*(<|>|=|小于|大于|等于)\s*([-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?)\s*$/i.exec(value);
        if(!m)throw Error('不支持的数值判断表达式');p.operator=['<','小于'].includes(m[1])?'lt':['>','大于'].includes(m[1])?'gt':'eq';p.value=Number(m[2]);
      };
      try{
        const kind=str('脚本类型');
        if(/加密|授权/.test(kind)||['加密','加密内容','授权用户','有效期'].some(k=>s[k]))throw Error('受保护脚本不能转换，需要原作者提供明文');
        if(kind==='全局变量'){
          if(i!==0)throw Error('全局配置必须位于第一行');
          const delay=duration();if(delay!==null)config.global.intervalMs=delay;
          let cycles=num('循环次数',1);
          if(cycles===0){if(!options.capInfinite)throw Error('旧版0表示无限循环；请明确选择转换为999999轮，或在原文件修改轮数');cycles=maxScriptCycles;issue(where,'无限循环已按明确选项转换为999999轮','warning');}
          config.global.cycles=cycles;
          if(bool('执行完成提醒')||bool('完成后关闭窗口'))throw Error('整组完成后的提醒/关闭窗口尚不能保持原语义，请取消该配置后导入');
          const logic=str('执行逻辑','默认(顺序模式)');if(!['','默认(顺序模式)','顺序模式'].includes(logic))throw Error('只支持顺序执行逻辑');
          const before=reference(take('执行每个脚本前执行'),'前置');if(before)config.global.beforeEach={kind:'file',filePath:before};
          if(take('所有脚本均执行失败后执行'))throw Error('整组全失败回调尚不能转换');
        }else{
          const id='legacy-'+(++sequence);let step:ScriptStep;
          if(kind==='点击文字'){
            const v=createClickTextStep(id);v.text=str('点击文字');v.alternatives=true;v.linksOnly=!v.text.trim();v.match=bool('完全匹配点击')?'exact':'contains';v.index=num('多个筛选',1);v.appearText=str('出现文字');v.range=range();step=v;
          }else if(kind==='输入框提交'){
            const v=createSubmitFormStep(id);v.text=str('按钮文字');v.index=num('多个筛选',0);v.range=range();v.keepEmpty=bool('输入空以当前值提交',false);
            const fields=take('输入框列表',null),numbered=Object.keys(s).filter(k=>/^输入框[1-9]\d*$/.test(k)).sort((a,b)=>Number(a.slice(3))-Number(b.slice(3)));
            if(fields!==null&&(!Array.isArray(fields)||numbered.length))throw Error('输入框列表须为数组，且不能与输入框N字段混用');
            const regex=bool('输入为正则'),entries=fields!==null?fields.map((value:any,index:number)=>({value,index:index+1})):numbered.map(key=>({value:take(key),index:Number(key.slice(3))}));
            v.inputs=entries.map(({value:f,index}:any)=>{
              if(index>50)throw Error('最多支持50个表单字段');
              const field=typeof f==='string'?{'输入内容':f}:normalized(f,where+'.输入框'+index);
              const allowed=['输入内容','输入框多个筛选','输入框在...之后','输入框在...之前'];for(const key of Object.keys(field))if(!allowed.includes(key))throw Error('输入框字段未支持：'+key);
              const after=field['输入框在...之后']??'',before=field['输入框在...之前']??'',value=field['输入内容']??'';
              if(typeof after!=='string'||typeof before!=='string'||typeof value!=='string')throw Error('输入框内容和范围须为文字');
              const result={...createFormInput(Number(field['输入框多个筛选']??index)),value,range:{after,before,mode:after?(before?'between':'after'):(before?'before':'page')}} as ReturnType<typeof createFormInput>;
              if(regex&&value){
                // The reference help explicitly documents these bounded character-set formats.
                // Reject other regexp syntax instead of generating a nonmatching literal.
                result.mode='random';result.random=legacyRandomSettings(value);result.value='';
              }
              return result;
            });step=v;
          }else if(kind==='刷新网页')step=createReloadPageStep(id);
          else if(kind==='进入网址'){step={...createNavigateUrlStep(id),url:str('进入网址')};}
          else if(kind==='执行本地脚本集'){step={...createRunLocalScriptStep(id),filePath:reference(take('本地脚本'),'本地脚本')};}
          else{
            const type=typeMap[kind];if(!type)throw Error('未知脚本类型：'+kind);
            const v=createAdvancedStep(type,id),p=v.params;
            if(type==='change-script')p.filePath=reference(take('替换为'),'替换');
            if(type==='run-plugin'){
              const min=take('最低版本(Android)',null);if(min!==null)issue(where,'原软件版本要求仅作来源信息；本项目按实际接口能力校验','info');
              const plugin=take('执行插件');if(typeof plugin!=='string')throw Error('插件配置不是已识别的明文路径，请提供该配置样本');
              if(/\.zdp$/i.test(plugin))throw Error('受保护插件包不能转换，请使用明文.zdjs');p.filePath=plugin;let args=take('插件参数',[]);if(typeof args==='string'){try{args=JSON.parse(args);}catch{throw Error('插件参数须为JSON数组');}}if(!Array.isArray(args)||args.length>100)throw Error('插件参数须为最多100项的数组');p.argument=JSON.stringify(args);p.compatibility='zd';p.allowNetwork=options.allowPluginNetwork===true;p.allowWindows=options.allowPluginWindows===true;
            }
            if(type==='if-text'){Object.assign(p,range());p.text=str('出现文字');p.thenFile=reference(take('出现文字,则执行'),'成立分支');p.elseFile=reference(take('未出现文字,则执行'),'不成立分支');}
            if(type==='if-time'){p.time=str('设定时间');p.thenFile=reference(take('时间之后,则执行'),'成立分支');p.elseFile=reference(take('时间之前,则执行'),'不成立分支');}
            if(type==='if-number'){compare(p);p.thenFile=reference(take('判断正确,则执行'),'成立分支');p.elseFile=reference(take('判断失败,则执行'),'不成立分支');}
            if(type==='compare-click'){compare(p);const click=take('点击文字');if(typeof click==='string'){p.trueText=click;p.falseText='';}else{if(!click||typeof click!=='object'||Array.isArray(click)||Object.keys(click).some(k=>!['正确','错误'].includes(k)))throw Error('数值判断点击分支格式未识别');p.trueText=click['正确']||'';p.falseText=click['错误']||'';}}
            if(type==='captcha'){p.imageIndex=num('多个筛选',1);p.imageAfter=str('在...之后');p.imageBefore=str('在...之前');p.inputIndex=num('输入框多个筛选',1);p.inputAfter=str('输入框在...之后');p.inputBefore=str('输入框在...之前');issue(where,'验证码转为现有的人工确认流程，不自动识别提交','warning');}
            if(type==='replace-text'){p.oldText=str('原文字');p.newText=str('替换为');p.index=take('多个筛选',null);issue(where,'仅替换可见文字，不替换网页源码/HTML','warning');}
            if(type==='pause-script'||type==='stop-script')p.notify=bool('执行完成提醒');
            if(type==='new-window'){p.name=str('窗口名称');p.ua=str('窗口UA标识');p.url=str('进入网址');p.filePath=reference(take('绑定脚本'),'绑定脚本');p.runNow=bool('立即执行');}
            if(type==='click-image'){Object.assign(p,range());p.index=num('多个筛选',1);}
            if(type==='script-info')p.text=str('脚本说明');if(type==='script-notice')p.text=str('提醒内容');
            if(type==='control-enable'){p.targets=str('脚本序号').replace(/[,，;；]+/g,' ').trim();const value=str('更改为');const modes:Record<string,string>={'0':'disable','1':'enable','2':'toggle','禁用':'disable','关闭':'disable','启用':'enable','开启':'enable','反转':'toggle','反转状态':'toggle'};if(!modes[value])throw Error('未知脚本开关操作：'+value);p.mode=modes[value];}
            step=v;
          }
          const delay=duration();if('delayMs' in step)step.delayMs=delay;else if(delay!==null)step.waitMs=delay;
          if(step.type==='delay'){step.params.durationMs=delay??config.global.intervalMs;step.delayMs=0;}
          step.enabled=bool('是否启用',true);step.repeat=num('重复执行次数',1);const limit=take('限制执行次数',null);if(limit!==null&&limit!=='')step.limit=Number(limit);
          config.steps.push(step);
        }
        for(const key of ['脚本级别','执行状态','脚本序号显示'])used.add(key);
        for(const key of Object.keys(s))if(!used.has(key))issue(where+'.'+key,'未识别字段，未丢弃导入');
      }catch(error){issue(where,(error as Error).message);}
    }
    try{return parseScriptConfig(config);}catch(error){issue(path,(error as Error).message);return config;}
  }
  let config:ScriptConfig|null=null;
  try{config=group(raw,'脚本',0);}catch(error){issue('文件',(error as Error).message);}
  if(Object.keys(files).length>31)issue('文件','内嵌脚本总数超过32个');
  if(issues.some(i=>i.level==='error'))config=null;
  return {config,files,issues,sourceFormat:format};
}
