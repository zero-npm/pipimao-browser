import fs from 'node:fs/promises';
const root=JSON.parse(await fs.readFile('package.json','utf8'));
const target='cloud/desktop/package.json',cloud=JSON.parse(await fs.readFile(target,'utf8'));
for(const [name,value] of Object.entries(root.dependencies))cloud.dependencies[name]=value.startsWith('file:')?'file:../../'+value.slice(5):value;
delete cloud.dependencies['pipimao-browser'];

await fs.writeFile(target,JSON.stringify(cloud,null,2)+'\n');
console.log('Synchronized shared runtime dependencies from the root manifest');
