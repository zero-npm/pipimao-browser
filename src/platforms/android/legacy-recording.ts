import {createClickTextStep, createFormInput, createSubmitFormStep} from '../../shared/scripts.ts';
import type {FormInput} from '../../shared/scripts.ts';

// Old WebViews deliver recording suggestions from the page world. Only copy
// form data and visible text; scheduling, script paths and hooks belong to the editor.
export function legacyRecordedStep(raw: any) {
  if (!raw || typeof raw.text !== 'string' || raw.text.length > 500 ||
      !Number.isInteger(raw.index) || raw.index < 1) throw Error('无效的页面动作');
  if (raw.type === 'click-text') {
    if (!raw.text.trim()) throw Error('未录到点击文字');
    return {...createClickTextStep('recorded'), text:raw.text, index:raw.index, caseSensitive:true};
  }
  if (raw.type !== 'submit-form' || typeof raw.submit !== 'boolean' ||
      !Array.isArray(raw.inputs) || raw.inputs.length > 50) throw Error('无效的录制表单');
  let secrets=0;
  const inputs:FormInput[]=raw.inputs.map((field:any) => {
    if (!field || !Number.isInteger(field.index) || field.index < 1 ||
        !['input','radio','checkbox','select'].includes(field.control)) throw Error('无效的表单控件');
    const input=createFormInput(field.index);
    input.control=field.control;
    if (field.control==='input') {
      if(field.secret){
        input.secret=true; input.mode='variable'; input.binding='recorded.secret'+(++secrets);
      }else{
        if(field.mode!=='fixed'||typeof field.value!=='string')throw Error('无效的录制字段');
        input.mode='fixed'; input.value=field.value;
      }
    }else{
      if(!['keep','fixed'].includes(field.mode)||!['index','value'].includes(field.matchBy)||
         !Array.isArray(field.values)||!field.values.every((v:unknown)=>typeof v==='string'))throw Error('无效的录制选项');
      input.mode=field.mode;input.matchBy=field.matchBy;input.values=field.values;
    }
    return input;
  });
  return {...createSubmitFormStep('recorded'),text:raw.text,index:raw.index,submit:raw.submit,keepEmpty:false,inputs};
}
