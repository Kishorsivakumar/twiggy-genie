import { randomBytes, scryptSync, timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import { cities, allergens as knownAllergens } from './seed.js';
import { transaction } from './db.js';
const hash=s=>createHash('sha256').update(s).digest('hex');
const fail=m=>{throw new Error(m)};
const norm=s=>String(s).trim().toLowerCase().replace(/[\s-]+/g,'_');
const aliases={peanuts:'peanut',groundnut:'peanut',groundnuts:'peanut',dairy:'milk',eggs:'egg',nuts:'tree_nut',tree_nuts:'tree_nut',dairy:'milk',soybeans:'soy',gluten:'wheat',seafood:'fish'};
export function normalizeAllergens(a){
  if(!Array.isArray(a)) fail('Allergens must be an array');
  return [...new Set(a.flatMap(x=>{let k=norm(x);if(k==='nuts')return ['peanut','tree_nut'];if(k==='seafood')return ['fish','shellfish'];k=aliases[k]||k;if(!knownAllergens.includes(k))fail('Unknown allergen: '+x);return [k]}))];
}
export function profileOf(p){
  const diet=norm(p.diet||'veg');
  if(!['veg','jain','eggetarian','nonveg'].includes(diet))fail('Invalid diet');
  const city=Object.keys(cities).find(c=>c.toLowerCase()===String(p.city||'Bengaluru').toLowerCase());
  if(!city)fail('Unsupported city');
  const budget=Number(p.budget??500);
  if(!Number.isSafeInteger(budget)||budget<1||budget>100000)fail('Invalid budget');
  const coord=p.coordinates||cities[city];
  if(!Array.isArray(coord)||coord.length!==2||!coord.every(Number.isFinite)||Math.abs(coord[0])>90||Math.abs(coord[1])>180)fail('Invalid coordinates');
  return {diet,city,budget,allergens:normalizeAllergens(p.allergens||[]),address:String(p.address||city).slice(0,300),coordinates:coord};
}
export function createUser(db,p,email=null,password=null){
  const profile=profileOf(p),id=randomUUID();
  let secret=null;
  if(email){
    email=String(email).trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!password||password.length<10)fail('Valid email and password of at least 10 characters required');
    const salt=randomBytes(16).toString('hex');
    secret=salt+':'+scryptSync(password,salt,64).toString('hex');
  }
  db.prepare('INSERT INTO users(id,email,password,profile) VALUES(?,?,?,?)').run(id,email,secret,JSON.stringify(profile));
  db.prepare('INSERT INTO carts(user_id) VALUES(?)').run(id);
  return {id,token:issueToken(db,id),profile};
}
export function issueToken(db,id){
  const token=randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions(hash,user_id,expires) VALUES(?,?,?)').run(hash(token),id,Date.now()+30*86400000);
  return token;
}
export function login(db,email,password){
  const u=db.prepare('SELECT * FROM users WHERE email=?').get(String(email).trim().toLowerCase());
  if(!u?.password||typeof password!=='string')fail('Invalid credentials');
  const [salt,key]=u.password.split(':');
  if(!timingSafeEqual(scryptSync(password,salt,64),Buffer.from(key,'hex')))fail('Invalid credentials');
  return {id:u.id,token:issueToken(db,u.id),profile:JSON.parse(u.profile)};
}
export function authenticate(db,token){
  if(!token)return null;
  return db.prepare('SELECT users.* FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.hash=? AND sessions.expires>?').get(hash(token),Date.now())||null;
}
export function getProfile(db,id){const u=db.prepare('SELECT profile FROM users WHERE id=?').get(id);if(!u)fail('Unknown user');return JSON.parse(u.profile)}
export function updateProfile(db,id,p){
  return transaction(db,()=>{
    const profile=profileOf({...getProfile(db,id),...p});
    db.prepare('UPDATE users SET profile=? WHERE id=?').run(JSON.stringify(profile),id);
    db.prepare('UPDATE carts SET version=version+1 WHERE user_id=?').run(id);
    return profile;
  });
}
function distance(a,b,c,d){
  const rad=x=>x*Math.PI/180,dy=rad(c-a),dx=rad(d-b);
  const h=Math.sin(dy/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(dx/2)**2;
  return 6371*2*Math.asin(Math.sqrt(Math.min(1,h)));
}
export function eligible(d,p){
  const diet=p.diet==='nonveg'||d.diet==='veg'||(p.diet==='eggetarian'&&d.diet==='egg');
  return diet&&(p.diet!=='jain'||!!d.jain)&&!JSON.parse(d.allergens).some(a=>p.allergens.includes(a));
}
function dishRow(d){return {...d,jain:!!d.jain,allergens:JSON.parse(d.allergens)}}
function restaurantRow(r,p){
  const km=distance(...p.coordinates,r.lat,r.lon);
  return {id:r.id,name:r.name,city:r.city,cuisine:r.cuisine,rating:r.rating,open:!!r.open,distanceKm:Math.round(km*100)/100,travelMinutes:Math.ceil(km/18*60),description:r.description};
}
export function search(db,id,q={}){
  const p=getProfile(db,id),limit=Math.min(120,Math.max(1,q.limit??20));
  const budget=Math.min(p.budget,q.max_price??p.budget);
  const rows=db.prepare('SELECT * FROM restaurants WHERE city=?').all(p.city);
  return rows.filter(r=>(q.include_closed||r.open)&&(!q.cuisine||r.cuisine.toLowerCase().includes(q.cuisine.toLowerCase()))&&(!q.restaurant_name||r.name.toLowerCase().includes(q.restaurant_name.toLowerCase()))&&r.rating>=(q.min_rating??0)).map(r=>{
    const dishes=db.prepare('SELECT * FROM dishes WHERE restaurant_id=?').all(r.id).filter(d=>eligible(d,p)&&(!q.dish_name||d.name.toLowerCase().includes(q.dish_name.toLowerCase()))&&d.price<=budget&&(!q.veg||d.diet==='veg')&&(!q.jain||d.jain)&&d.spice>=(q.min_spice??0)&&d.spice<=(q.max_spice??5));
    const rr=restaurantRow(r,p);
    return {...rr,matchingDishes:dishes.length,minPrice:dishes.length?Math.min(...dishes.map(d=>d.price)):null,etaMinutes:dishes.length?Math.min(...dishes.map(d=>d.prep))+rr.travelMinutes:null};
  }).filter(r=>r.matchingDishes&&r.etaMinutes<=(q.max_eta??Infinity)).sort((a,b)=>a.etaMinutes-b.etaMinutes||b.rating-a.rating||a.id-b.id).slice(0,limit);
}
export function menu(db,id,rid){
  const p=getProfile(db,id),r=db.prepare('SELECT * FROM restaurants WHERE id=?').get(rid);
  if(!r||r.city!==p.city)fail('Restaurant unavailable in your city');
  const rr=restaurantRow(r,p);
  return {restaurant:rr,dishes:db.prepare('SELECT * FROM dishes WHERE restaurant_id=?').all(rid).filter(d=>eligible(d,p)).map(d=>({...dishRow(d),etaMinutes:d.prep+rr.travelMinutes}))};
}
function getDish(db,did){
  return db.prepare('SELECT dishes.*,restaurants.city,restaurants.open,restaurants.name restaurant_name FROM dishes JOIN restaurants ON restaurants.id=dishes.restaurant_id WHERE dishes.id=?').get(did);
}
function validateDish(d,p){
  if(!d||d.city!==p.city||!d.open)fail('Restaurant is closed or unavailable');
  if(!eligible(d,p))fail('Dish violates diet or allergen restrictions');
}
export function cart(db,id){
  const p=getProfile(db,id);
  const items=db.prepare('SELECT dishes.*,cart_items.quantity,restaurants.name restaurant_name,restaurants.open,restaurants.city FROM cart_items JOIN dishes ON dishes.id=cart_items.dish_id JOIN restaurants ON restaurants.id=dishes.restaurant_id WHERE cart_items.user_id=? ORDER BY dishes.id').all(id);
  return {items:items.map(d=>({...dishRow(d),eligible:eligible(d,p)&&!!d.open&&d.city===p.city,lineTotal:d.price*d.quantity})),total:items.reduce((n,d)=>n+d.price*d.quantity,0),budget:p.budget,version:db.prepare('SELECT version FROM carts WHERE user_id=?').get(id).version};
}
export function mutateCart(db,id,did,quantity=1,mode='add'){
  return transaction(db,()=>{
    if(!Number.isSafeInteger(quantity)||quantity<0||quantity>50)fail('Invalid quantity');
    const old=db.prepare('SELECT quantity FROM cart_items WHERE user_id=? AND dish_id=?').get(id,did)?.quantity||0;
    const n=mode==='remove'?0:mode==='set'?quantity:old+quantity;
    if(n>50)fail('Quantity exceeds limit');
    if(n===0){db.prepare('DELETE FROM cart_items WHERE user_id=? AND dish_id=?').run(id,did)}
    else{
      const p=getProfile(db,id),d=getDish(db,did);validateDish(d,p);
      const existing=db.prepare('SELECT dishes.restaurant_id FROM cart_items JOIN dishes ON dishes.id=cart_items.dish_id WHERE user_id=? AND dish_id<>? LIMIT 1').get(id,did);
      if(existing&&existing.restaurant_id!==d.restaurant_id)fail('Cart contains another restaurant. Remove its items first.');
      const total=cart(db,id).total+(n-old)*d.price;
      if(total>p.budget)fail('Cart exceeds your budget of ₹'+p.budget);
      db.prepare('INSERT INTO cart_items VALUES(?,?,?) ON CONFLICT(user_id,dish_id) DO UPDATE SET quantity=excluded.quantity').run(id,did,n);
    }
    db.prepare('UPDATE carts SET version=version+1 WHERE user_id=?').run(id);
    return cart(db,id);
  });
}
function digest(c,p){return hash(JSON.stringify([c.version,c.items.map(d=>[d.id,d.quantity,d.price]),c.total,p]))}
function checkedCart(db,id){
  const c=cart(db,id),p=getProfile(db,id);
  if(!c.items.length)fail('Cart is empty');
  for(const d of c.items)validateDish(getDish(db,d.id),p);
  if(c.total>p.budget)fail('Cart exceeds your budget');
  return [c,p];
}
export function preview(db,id){
  return transaction(db,()=>{
    const [c,p]=checkedCart(db,id),confirmationId=randomBytes(24).toString('base64url'),expires=Date.now()+300000;
    db.prepare('INSERT INTO confirmations(id,user_id,digest,expires) VALUES(?,?,?,?)').run(confirmationId,id,digest(c,p),expires);
    return {confirmationId,confirmation_id:confirmationId,expires,cart:c,address:p.address,requiresAdditionalConfirmation:c.total>2000};
  });
}
export function place(db,id,confirmationId,acknowledgeHighBudget=false){
  return transaction(db,()=>{
    const cf=db.prepare('SELECT * FROM confirmations WHERE id=? AND user_id=?').get(confirmationId,id);
    if(!cf||cf.used||cf.expires<=Date.now())fail('Valid unexpired confirmation required');
    const [c,p]=checkedCart(db,id);
    if(cf.digest!==digest(c,p))fail('Cart or profile changed. Preview again.');
    if(c.total>2000&&acknowledgeHighBudget!==true)fail('Explicit additional confirmation required above ₹2,000');
    const orderId=randomUUID(),created=Date.now(),snapshot={items:c.items,address:p.address,total:c.total};
    db.prepare('INSERT INTO orders(id,user_id,snapshot,total,created) VALUES(?,?,?,?,?)').run(orderId,id,JSON.stringify(snapshot),c.total,created);
    db.prepare('UPDATE confirmations SET used=1 WHERE id=?').run(confirmationId);
    db.prepare('DELETE FROM cart_items WHERE user_id=?').run(id);
    db.prepare('UPDATE carts SET version=version+1 WHERE user_id=?').run(id);
    return {orderId,status:'PLACED',...snapshot};
  });
}
export function track(db,id,orderId){
  const o=db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(orderId,id);
  if(!o)fail('Order not found');
  const elapsed=Date.now()-o.created;
  const status=o.cancelled?'CANCELLED':elapsed>=60000?'DELIVERED':elapsed>=40000?'OUT_FOR_DELIVERY':elapsed>=20000?'PREPARING':elapsed>=5000?'ACCEPTED':'PLACED';
  return {orderId:o.id,status,created:o.created,...JSON.parse(o.snapshot)};
}
export function cancel(db,id,orderId){
  return transaction(db,()=>{
    const o=track(db,id,orderId);
    if(!['PLACED','ACCEPTED'].includes(o.status))fail('Order can no longer be cancelled');
    db.prepare('UPDATE orders SET cancelled=1 WHERE id=? AND user_id=?').run(orderId,id);
    return track(db,id,orderId);
  });
}
