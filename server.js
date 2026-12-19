const http = require('http');
const fs = require('fs');
const path = require('path');
const DATA = path.join(__dirname, 'data.json');
const PORT = process.env.PORT || 3000;
const COINS = [
  ['bitcoin','BTC'],['ethereum','ETH'],['binancecoin','BNB'],['solana','SOL'],
  ['ripple','XRP'],['cardano','ADA'],['dogecoin','DOGE'],['tron','TRX']
];
const DEFAULT = {balance:1000, initialBalance:1000, tradeSize:50, stopLoss:2, takeProfit:4, auto:true, positions:[], history:[], lastScan:null, lastError:null, prices:{}};
let state = load();
function load(){ try { return {...DEFAULT, ...JSON.parse(fs.readFileSync(DATA,'utf8'))}; } catch { return structuredClone(DEFAULT); } }
function save(){ fs.writeFileSync(DATA, JSON.stringify(state,null,2)); }
function send(res, code, obj, type='application/json; charset=utf-8'){res.writeHead(code,{'Content-Type':type,'Access-Control-Allow-Origin':'*'});res.end(type.startsWith('application/json')?JSON.stringify(obj):obj);}
function publicState(){
 const openValue=state.positions.reduce((s,p)=>s+p.qty*(state.prices[p.symbol]?.price||p.entry),0);
 const equity=state.balance+openValue;
 const unrealized=state.positions.reduce((s,p)=>s+p.qty*((state.prices[p.symbol]?.price||p.entry)-p.entry),0);
 return {...state, equity, unrealized, totalPnl:equity-state.initialBalance};
}
async function scan(){
 try {
  const ids=COINS.map(x=>x[0]).join(',');
  const url=`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${ids}&price_change_percentage=24h`;
  const r=await fetch(url,{headers:{'accept':'application/json'},signal:AbortSignal.timeout(15000)});
  if(!r.ok) throw new Error(`CoinGecko پاسخ ${r.status} داد`);
  const rows=await r.json();
  for(const c of rows) state.prices[c.symbol.toUpperCase()]={price:c.current_price,change:c.price_change_percentage_24h||0,name:c.name};
  state.lastScan=new Date().toISOString(); state.lastError=null;
  managePositions();
  if(state.auto) openSignalTrades();
  save();
 } catch(e){state.lastError=e.message; save();}
}
function managePositions(){
 const keep=[];
 for(const p of state.positions){
  const price=state.prices[p.symbol]?.price;
  if(!price){keep.push(p);continue;}
  const pct=(price-p.entry)/p.entry*100;
  let reason=null;
  if(pct<=-state.stopLoss) reason='حد ضرر آزمایشی';
  else if(pct>=state.takeProfit) reason='حد سود آزمایشی';
  if(reason){const pnl=p.qty*(price-p.entry);state.balance+=p.qty*price;state.history.unshift({...p,exit:price,pnl,closedAt:new Date().toISOString(),reason});}
  else keep.push(p);
 }
 state.positions=keep; state.history=state.history.slice(0,300);
}
function openSignalTrades(){
 // Demo-only momentum rule; this is not an AI prediction or a proven profitable strategy.
 for(const [id,symbol] of COINS){
  const q=state.prices[symbol]; if(!q || q.change<1.5) continue;
  if(state.positions.some(p=>p.symbol===symbol)) continue;
  if(state.balance<state.tradeSize) break;
  const qty=state.tradeSize/q.price;
  state.balance-=state.tradeSize;
  state.positions.push({id:Date.now()+Math.random(),symbol,name:q.name,entry:q.price,qty,invested:state.tradeSize,openedAt:new Date().toISOString()});
 }
}
const server=http.createServer((req,res)=>{
 if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type'});return res.end();}
 if(req.url==='/health') return send(res,200,{ok:true,service:'YASMIN AI V5'});
 if(req.url==='/api/status') return send(res,200,publicState());
 if(req.url==='/api/scan' && req.method==='POST'){scan().then(()=>send(res,200,publicState()));return;}
 if(req.url==='/api/settings' && req.method==='POST'){
  let body='';req.on('data',d=>body+=d);req.on('end',()=>{try{const b=JSON.parse(body);if(typeof b.auto==='boolean')state.auto=b.auto;if(Number.isFinite(+b.tradeSize)&&+b.tradeSize>=5&&+b.tradeSize<=250)state.tradeSize=+b.tradeSize;if(Number.isFinite(+b.stopLoss)&&+b.stopLoss>=0.5&&+b.stopLoss<=20)state.stopLoss=+b.stopLoss;if(Number.isFinite(+b.takeProfit)&&+b.takeProfit>=0.5&&+b.takeProfit<=50)state.takeProfit=+b.takeProfit;save();send(res,200,publicState());}catch{send(res,400,{error:'درخواست نامعتبر'});}});return;
 }
 if(req.url==='/api/close' && req.method==='POST'){
  let body='';req.on('data',d=>body+=d);req.on('end',()=>{try{const {id}=JSON.parse(body);const p=state.positions.find(x=>String(x.id)===String(id));if(!p)return send(res,404,{error:'معامله پیدا نشد'});const price=state.prices[p.symbol]?.price||p.entry;const pnl=p.qty*(price-p.entry);state.balance+=p.qty*price;state.positions=state.positions.filter(x=>String(x.id)!==String(id));state.history.unshift({...p,exit:price,pnl,closedAt:new Date().toISOString(),reason:'بستن دستی'});save();send(res,200,publicState());}catch{send(res,400,{error:'درخواست نامعتبر'});}});return;
 }
 const file=req.url==='/'?'/index.html':req.url;
 const full=path.join(__dirname,'public',path.basename(file));
 if(!full.startsWith(path.join(__dirname,'public')))return send(res,403,'Forbidden','text/plain');
 fs.readFile(full,(e,b)=>{if(e)return send(res,404,'Not found','text/plain');send(res,200,b.toString(),file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':'text/html; charset=utf-8');});
});
server.listen(PORT,()=>{console.log(`YASMIN AI V5 listening on ${PORT}`);scan();setInterval(scan,60000);});
