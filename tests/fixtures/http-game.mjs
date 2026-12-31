import http from 'node:http';
import {randomUUID} from 'node:crypto';
import zlib from 'node:zlib';
import iconv from 'iconv-lite';

// Deterministic local text game: no external sites/accounts and no browser process.
export async function createHttpGame(extraFixture) {
  const sessions=new Map(),requests=[],operations=[],downloadRequests=[];
  const downloadBytes=Buffer.alloc(4*1024*1024);for(let i=0;i<downloadBytes.length;i++)downloadBytes[i]=i%251;
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost'),cookie=req.headers.cookie||'';
    const sid=/sid=([^;]+)/.exec(cookie)?.[1];
    const session=sessions.get(sid);
    requests.push({method:req.method,path:url.pathname,cookie});
    if(extraFixture?.(req,res))return;
    const html=(body,status=200,headers={})=>{res.writeHead(status,{'content-type':'text/html; charset=utf-8',...headers});res.end(body);};
    if(url.pathname==='/download-entry'){html('<title>下载测试</title><script>window.downloadFixture=true</script><p>下载验收</p><form method="post" action="/download-post"><button>下载表单文件</button></form>',200,{'set-cookie':'downloadToken=fixture; Path=/; HttpOnly; SameSite=Lax'});return;}
    if(url.pathname==='/download-post'){res.writeHead(200,{'content-type':'application/octet-stream','content-disposition':'attachment; filename="post-only.bin"','content-length':4});res.end('POST');return;}
    if(url.pathname==='/download-file'){
      downloadRequests.push({range:req.headers.range||'',ifRange:req.headers['if-range']||'',cookie});
      if(!cookie.includes('downloadToken=fixture')){html('下载缺少账号 Cookie',401);return;}
      const offset=Number(/^bytes=(\d+)-$/.exec(req.headers.range||'')?.[1]||0);
      const name=url.searchParams.get('name')||'pipimao-download.bin';
      res.writeHead(offset?206:200,{'content-type':'application/octet-stream','content-disposition':`attachment; filename="${name}"`,'content-length':downloadBytes.length-offset,etag:'"pipimao-v1"','accept-ranges':'bytes',...(offset?{'content-range':`bytes ${offset}-${downloadBytes.length-1}/${downloadBytes.length}`}:{})});
      let position=offset;const timer=setInterval(()=>{const end=Math.min(position+65536,downloadBytes.length);res.write(downloadBytes.subarray(position,end));position=end;if(position===downloadBytes.length){clearInterval(timer);res.end();}},80);res.once('close',()=>clearInterval(timer));return;
    }
    if(url.pathname==='/login'){
      if(req.method==='GET'){
        const sid=randomUUID();sessions.set(sid,{csrf:randomUUID(),user:'',gold:0,visits:0});
        html(`<title>文字江湖</title><form action="/login" method="post"><input type="hidden" name="csrf" value="${sessions.get(sid).csrf}"><input name="user"><input type="password" name="password"><input type="hidden" name="tag" value="a"><input type="hidden" name="tag" value="b"><input disabled name="skip" value="bad"><input type="checkbox" name="checked" checked><button name="login" value="yes">进入江湖</button></form>`,200,{'set-cookie':`sid=${sid}; HttpOnly; SameSite=Lax; Path=/`});return;
      }
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=new URLSearchParams(Buffer.concat(chunks).toString());
      if(!session||session.csrf!==body.get('csrf')||body.getAll('tag').join(',')!=='a,b'||body.has('skip')||body.get('checked')!=='on'||body.get('login')!=='yes'){
        html('登录失败',403);return;
      }
      session.user=body.get('user');session.password=body.get('password');
      html('',302,{'location':'/middle','set-cookie':'first=ok; Path=/; HttpOnly'});return;
    }
    if(url.pathname==='/middle'){
      if(!cookie.includes('first=ok')){html('中间 Cookie 丢失',403);return;}
      html('',302,{'location':'/play','set-cookie':'second=ok; Path=/; HttpOnly'});return;
    }
    if(url.pathname==='/play'||url.pathname==='/earn'){
      if(!session?.user||!cookie.includes('second=ok')){html('未登录',401);return;}
      if(url.pathname==='/earn'){
        const token=url.searchParams.get('token');
        if(token!==session.token){html('重复使用一次性链接',409);return;}
        session.gold++;operations.push({sid,user:session.user,kind:'earn'});
      }
      session.visits++;session.token=randomUUID();
      html(`<title>${session.user}的江湖</title><p>玩家：${session.user}</p><p>金币：${session.gold}</p><div hidden><a href="/wrong">历练</a></div><a href="/earn?token=${session.token}">历<span>练</span></a>`);return;
    }
    if(url.pathname==='/mutate-disconnect'){
      operations.push({kind:'disconnect'});req.socket.destroy();return;
    }
    if(url.pathname==='/slow'){
      operations.push({kind:'slow'});setTimeout(()=>html('<p>慢响应</p>'),150);return;
    }
    if(url.pathname==='/dynamic'){html('<script>document.write("JS")</script><a href="/wrong">点击</a>');return;}
    if(url.pathname==='/browser-actions'){
      html('<title>浏览器步骤</title><button onclick="this.textContent=\'已展开\';document.querySelector(\'a\').hidden=false">展开</button><a href="/browser-image-hit" hidden><img width="48" height="48" alt="领取" src="/fixture-icon.svg"></a>');return;
    }
    if(url.pathname==='/fixture-icon.svg'){res.writeHead(200,{'content-type':'image/svg+xml'});res.end('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="green"/></svg>');return;}
    if(url.pathname==='/browser-image-hit'){
      html('<title>图片目标</title><p>领取成功</p><button id="plugin" onclick="this.dataset.hit=1">插件操作</button><button id="record" onclick="this.dataset.hit=1">录制操作</button><img src="/fixture-code.svg" width="160" height="64"><input name="code">');return;
    }
    if(url.pathname==='/fixture-code.svg'){res.writeHead(200,{'content-type':'image/svg+xml'});res.end('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="64"><rect width="160" height="64" fill="white"/><text x="8" y="48" font-size="44">1234</text></svg>');return;}
    if(url.pathname==='/css'){html('<style>a{display:none}</style><a href="/wrong">点击</a>');return;}
    if(url.pathname==='/onclick'){html('<a href="/wrong" onclick="return false">点击</a>');return;}
    if(url.pathname==='/to-private'){html('',302,{'location':'http://169.254.169.254/latest/meta-data/'});return;}
    if(url.pathname==='/gbk'){
      res.writeHead(200,{'content-type':'text/html; charset=gb2312'});
      res.end(iconv.encode('<title>中文</title><a href="/gbk-result?name=测试">中文链接</a><form action="/gbk-result" method="post"><input name="名字"><button>保存</button></form>','gb18030'));return;
    }
    if(url.pathname==='/gbk-result'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      operations.push({kind:'gbk',body:Buffer.concat(chunks).toString()});html('保存成功');return;
    }
    if(url.pathname==='/gzip-bomb'){
      res.writeHead(200,{'content-type':'text/html','content-encoding':'gzip'});res.end(zlib.gzipSync('<p>'+ 'x'.repeat(100000)+'</p>'));return;
    }
    if(url.pathname==='/gzip'){
      res.writeHead(200,{'content-type':'text/html','content-encoding':'gzip'});res.end(zlib.gzipSync('<p>压缩页面</p>'));return;
    }
    if(url.pathname==='/post-page'){html('<p>这是 POST 响应</p>');return;}
    if(url.pathname==='/meta'){html('<meta http-equiv="refresh" content="0;url=/meta-redirect"><p>正在进入</p>');return;}
    if(url.pathname==='/meta-redirect'){html('',302,{'location':'/meta-final','set-cookie':'meta=ok; Path=/'});return;}
    if(url.pathname==='/meta-final'){html('<p>角色首页</p>');return;}
    if(url.pathname==='/meta-loop'){html('<meta http-equiv="refresh" content="0;url=/meta-loop">');return;}
    if(url.pathname==='/required'){html('<form action="/wrong" method="post"><input name="x" required><button>保存</button></form>');return;}
    if(url.pathname==='/style-page'){
      html('<link rel="stylesheet" href="/safe.css"><p>静态页面</p><a href="/style-page">查看</a>');return;
    }
    if(url.pathname==='/style-active'){
      html('<link rel="stylesheet" href="/safe.css"><a class="animated" href="/wrong">查看</a>');return;
    }
    if(url.pathname==='/safe.css'){
      res.writeHead(200,{'content-type':'text/css; charset=utf-8','cache-control':'private, max-age=60'});
      res.end('body{color:#123}.animated:hover::before{display:none;animation:fade 1s infinite}@keyframes fade{to{opacity:0}}');return;
    }
    if(url.pathname==='/style-account'){html('<link rel="stylesheet" href="/account.css"><a href="/wrong">查看</a>');return;}
    if(url.pathname==='/style-cookie-update'){html('<p>会话更新</p>',200,{'set-cookie':'stylehide=yes; Path=/'});return;}
    if(url.pathname==='/account.css'){
      res.writeHead(200,{'content-type':'text/css','cache-control':'private, max-age=60'});
      res.end(cookie.includes('stylehide=yes')?'a{display:none}':'body{color:red}');return;
    }
    if(url.pathname==='/post-form'){html('<form action="/post-page" method="post"><input name="x"><button>保存</button></form>');return;}
    if(url.pathname==='/type-check'){html('<p>旧状态</p><p>金币：12 结束</p><a href="/type-reward">领取</a><a href="/wrong">错误目标</a>');return;}
    if(url.pathname==='/type-reward'){html('<p>已领取</p>');return;}
    if(url.pathname==='/get-form'){html('<base href="/sub/"><form action="../get-result?obsolete=1" method="get"><input name="x"><input name="duplicate" value="a"><input name="duplicate" value="b"><button name="go" value="yes">查询</button></form>');return;}
    if(url.pathname==='/get-result'){operations.push({kind:'get-form',search:url.search});html('查询成功');return;}
    html('<p>页面不存在</p>',404);
  });
  // Android browser and native HTTP steps alternate across an ADB reverse connection.
  server.keepAliveTimeout=60000;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  return {origin,sessions,requests,operations,downloadRequests,downloadBytes,close:()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);})};
}
