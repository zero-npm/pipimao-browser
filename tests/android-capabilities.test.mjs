import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateAndroidBrowserStep, webViewNotice } from '../src/platforms/android/capabilities.ts';

test('Android startup notice and script preflight reflect the active WebView', () => {
  const older = { browser: true, profiles: true, plugins: false, isolated: false, webViewVersion: '91.0.4472.114' };
  assert.match(webViewNotice(older), /WebView 91\.0\.4472\.114/);
  assert.doesNotMatch(webViewNotice(older), /HTTP/i);
  assert.doesNotMatch(webViewNotice({ ...older, webViewVersion: undefined }), /undefined/);
  for (const type of ['navigate-url', 'reload-page', 'go-back', 'go-forward', 'delay']) {
    assert.doesNotThrow(() => validateAndroidBrowserStep({ type }, older));
  }
  assert.throws(() => validateAndroidBrowserStep({ type: 'click-text' }, older), /点击文字.*隔离执行/);
  assert.throws(() => validateAndroidBrowserStep({ type: 'submit-form' }, older), /表单提交.*隔离执行/);
  const modern = { ...older, isolated: true };
  assert.equal(webViewNotice(modern), null);
  assert.doesNotThrow(() => validateAndroidBrowserStep({ type: 'click-text' }, modern));
});
import {legacyRecordedStep} from '../src/platforms/android/legacy-recording.ts';

test('WebView compatibility mode admits click and form scripts and keeps plugin preflight', () => {
  const legacy = {browser:true, profiles:true, isolated:false, plugins:false, legacyDom:true};
  assert.equal(webViewNotice(legacy),null);
  for (const type of ['click-text','submit-form']) assert.doesNotThrow(()=>validateAndroidBrowserStep({type},legacy));
  assert.throws(()=>validateAndroidBrowserStep({type:'run-plugin'},legacy),/隔离执行/);
});

test('page recording suggestions only carry supported text and form values', () => {
  const click=legacyRecordedStep({type:'click-text',index:1,text:'打开',repeat:99,verifyText:'伪造',recognition:'ocr'});
  assert.notEqual(click.repeat,99);assert.notEqual(click.verifyText,'伪造');
  const step=legacyRecordedStep({type:'submit-form',index:1,text:'提交',submit:true,inputs:[
    {index:1,control:'input',mode:'fixed',value:'测试'},
    {index:2,control:'input',secret:true,mode:'variable',value:'private fixture',binding:'other.account'}
  ]});
  assert.equal(step.inputs[0].value,'测试');assert.equal(step.inputs[1].value,'');assert.equal(step.inputs[1].binding,'recorded.secret1');
  assert.throws(()=>legacyRecordedStep({type:'run-plugin',text:'',index:1}));
  assert.throws(()=>legacyRecordedStep({type:'submit-form',index:1,text:'',submit:false,inputs:[{index:1,control:'input',mode:'variable',binding:'private'}]}));
});
