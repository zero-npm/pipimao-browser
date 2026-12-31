import fs from 'node:fs/promises';
import path from 'node:path';
import {legacyPath,rebaseLegacyConfig} from '../shared/legacy-bundle.ts';
import type {LegacyBundle} from '../shared/legacy-bundle.ts';
import {parseScriptFileText,serializeScriptFile} from '../shared/script-files.ts';
export async function installLegacyFiles(parent:string,bundle:LegacyBundle){
  if(!bundle.config||bundle.issues.some(i=>i.level==='error'))throw Error('转换存在错误，未导入');
  await fs.mkdir(parent,{recursive:true});const root=await fs.mkdtemp(path.join(parent,'converted-'));
  const cleanup=()=>fs.rm(root,{recursive:true,force:true});
  try{
    for(const file of bundle.files){
      const relative=legacyPath(file.name),target=path.join(root,...relative.split('/'));await fs.mkdir(path.dirname(target),{recursive:true});
      const text=/\.json$/i.test(relative)?serializeScriptFile(rebaseLegacyConfig(parseScriptFileText(file.text),root),relative):file.text;
      await fs.writeFile(target,text,{encoding:'utf8',flag:'wx',mode:0o600});
    }
    return {root,filePath:path.join(root,...legacyPath(bundle.entry).split('/')),config:rebaseLegacyConfig(bundle.config,root),cleanup};
  }catch(error){await cleanup();throw error;}
}
