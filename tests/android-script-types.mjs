import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {
  createDefaultScriptConfig, createNavigateUrlStep, createRunLocalScriptStep, createSubmitFormStep,
} from '../src/shared/scripts.ts';
import {createAdvancedStep} from '../src/shared/advanced-scripts.ts';
import {serializeScriptFile} from '../src/shared/script-files.ts';

function step(type, params = {}) {
  const value = createAdvancedStep(type, randomUUID());
  Object.assign(value.params, params);
  return value;
}
function config(steps, cycles = 1) {
  const value = createDefaultScriptConfig();
  Object.assign(value.global, {intervalMs: 0, onError: 'stop', cycles});
  value.steps = steps;
  return value;
}
function marker(text) { return step('script-info', {text}); }
function markerCount(run, text) {
  return run.logs.filter(entry => entry.level === 'success' && entry.message.endsWith('脚本说明：' + text)).length;
}

// Run through the installed APK's normal script API. Files are private test fixtures.
export async function checkAndroidScriptTypes({game, run, ui, newTab, writeFile, removeFile, delay}) {
  const checks = {};
  const files = [];
  async function file(steps) {
    const name = 'type-test-' + randomUUID() + '.json';
    files.push(name);
    return writeFile(name, serializeScriptFile(config(steps), name));
  }
  async function complete(steps, cycles = 1) {
    const state = await run(config(steps, cycles));
    assert.equal(state.status, 'completed', JSON.stringify(state));
    return state;
  }
  const nav = pathname => ({...createNavigateUrlStep(randomUUID()), url: game.origin + pathname});
  try {
    const id = await newTab();
    const yes = await file([marker('yes')]), no = await file([marker('no')]);
    const branches = {thenFile: yes, elseFile: no};
    const local = {...createRunLocalScriptStep(randomUUID()), filePath: yes};
    const switched = await complete([local, marker('returned'), step('change-script', {filePath: no}), marker('discarded')]);
    for (const key of ['yes','returned','no']) assert.equal(markerCount(switched,key),1);
    assert.equal(markerCount(switched,'discarded'),0);
    checks['run-local-script']='子文件执行一次并返回父列表';
    checks['change-script']='执行替换文件并跳过父列表余项';

    const limited = {...marker('limited'),limit:1,repeat:2};
    const toggled = await complete([limited,step('reset-limit'),step('control-enable',{targets:'4',mode:'disable'}),marker('off')],2);
    assert.equal(markerCount(toggled,'limited'),2);
    assert.equal(markerCount(toggled,'off'),0);
    checks['reset-limit']='每轮受限项只运行一次，重置后第二轮再次执行';
    checks['control-enable']='禁用的目标在两轮内均未执行';
    checks['script-info']='执行记录包含指定说明';

    const conditions = await complete([
      nav('/type-check'),step('replace-text',{oldText:'旧状态',newText:'已更新'}),
      step('wait-text',{text:'已更新'}),step('wait-text',{text:'旧状态',state:'absent'}),
      step('capture-text',{variable:'coins',after:'金币：',before:'结束'}),
      step('if-variable',{variable:'coins',operator:'gt',expected:'10',...branches}),
      step('if-text',{text:'已更新',...branches}),step('if-text',{text:'旧状态',...branches}),
      step('if-number',{after:'金币：',before:'结束',operator:'eq',value:12,...branches}),
      step('if-number',{after:'金币：',before:'结束',operator:'gt',value:50,...branches}),
      step('if-time',{time:'2000-01-01 00:00:00',...branches}),
      step('if-time',{time:'2099-01-01 00:00:00',...branches}),
    ]);
    const branchTrace=conditions.logs.filter(e=>e.level==='success' && /脚本说明：(yes|no)$/.test(e.message));
    assert.deepEqual(branchTrace.map(e=>e.message.endsWith('yes')), [true,true,false,true,false,true,false]);
    checks['wait-text']='等待可见文字出现及消失';
    checks['capture-text']='提取当前页范围内金币数到本轮变量';
    checks['if-variable']='按提取数值选择对应子脚本';
    for(const type of ['if-text','if-number','if-time']) checks[type]='成立与不成立分支均执行对应文件';
    checks['replace-text']='替换后新文字匹配，旧文字不再匹配';

    const rewardRequests=()=>game.requests.filter(r=>r.path==='/type-reward').length;
    const before=rewardRequests();
    await complete([step('compare-click',{after:'金币：',before:'结束',operator:'gt',value:10,trueText:'领取',falseText:'错误目标'})]);
    assert.equal(rewardRequests(),before+1);
    const history=await complete([step('go-back'),step('if-text',{text:'金币：',...branches}),step('go-forward'),step('if-text',{text:'已领取',...branches})]);
    assert.equal(markerCount(history,'yes'),2);assert.equal(markerCount(history,'no'),0);
    assert.equal(rewardRequests(),before+1);
    checks['compare-click']='数值条件命中，领取请求恰好一次';
    checks['go-back']='后退后读到原页面文字';checks['go-forward']='前进后恢复领取页，领取请求仍为一次';

    const submit=createSubmitFormStep('send-random');
    submit.text='查询';submit.inputs[0].mode='variable';submit.inputs[0].binding='generated';
    const operationsBefore=game.operations.length;
    await complete([nav('/get-form'),step('fill-random',{mode:'digits',minLength:5,maxLength:5,prefix:'fixture',saveAs:'generated'}),submit]);
    const submitted=game.operations.slice(operationsBefore);
    assert.equal(submitted.length,1);assert.equal(submitted[0].kind,'get-form');
    assert.match(new URLSearchParams(submitted[0].search).get('x'),/^fixture\d{5}$/);
    checks['fill-random']='生成五位数字并保存到变量，服务端收到带前缀的变量值';
    const message='类型验证通知';
    await complete([step('script-notice',{text:message})]);
    assert.equal((await ui('window.pipimao.getState()')).notice,message);
    checks['script-notice']='应用显示指定通知文字';

    const pausedConfig=config([step('delay',{durationMs:300}),step('pause-script'),marker('resumed'),step('stop-script'),marker('unreachable')]);
    const started=await ui(`window.pipimao.startScript(${JSON.stringify(pausedConfig)})`);
    async function waitFor(status) {
      const deadline=Date.now()+12000;
      do {
        const current=(await ui('window.pipimao.getState()')).script.run;
        if(current?.id===started.id && current.status===status)return current;
        if(current?.status==='failed')throw Error(JSON.stringify(current));
        await delay(30);
      } while(Date.now()<deadline);
      throw Error('Timed out waiting for '+status);
    }
    const paused=await waitFor('paused');
    assert.ok(paused.logs.at(-1).time-paused.startedAt>=300);
    assert.equal(markerCount(paused,'resumed'),0);
    await ui(`window.pipimao.resumeScript(${JSON.stringify(id)},${JSON.stringify(started.id)})`);
    const stopped=await waitFor('stopped');
    assert.equal(markerCount(stopped,'resumed'),1);
    assert.equal(markerCount(stopped,'unreachable'),0);
    checks.delay='等待达到配置时长后才进入下一步';
    checks['pause-script']='暂停期间未执行后续项，继续后执行一次';
    checks['stop-script']='停止后列表余项未执行';
    return checks;
  } finally {
    for(const name of files)removeFile(name);
  }
}
