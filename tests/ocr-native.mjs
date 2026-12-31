import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {recognizeImage} from '../src/main/script-ocr.ts';
import {ocrFixture} from './fixtures/ocr-image.mjs';
const out=path.resolve('test-results/ocr-native',new Date().toISOString().replaceAll(':','-'));await fs.mkdir(out,{recursive:true});
const image=await ocrFixture();await fs.writeFile(path.join(out,'fixture.png'),image);
const results=await Promise.all([0,1,2].map(()=>recognizeImage(image,20000,new AbortController().signal,true)));
for(const result of results.slice(0,2)){assert.equal(result.available,true,JSON.stringify(result));assert.match(result.text,/TEST\s*1234/i);assert.match(result.text,/98/);assert.ok(result.lines?.length);}
assert.equal(results[2].available,false);assert.match(results[2].message,/正忙/);
await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,platform:process.platform,concurrencyLimit:2,results},null,2));console.log('PASS native OCR and bounded concurrency: '+out);
