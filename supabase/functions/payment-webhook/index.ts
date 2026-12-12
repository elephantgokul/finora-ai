import { createClient } from 'npm:@supabase/supabase-js@2';
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
async function hmac(secret:string,message:string){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(message)));}
const hex=(bytes:Uint8Array)=>[...bytes].map(x=>x.toString(16).padStart(2,'0')).join('');
function equal(a:string,b:string){if(a.length!==b.length)return false;let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0;}
Deno.serve(async req=>{
  if(req.method!=='POST')return response({error:'Method not allowed.'},405);const provider=Deno.env.get('PAYMENT_PROVIDER');if(!['razorpay','stripe'].includes(provider||''))return response({error:'Payment provider is not configured.'},503);
  const raw=await req.text();let payload:any;try{payload=JSON.parse(raw);}catch{return response({error:'Invalid webhook body.'},400);}let eventId='',eventType='',signatureValid=false;
  if(provider==='razorpay'){
    const secret=Deno.env.get('RAZORPAY_WEBHOOK_SECRET')||'',sig=req.headers.get('x-razorpay-signature')||'';if(!secret||!sig)return response({error:'Webhook signature is missing.'},401);
    signatureValid=equal(hex(await hmac(secret,raw)),sig.toLowerCase());eventId=String(payload?.id||'');eventType=String(payload?.event||'');
  }else{
    const secret=Deno.env.get('STRIPE_WEBHOOK_SECRET')||'',header=req.headers.get('stripe-signature')||'',parts=Object.fromEntries(header.split(',').map(x=>x.split('=').map(y=>y.trim())));const ts=Number(parts.t),sig=parts.v1||'';
    if(!secret||!ts||!sig||Math.abs(Date.now()/1000-ts)>300)return response({error:'Webhook signature is missing or expired.'},401);
    signatureValid=equal(hex(await hmac(secret,`${ts}.${raw}`)),sig);eventId=String(payload?.id||'');eventType=String(payload?.type||'');
  }
  if(!signatureValid)return response({error:'Webhook signature verification failed.'},401);if(!eventId||!eventType)return response({error:'Webhook event identifiers are missing.'},400);
  const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);const obj=provider==='razorpay'?payload?.payload?.subscription?.entity||payload?.payload?.payment?.entity||{}:payload?.data?.object||{};
  const subscriptionId=provider==='razorpay'?String(obj.subscription_id||obj.id||''):String(obj.subscription||obj.id||'');const metadata=provider==='stripe'?obj.metadata||{}:{};let workspaceId=String(metadata.workspace_id||'');let planId=String(metadata.plan_id||'');
  const {data:existing}=await admin.from('payment_history').select('id').eq('provider',provider).eq('provider_event_id',eventId).maybeSingle();if(existing)return response({received:true,duplicate:true});
  let current:any=null;if(subscriptionId){const q=await admin.from('subscriptions').select('*').eq('provider',provider).eq('provider_subscription_id',subscriptionId).maybeSingle();current=q.data;if(current){workspaceId=current.workspace_id;planId=current.plan_id;}}
  if(!workspaceId||!planId)return response({error:'Webhook is verified, but no mapped workspace plan was found. Configure subscription metadata/provider IDs.'},202);
  const mapped:Record<string,string>=provider==='razorpay'?{'subscription.activated':'active','subscription.charged':'active','subscription.halted':'past_due','subscription.cancelled':'cancelled','subscription.paused':'paused','subscription.resumed':'active'}:{'customer.subscription.created':'active','customer.subscription.updated':'active','customer.subscription.deleted':'cancelled','invoice.paid':'active','invoice.payment_failed':'past_due'};
  const status=mapped[eventType];if(status&&current){const periodStart=obj.current_start?new Date(Number(obj.current_start)*1000).toISOString():current.current_period_start;const periodEnd=obj.current_end?new Date(Number(obj.current_end)*1000).toISOString():current.current_period_end;await admin.from('subscriptions').update({status,current_period_start:periodStart,current_period_end:periodEnd,cancel_at_period_end:status==='cancelled'}).eq('id',current.id);}
  const amount=provider==='razorpay'&&Number.isFinite(Number(obj.amount))?Number(obj.amount)/100:provider==='stripe'&&Number.isFinite(Number(obj.amount_paid))?Number(obj.amount_paid)/100:null;
  const paymentSucceeded=provider==='razorpay'?['subscription.charged','payment.captured'].includes(eventType):['invoice.paid','payment_intent.succeeded'].includes(eventType);
  const {error:historyError}=await admin.from('payment_history').insert({workspace_id:workspaceId,provider,provider_event_id:eventId,provider_payment_id:String(obj.payment_id||obj.id||''),status:eventType,amount,currency:String(obj.currency||'').toUpperCase()||null,paid_at:paymentSucceeded?new Date().toISOString():null,metadata:{event_type:eventType,subscription_id:subscriptionId,plan_id:planId}});
  if(historyError){console.error('Payment event persistence failed',historyError.message);return response({error:'Verified payment event could not be recorded.'},500);}return response({received:true});
});
