/* eslint-env node */
// Disposable emulator backend. No Firebase, Twilio, Stripe or physical-device access.
// Start with: node scripts/kiosk-installer-preview.cjs
const http = require('node:http');
const crypto = require('node:crypto');
const {createInstallerEnrollment} = require('../functions/kioskInstallerEnrollment');
const {database} = require('../functions/testHelpers/kioskSetupDatabase');
const {contacts} = require('../functions/config/kioskSetupInstallers.json');
const {db,docs} = database();
contacts.forEach(contact => docs.set('users/'+contact.uid, {role:'admin',active:true,username:contact.id}));
docs.set('kiosks/preview-US8014', {stationid:'US8014',active:true,info:{country:'US',location:'Emulator preview',address:'123 Test St',city:'Test City',state:'CA',zip:'90001'},
  hardware:{vendor:'besiter',checkoutExecution:'backend',gateway:'STRIPE',gatewayoptions:'FULLPRICE'},
  pricing:{text:'LEASE - SIMPLE DAILY',currency:'US',initialperiod:24,authamount:30,dailyprice:3,buyprice:30,overdue:30},
  modules:[{id:'preview-module',slots:Array.from({length:4},(_,i)=>({position:i+1}))}]});
const keys=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const handle=createInstallerEnrollment({db,admin:{firestore:{FieldValue:{serverTimestamp:()=>new Date(),delete:()=>undefined}}},
  privateKeyPem:keys.privateKey.export({format:'pem',type:'pkcs8'}),
  verify:{send:async()=>({status:'pending',sid:'VE'+'a'.repeat(32)}),check:async(sid,code)=>({status:code==='123456'?'approved':'pending',sid})}});
const codes={'invalid-argument':400,'failed-precondition':400,'unauthenticated':401,'permission-denied':403,'already-exists':409,'resource-exhausted':429};
http.createServer(async(req,res)=>{
  if(req.method!=='POST'||req.url!=='/remote/kioskSetup_action'){res.writeHead(404,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'Preview only: media, terminal and hardware services are not connected.'}}));return;}
  try{
    const parts=[];for await(const chunk of req){parts.push(chunk);if(Buffer.concat(parts).length>100000)throw Error('Request too large');}
    req.rawBody=Buffer.concat(parts);req.body=JSON.parse(req.rawBody.toString());req.ip=req.socket.remoteAddress;req.get=name=>req.headers[name.toLowerCase()];
    const result=await handle(req.body.data,req);res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({result}));
  }catch(error){res.writeHead(codes[error.code]||500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:error.message||'Preview error'}}));}
}).listen(8765,'127.0.0.1',()=>console.log('Emulator setup preview on 127.0.0.1:8765. SMS is simulated; enter 123456.'));
