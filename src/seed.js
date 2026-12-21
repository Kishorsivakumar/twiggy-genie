import { readFileSync } from 'node:fs';
export const cities={
  Bengaluru:[12.9716,77.5946],Mumbai:[19.076,72.8777],Delhi:[28.6139,77.209],
  Hyderabad:[17.385,78.4867],Chennai:[13.0827,80.2707],Pune:[18.5204,73.8567]
};
export const allergens=['peanut','milk','egg','soy','wheat','tree_nut','sesame','fish','shellfish'];
const aliases={dairy:'milk',gluten:'wheat'};
export function seed(db){
  if(db.prepare('SELECT count(*) n FROM restaurants').get().n)return;
  const read=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url),'utf8'));
  const restaurants=read('restaurants'),dishes=read('dishes');
  const r=db.prepare('INSERT INTO restaurants(id,name,city,cuisine,lat,lon,rating,open,description) VALUES(?,?,?,?,?,?,?,?,?)');
  const d=db.prepare('INSERT INTO dishes(id,restaurant_id,name,diet,jain,spice,allergens,price,prep) VALUES(?,?,?,?,?,?,?,?,?)');
  db.exec('BEGIN');
  try{
    for(const x of restaurants){
      if(!cities[x.city]||!Number.isFinite(x.lat)||!Number.isFinite(x.lng))throw new Error('Invalid restaurant '+x.id);
      r.run(x.id,x.name,x.city,x.cuisine,x.lat,x.lng,x.rating,+x.is_open,x.description||'');
    }
    for(const x of dishes){
      const a=x.allergens.map(v=>aliases[v]||v);
      if(a.some(v=>!allergens.includes(v))||!['veg','egg','nonveg'].includes(x.veg_type)||!Number.isInteger(x.spice_level)||x.spice_level<0||x.spice_level>5)throw new Error('Invalid dish '+x.id);
      d.run(x.id,x.restaurant_id,x.name,x.veg_type,+x.jain_friendly,x.spice_level,JSON.stringify(a),x.price,x.prep_minutes);
    }
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
}
