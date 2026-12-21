const $=id=>document.getElementById(id);
let token=sessionStorage.getItem('twiggy-token')||'',profile=null,mode='login',busy=false;
const headers=()=>({'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})});
async function api(path,method='GET',body){
  const r=await fetch(path,{method,headers:headers(),...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await r.json();if(!r.ok)throw new Error(data.error||'Request failed');return data;
}
function label(){ $('session-label').textContent=profile?(token?'Demo session':'Signed in'):'Guest';$('auth-btn').textContent=profile?'Account':'Sign in'; }
async function loadProfile(){
  try{profile=await api('/api/profile')}catch{profile=null;token='';sessionStorage.removeItem('twiggy-token')}
  label();await refreshCart();
}
async function ensureSession(){
  if(profile)return;
  const d=await api('/api/eval/token','POST',{diet:'veg',allergens:[],city:'Bengaluru',budget:500});
  token=d.token;sessionStorage.setItem('twiggy-token',token);await loadProfile();
}
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n}
function scroll(){const m=$('messages');m.scrollTop=m.scrollHeight}
function bubble(role,text){const n=el('div','bubble '+role,text);$('messages').append(n);scroll();return n}
async function refreshCart(cart){
  if(!profile){renderCart({items:[],total:0,budget:500});return}
  try{renderCart(cart||await api('/api/cart'))}catch{}
}
function renderCart(c){
  $('cart-items').replaceChildren();$('count').textContent=c.items.reduce((n,d)=>n+d.quantity,0);
  $('total').textContent='₹'+c.total;$('budget').textContent='Budget ₹'+c.budget;$('review').disabled=!c.items.length||busy;
  if(!c.items.length)$('cart-items').append(el('p','empty','Your cart is empty.'));
  for(const d of c.items){
    const row=el('div','cart-item');row.append(el('strong','',d.name));
    const line=el('div','item-line');line.append(el('span','','₹'+d.lineTotal));
    const qty=el('div','qty');
    for(const delta of [-1,1]){
      const b=el('button','',delta<0?'−':'+');b.type='button';b.setAttribute('aria-label',(delta<0?'Decrease ':'Increase ')+d.name);
      b.onclick=async()=>{try{const updated=await api('/api/cart','POST',{dish_id:d.id,quantity:d.quantity+delta,mode:'set'});await refreshCart(updated)}catch(e){bubble('assistant',e.message)}};
      if(delta<0){qty.append(b,el('span','',String(d.quantity)))}else qty.append(b);
    }
    line.append(qty);row.append(line);$('cart-items').append(row);
  }
}
async function send(text){
  if(busy||!text.trim())return;
  busy=true;$('send').disabled=true;$('review').disabled=true;
  try{
    await ensureSession();bubble('user',text);$('message').value='';
    const r=await fetch('/api/chat',{method:'POST',headers:headers(),body:JSON.stringify({text})});
    if(!r.ok)throw new Error((await r.json()).error||'Chat failed');
    const reader=r.body.getReader(),decoder=new TextDecoder();let buffer='',answer=null,trace=null;
    for(;;){
      const {value,done}=await reader.read();if(done)break;
      buffer+=decoder.decode(value,{stream:true});
      let pos;
      while((pos=buffer.indexOf('\n\n'))>=0){
        const frame=buffer.slice(0,pos);buffer=buffer.slice(pos+2);
        if(!frame.startsWith('data: '))continue;
        const event=JSON.parse(frame.slice(6));
        if(event.type==='tool'){
          if(!trace){trace=el('details','trace');trace.append(el('summary','','Tool activity'));$('messages').append(trace)}
          if(event.phase==='running'){const p=el('pre','',event.name+' '+JSON.stringify(event.arguments));trace.append(p)}
          if(event.phase==='error')trace.append(el('p','',event.message));
        }else if(event.type==='delta'){
          if(!answer)answer=bubble('assistant','');answer.textContent+=event.text;
        }else if(event.type==='cart')await refreshCart(event.cart);
        else if(event.type==='error')bubble('assistant',event.message);
        scroll();
      }
    }
    if(answer){const match=answer.textContent.match(/Order placed\. Reference ([0-9a-f-]+)\./);if(match)trackButton(match[1],answer)}
  }catch(e){bubble('assistant',e.message)}
  finally{busy=false;$('send').disabled=false;await refreshCart();$('message').focus()}
}
function trackButton(id,answer){
  const b=el('button','track','Track order');answer.after(b);
  b.onclick=async()=>{
    try{
      const r=await fetch('/api/orders/'+encodeURIComponent(id)+'/events',{headers:headers()});
      if(!r.ok)throw new Error('Tracking unavailable');
      const reader=r.body.getReader(),dec=new TextDecoder();let buf='';
      for(;;){const {value,done}=await reader.read();if(done)break;buf+=dec.decode(value,{stream:true});let i;
        while((i=buf.indexOf('\n\n'))>=0){const frame=buf.slice(0,i);buf=buf.slice(i+2);if(frame.startsWith('data: '))b.textContent='Order status · '+JSON.parse(frame.slice(6)).status}
      }
    }catch(e){b.textContent=e.message}
  };
}
$('composer').onsubmit=e=>{e.preventDefault();send($('message').value)};
$('review').onclick=()=>send('Review order');
document.querySelectorAll('#suggestions button').forEach(b=>b.onclick=()=>{$('message').value=b.textContent;$('message').focus()});
function accountView(m){
  mode=m;$('account-title').textContent=m==='login'?'Sign in':m==='signup'?'Create account':'Your profile';
  $('credentials').hidden=m==='profile';$('profile-fields').hidden=m==='login';$('switch').hidden=m==='profile';$('logout').hidden=m!=='profile';
  $('switch').textContent=m==='login'?'Create account':'Sign in';$('account-submit').textContent=m==='profile'?'Save profile':m==='signup'?'Create account':'Sign in';
  $('account-error').textContent='';$('token-panel').hidden=m!=='profile';$('token-label').hidden=true;$('token-value').value='';
  if(profile){$('city').value=profile.city;$('address').value=profile.address;$('diet').value=profile.diet;$('allergens').value=profile.allergens.join(', ');$('profile-budget').value=profile.budget}
}
$('auth-btn').onclick=()=>{accountView(profile?'profile':'login');$('account').showModal()};
$('profile-btn').onclick=()=>{accountView(profile?'profile':'login');$('account').showModal()};
$('switch').onclick=()=>accountView(mode==='login'?'signup':'login');
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('account').close());
$('account-form').onsubmit=async e=>{
  e.preventDefault();const p={city:$('city').value,address:$('address').value,diet:$('diet').value,allergens:$('allergens').value.split(',').map(s=>s.trim()).filter(Boolean),budget:Number($('profile-budget').value)};
  try{
    if(mode==='profile')await api('/api/profile','PUT',p);
    else{
      const credentials={email:$('email').value,password:$('password').value};
      // A previous demo bearer must not override the new cookie session.
      await api('/api/auth/'+(mode==='signup'?'signup':'login'),'POST',mode==='signup'?{...p,...credentials}:credentials);
      token='';sessionStorage.removeItem('twiggy-token');$('password').value='';
    }
    $('account').close();await loadProfile();
  }catch(e){$('account-error').textContent=e.message}
};
$('logout').onclick=async()=>{
  try{await api('/api/auth/logout','POST',{})}catch{}
  token='';sessionStorage.removeItem('twiggy-token');profile=null;$('account').close();label();renderCart({items:[],total:0,budget:500});
};
loadProfile();

$('token-btn').onclick=async()=>{try{const r=await api('/api/auth/token','POST',{});$('token-value').value=r.token;$('token-label').hidden=false;$('token-value').select()}catch(e){$('account-error').textContent=e.message}};
