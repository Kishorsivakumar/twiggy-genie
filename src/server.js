import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { openDb } from './db.js';
import * as c from './commerce.js';
import { makeMcp, definitions } from './mcp.js';
import { runChat } from './agent.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root=dirname(dirname(fileURLToPath(import.meta.url)));
export function createApp(db=openDb()){
  const app=express(),locks=new Map(),attempts=new Map();
  app.disable('x-powered-by');
  app.use(express.json({limit:'64kb'}));
  app.use((req,res,next)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'");
    const origin=req.get('origin');
    if(origin){
      try{
        const allowed=new Set([req.get('host'),...(process.env.ALLOWED_ORIGINS||'').split(',').filter(Boolean).map(x=>new URL(x).host)]);
        if(!allowed.has(new URL(origin).host))return res.status(403).json({error:'Origin not allowed'});
      }catch{return res.status(403).json({error:'Invalid origin'})}
    }
    next();
  });
  const cookieToken=req=>{const m=(req.headers.cookie||'').match(/(?:^|;\s*)twiggy_session=([^;]+)/);return m?.[1]};
  const bearer=req=>req.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]+)$/i)?.[1];
  function auth(mcp=false){return (req,res,next)=>{
    const token=bearer(req)||(mcp?null:cookieToken(req));
    const user=c.authenticate(db,token);
    if(!user)return res.status(401).json({error:'Valid bearer token or session required'});
    req.user=user.id;req.token=token;next();
  }}
  const safe=fn=>(req,res,next)=>{try{const v=fn(req,res);if(v?.catch)v.catch(next)}catch(e){next(e)}};
  const session=(res,result)=>{
    res.cookie('twiggy_session',result.token,{httpOnly:true,sameSite:'strict',secure:process.env.COOKIE_SECURE==='true',maxAge:30*86400000,path:'/'});
    return {profile:result.profile};
  };
  const throttle=(req,res,next)=>{
    const key=req.ip,now=Date.now(),entry=attempts.get(key)||{n:0,until:now+60000};
    if(entry.until<=now){entry.n=0;entry.until=now+60000}
    entry.n++;attempts.set(key,entry);
    if(entry.n>30)return res.status(429).json({error:'Try again in a minute'});
    next();
  };
  app.get('/health',(_req,res)=>res.json({ok:true}));
  app.post('/api/eval/token',safe((req,res)=>{
    if(process.env.EVAL_ENABLED==='false')return res.sendStatus(404);
    const u=c.createUser(db,req.body||{});res.json({token:u.token});
  }));
  app.post('/api/auth/signup',throttle,safe((req,res)=>{
    const {email,password,...profile}=req.body||{};
    if(!email||!password)throw new Error('Email and password required');
    res.status(201).json(session(res,c.createUser(db,profile,email,password)));
  }));
  app.post('/api/auth/login',throttle,safe((req,res)=>res.json(session(res,c.login(db,req.body.email,req.body.password)))));
  app.post('/api/auth/token',auth(),safe((req,res)=>res.json({token:c.issueToken(db,req.user)})));
  app.post('/api/auth/logout',auth(),safe((req,res)=>{
    db.prepare('DELETE FROM sessions WHERE hash=?').run((awaitHash(req.token)));
    res.clearCookie('twiggy_session',{path:'/'}).json({ok:true});
  }));
  app.get('/api/profile',auth(),safe((req,res)=>res.json(c.getProfile(db,req.user))));
  app.put('/api/profile',auth(),safe((req,res)=>res.json(c.updateProfile(db,req.user,req.body))));
  app.get('/api/restaurants',auth(),safe((req,res)=>{
    const q={...req.query};
    for(const k of ['max_price','min_rating','max_eta','min_spice','max_spice','limit'])if(q[k]!=null){q[k]=Number(q[k]);if(!Number.isFinite(q[k]))throw new Error('Invalid filter')}
    for(const k of ['veg','jain'])if(q[k]!=null)q[k]=q[k]==='true';
    res.json({restaurants:c.search(db,req.user,q)});
  }));
  app.get('/api/restaurants/:id/menu',auth(),safe((req,res)=>res.json(c.menu(db,req.user,req.params.id))));
  app.get('/api/cart',auth(),safe((req,res)=>res.json(c.cart(db,req.user))));
  app.post('/api/cart',auth(),safe((req,res)=>res.json(c.mutateCart(db,req.user,req.body.dish_id,req.body.quantity,req.body.mode))));
  app.post('/api/orders/preview',auth(),safe((req,res)=>res.json(c.preview(db,req.user))));
  app.post('/api/orders',auth(),safe((req,res)=>res.status(201).json(c.place(db,req.user,req.body.confirmation_id,req.body.acknowledge_high_budget))));
  app.get('/api/orders/:id',auth(),safe((req,res)=>res.json(c.track(db,req.user,req.params.id))));
  app.post('/api/orders/:id/cancel',auth(),safe((req,res)=>res.json(c.cancel(db,req.user,req.params.id))));
  app.get('/api/orders/:id/events',auth(),safe((req,res)=>{
    c.track(db,req.user,req.params.id);
    res.setHeader('Content-Type','text/event-stream');res.setHeader('Cache-Control','no-cache');res.flushHeaders();
    const send=()=>{const order=c.track(db,req.user,req.params.id);res.write('data: '+JSON.stringify(order)+'\n\n');if(['DELIVERED','CANCELLED'].includes(order.status))res.end()};
    send();const timer=setInterval(send,2000);res.on('close',()=>clearInterval(timer));
  }));
  app.post('/mcp',auth(true),async(req,res,next)=>{
    const server=makeMcp(db,req.user);
    const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
    res.on('close',()=>{transport.close();server.close()});
    try{await server.connect(transport);await transport.handleRequest(req,res,req.body)}catch(e){if(!res.headersSent)next(e)}
  });
  app.all('/mcp',auth(true),(_req,res)=>res.status(405).set('Allow','POST').json({error:'Use POST for stateless MCP'}));
  app.post('/api/chat',auth(),async(req,res,next)=>{
    if(typeof req.body?.text!=='string'||!req.body.text.trim()||req.body.text.length>3000)return res.status(400).json({error:'Message required, up to 3000 characters'});
    const user=req.user,previous=locks.get(user)||Promise.resolve();
    let release;const lock=new Promise(r=>release=r);locks.set(user,lock);
    await previous;
    try{
      const state=JSON.parse(db.prepare('SELECT state FROM chats WHERE user_id=?').get(user)?.state||'{}');
      res.setHeader('Content-Type','text/event-stream');res.setHeader('Cache-Control','no-cache');res.setHeader('X-Accel-Buffering','no');res.flushHeaders();
      const emit=(type,data)=>{if(!res.destroyed)res.write('data: '+JSON.stringify({type,...data})+'\n\n')};
      const port=req.socket.localPort;
      const result=await runChat({url:'http://127.0.0.1:'+port+'/mcp',token:req.token,text:req.body.text,state,emit});
      db.prepare('INSERT INTO chats(user_id,state) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET state=excluded.state').run(user,JSON.stringify(result.state));
      for(const chunk of result.message.match(/.{1,32}(?:\s|$)|.{1,32}/gs)||[])emit('delta',{text:chunk});
      emit('cart',{cart:c.cart(db,user)});emit('done',{});res.end();
    }catch(e){if(res.headersSent){res.write('data: '+JSON.stringify({type:'error',message:e.message})+'\n\n');res.end()}else next(e)}
    finally{release();if(locks.get(user)===lock)locks.delete(user)}
  });
  app.use(express.static(join(root,'public')));
  app.use((e,_req,res,_next)=>{
    const msg=String(e.message||'Request failed');
    const status=msg.includes('UNIQUE constraint')?409:400;
    if(!res.headersSent)res.status(status).json({error:msg.includes('UNIQUE constraint')?'Email already registered':msg});
  });
  return app;
}
import { createHash } from 'node:crypto';
function awaitHash(t){return createHash('sha256').update(t).digest('hex')}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const port=Number(process.env.PORT||3000);
  createApp().listen(port,'0.0.0.0',()=>console.log('Twiggy Genie listening on '+port));
}
