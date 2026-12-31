const {app,BrowserWindow,session}=require('electron');
const windows=[];
async function main(){
  if(process.env.PIPIMAO_TEST_MODE!=='1')throw Error('Isolated fixture required');
  let input='';
  for await(const chunk of process.stdin)input+=chunk.toString();
  const {base,tokens}=JSON.parse(input);
  if(new URL(base).hostname!=='127.0.0.1')throw Error('Loopback viewer fixture required');
  await app.whenReady();
  for(const [i,token] of tokens.entries()){
    const jar=session.fromPartition('capacity-'+i);
    await jar.cookies.set({url:base,name:'pipimao_desktop',value:token,httpOnly:true,sameSite:'strict'});
    const win=new BrowserWindow({width:420,height:820,show:true,webPreferences:{session:jar,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
    windows.push(win);await win.loadURL(base);
  }
}
main().catch(()=>{console.error('Capacity viewer initialization failed');app.exit(1);});
