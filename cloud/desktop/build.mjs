import {build} from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..');
await build({absWorkingDir:root,entryPoints:{main:'src/main/main.ts',preload:'src/preload/index.ts','script-toggle':'src/preload/script-toggle.ts',plugin:'src/preload/plugin.ts',recorder:'src/preload/recorder.ts'},
  outdir:'cloud/desktop/runtime/dist-electron',outExtension:{'.js':'.cjs'},bundle:true,platform:'node',target:'node24',format:'cjs',external:['electron'],nodePaths:[path.join(here,'node_modules')]});
await build({absWorkingDir:root,entryPoints:['src/renderer/main.tsx'],outfile:'cloud/desktop/runtime/dist-renderer/app.js',bundle:true,platform:'browser',format:'esm',jsx:'automatic',
  nodePaths:[path.join(here,'node_modules')],target:['chrome120'],loader:{'.svg':'dataurl'}});
const html=(await fs.readFile(path.join(root,'src/renderer/index.html'),'utf8')).replace('src="/main.tsx"','src="./app.js"').replace('</head>','<link rel="stylesheet" href="./app.css"></head>');
await fs.writeFile(path.join(here,'runtime/dist-renderer/index.html'),html);
await fs.cp(path.join(root,'src/renderer/public'),path.join(here,'runtime/dist-renderer'),{recursive:true});
const metadata=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
await fs.writeFile(path.join(here,'runtime/package.json'),JSON.stringify({name:metadata.name,version:metadata.version,main:'dist-electron/main.cjs'}));
await build({absWorkingDir:here,entryPoints:['viewer.js'],outfile:'public/viewer.js',bundle:true,minify:true,format:'esm',platform:'browser',target:['chrome100','safari15.4']});
await fs.copyFile(path.join(here,'viewer.html'),path.join(here,'public/index.html'));
await fs.copyFile(path.join(here,'viewer.css'),path.join(here,'public/viewer.css'));
console.log('Built the original desktop renderer unchanged and the thin remote viewer');
