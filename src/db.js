import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { seed } from './seed.js';
export function openDb(path=process.env.DB_PATH || './data/twiggy.sqlite'){
  if(path!==':memory:') mkdirSync(dirname(path),{recursive:true});
  const db=new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS restaurants(id TEXT PRIMARY KEY,name TEXT,city TEXT,cuisine TEXT,lat REAL,lon REAL,rating REAL,open INTEGER,description TEXT);
    CREATE TABLE IF NOT EXISTS dishes(id TEXT PRIMARY KEY,restaurant_id TEXT REFERENCES restaurants(id),name TEXT,diet TEXT,jain INTEGER,spice INTEGER,allergens TEXT,price INTEGER,prep INTEGER);
    CREATE INDEX IF NOT EXISTS dish_restaurant ON dishes(restaurant_id);
    CREATE TABLE IF NOT EXISTS carts(user_id TEXT PRIMARY KEY REFERENCES users(id),version INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS cart_items(user_id TEXT REFERENCES users(id),dish_id TEXT REFERENCES dishes(id),quantity INTEGER CHECK(quantity>0),PRIMARY KEY(user_id,dish_id));
    CREATE TABLE IF NOT EXISTS confirmations(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),digest TEXT,expires INTEGER,used INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),snapshot TEXT,total INTEGER,created INTEGER,cancelled INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS chats(user_id TEXT PRIMARY KEY REFERENCES users(id),state TEXT NOT NULL);
  `);
  seed(db);
  return db;
}
export function transaction(db,fn){
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result}
  catch(e){db.exec('ROLLBACK');throw e}
}
