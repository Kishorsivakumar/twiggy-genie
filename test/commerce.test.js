import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import * as c from '../src/commerce.js';
import { createApp } from '../src/server.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
function fixture(){const db=openDb(':memory:');const u=c.createUser(db,{diet:'veg',allergens:['peanuts'],city:'Bengaluru',budget:500});return {db,u}}
test('seed size and dietary filters',()=>{
  const {db,u}=fixture();
  assert.equal(db.prepare('SELECT count(*) n FROM restaurants').get().n,120);
  assert.equal(db.prepare('SELECT count(*) n FROM dishes').get().n,3000);
  for(const r of c.search(db,u.id,{max_eta:40,min_spice:3})){
    assert.equal(r.open,true);assert.ok(r.etaMinutes<=40);
    for(const d of c.menu(db,u.id,r.id).dishes){assert.equal(d.diet,'veg');assert.ok(!d.allergens.includes('peanut'));assert.equal(d.etaMinutes,d.prep+r.travelMinutes)}
  }
  db.close();
});
test('guardrails, isolation and confirmation binding',()=>{
  const {db,u}=fixture(),other=c.createUser(db,{diet:'jain',allergens:['milk'],city:'Bengaluru',budget:500});
  const raw=db.prepare("SELECT d.* FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city='Bengaluru' AND r.open=1 AND d.allergens LIKE '%peanut%' LIMIT 1").get();
  assert.throws(()=>c.mutateCart(db,u.id,raw.id),/diet or allergen/);
  const closed=db.prepare('SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.open=0 LIMIT 1').get();
  assert.throws(()=>c.mutateCart(db,u.id,closed.id),/closed/);
  const d=c.search(db,u.id,{max_price:250}).flatMap(r=>c.menu(db,u.id,r.id).dishes).find(d=>d.price<=250);
  c.mutateCart(db,u.id,d.id);
  assert.equal(c.cart(db,other.id).total,0);
  const p=c.preview(db,u.id);assert.equal(p.confirmation_id,p.confirmationId);
  assert.throws(()=>c.place(db,other.id,p.confirmationId),/confirmation/);
  c.mutateCart(db,u.id,d.id,2,'set');
  assert.throws(()=>c.place(db,u.id,p.confirmationId),/changed/);
  const p2=c.preview(db,u.id);
  db.prepare('UPDATE confirmations SET expires=0 WHERE id=?').run(p2.confirmationId);
  assert.throws(()=>c.place(db,u.id,p2.confirmationId),/confirmation/);
  const p3=c.preview(db,u.id),o=c.place(db,u.id,p3.confirmationId);
  assert.equal(o.status,'PLACED');assert.throws(()=>c.place(db,u.id,p3.confirmationId),/confirmation/);
  assert.throws(()=>c.track(db,other.id,o.orderId),/not found/);
  assert.equal(c.cancel(db,u.id,o.orderId).status,'CANCELLED');db.close();
});
test('high budget requires additional acknowledgement and lifecycle advances',()=>{
  const db=openDb(':memory:'),u=c.createUser(db,{diet:'veg',city:'Pune',budget:4000});
  const d=c.search(db,u.id).flatMap(r=>c.menu(db,u.id,r.id).dishes).find(x=>x.price>=110&&x.price<=190);
  c.mutateCart(db,u.id,d.id,20,'set');const p=c.preview(db,u.id);assert.equal(p.requiresAdditionalConfirmation,true);
  assert.throws(()=>c.place(db,u.id,p.confirmationId),/additional/);
  const o=c.place(db,u.id,p.confirmationId,true);
  for(const [elapsed,status] of [[6000,'ACCEPTED'],[21000,'PREPARING'],[41000,'OUT_FOR_DELIVERY'],[61000,'DELIVERED']]){
    db.prepare('UPDATE orders SET created=? WHERE id=?').run(Date.now()-elapsed,o.orderId);
    assert.equal(c.track(db,u.id,o.orderId).status,status);
  }
  assert.throws(()=>c.cancel(db,u.id,o.orderId),/no longer/);db.close();
});
test('real streamable HTTP MCP client and bearer isolation',async()=>{
  const db=openDb(':memory:'),server=createApp(db).listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port;
  let client;
  try{
    const response=await fetch(url+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({diet:'jain',allergens:['milk'],city:'Mumbai',budget:500})});
    const {token}=await response.json();
    assert.equal((await fetch(url+'/mcp',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
    client=new Client({name:'test-client',version:'1.0.0'});
    await client.connect(new StreamableHTTPClientTransport(new URL(url+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
    const issued=await fetch(url+'/api/auth/token',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}'});
    assert.ok((await issued.json()).token);
    const list=await client.listTools();assert.equal(list.tools.length,8);
    const search=await client.callTool({name:'search_restaurants',arguments:{max_price:300}});
    assert.ok(search.structuredContent.restaurants.length);
    const bad=await client.callTool({name:'place_order',arguments:{confirmation_id:'invalid'}});
    assert.equal(bad.isError,true);
    const chat=await fetch(url+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({text:'Order mild Jain food under 300'})});
    const decode=body=>body.split('\n\n').filter(x=>x.startsWith('data: ')).map(x=>JSON.parse(x.slice(6))).filter(x=>x.type==='delta').map(x=>x.text).join('');
    const body=decode(await chat.text());assert.match(body,/Reply yes to confirm/);
    const confirmed=await fetch(url+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({text:'yes'})});
    assert.match(decode(await confirmed.text()),/Order placed/);
  }finally{if(client)await client.close();await new Promise(r=>server.close(r));db.close()}
});
