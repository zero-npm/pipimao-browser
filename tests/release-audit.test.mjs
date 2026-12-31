import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {zipSync,strToU8} from 'fflate';
import {auditZip} from '../scripts/audit-release.mjs';

test('rejects source maps in completed APKs and ZIPs, including inline maps',t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipimao-release-audit-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const file=path.join(directory,'release.apk');
  const write=(name,contents)=>fs.writeFileSync(file,zipSync({[name]:strToU8(contents)}));
  write('assets/runtime.js.map','{}');
  assert.throws(()=>auditZip(file),/源码映射文件/);
  write('assets/runtime.js','x();\n//# sourceMappingURL=data:application/json;base64,e30=');
  assert.throws(()=>auditZip(file),/内联源码映射/);
  write('assets/runtime.js','x()');
  assert.doesNotThrow(()=>auditZip(file));
});
