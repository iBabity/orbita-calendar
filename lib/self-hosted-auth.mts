// Login próprio para quando o Órbita roda direto na Cloudflare (fora do Sites).
// Ativado só com ORBITA_AUTH=google. Ele atende as mesmas rotas que o app já usa
// (/signin-with-chatgpt, /signout-with-chatgpt e /callback), entra com a conta
// Google e repassa a identidade nos cabeçalhos oai-authenticated-user-*, que
// o resto do app já sabe ler. Cabeçalhos com esse nome vindos de fora são
// sempre removidos, então ninguém consegue se passar por outro usuário.
import {isAllowedEmail} from './access-policy.mts';

export const SESSION_COOKIE='__Host-orbita-session';
export const LOGIN_COOKIE='__Host-orbita-login';
const SESSION_DAYS=30;
const LOGIN_SECONDS=600;
const IDENTITY_PREFIX='oai-authenticated-user-';
const SIGN_IN='/signin-with-chatgpt',SIGN_OUT='/signout-with-chatgpt',CALLBACK='/callback';
const NO_STORE={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};

export type AuthEnv={ORBITA_AUTH?:unknown;ORBITA_SESSION_SECRET?:unknown;ORBITA_ALLOWED_EMAILS?:unknown;GOOGLE_CLIENT_ID?:unknown;GOOGLE_CLIENT_SECRET?:unknown;GOOGLE_REDIRECT_URI?:unknown};
type Config={secret:string;clientId:string;clientSecret:string;origin:string;allowed:unknown};
export type Session={sub:string;email:string;name:string;exp:number};

export function selfHostedAuthEnabled(env:AuthEnv){return env.ORBITA_AUTH==='google'}

function config(env:AuthEnv):Config|null{
 const {ORBITA_SESSION_SECRET:secret,GOOGLE_CLIENT_ID:clientId,GOOGLE_CLIENT_SECRET:clientSecret,GOOGLE_REDIRECT_URI:redirect}=env;
 if(typeof secret!=='string'||secret.length<32||typeof clientId!=='string'||!clientId||typeof clientSecret!=='string'||!clientSecret||typeof redirect!=='string')return null;
 try{const url=new URL(redirect);if(url.protocol!=='https:')return null;return {secret,clientId,clientSecret,origin:url.origin,allowed:env.ORBITA_ALLOWED_EMAILS}}catch{return null}
}

const enc=new TextEncoder();
function b64url(bytes:Uint8Array){let s='';for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')}
function unb64url(value:string){const s=atob(value.replaceAll('-','+').replaceAll('_','/'));return Uint8Array.from(s,c=>c.charCodeAt(0))}
async function hmacKey(secret:string){return crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])}
export async function signValue(secret:string,purpose:string,value:unknown){
 const body=b64url(enc.encode(JSON.stringify(value)));
 const mac=new Uint8Array(await crypto.subtle.sign('HMAC',await hmacKey(secret),enc.encode(purpose+'.'+body)));
 return body+'.'+b64url(mac);
}
export async function verifyValue<T>(secret:string,purpose:string,token:string|undefined):Promise<T|null>{
 if(!token||token.length>4096)return null;
 const [body,mac,...extra]=token.split('.');if(!body||!mac||extra.length)return null;
 try{
  if(!(await crypto.subtle.verify('HMAC',await hmacKey(secret),unb64url(mac),enc.encode(purpose+'.'+body))))return null;
  return JSON.parse(new TextDecoder().decode(unb64url(body))) as T;
 }catch{return null}
}
function randomToken(){return b64url(crypto.getRandomValues(new Uint8Array(32)))}
async function challenge(verifier:string){return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(verifier))))}

export function readCookie(header:string|null,name:string){
 for(const part of (header||'').split(';')){const p=part.trim();if(p.startsWith(name+'='))return p.slice(name.length+1)}
 return undefined;
}
function cookie(name:string,value:string,maxAge:number){return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`}

export function safeReturnTo(value:string|null){
 if(!value||!value.startsWith('/')||value.startsWith('//')||value.includes('\\'))return '/';
 try{const url=new URL(value,'https://app.local');if(url.origin!=='https://app.local'||[SIGN_IN,SIGN_OUT,CALLBACK].includes(url.pathname))return '/';return url.pathname+url.search+url.hash}catch{return '/'}
}

function stripIdentity(request:Request,session:Session|null){
 const headers=new Headers(request.headers);
 for(const name of [...headers.keys()])if(name.toLowerCase().startsWith(IDENTITY_PREFIX))headers.delete(name);
 if(session){
  headers.set(IDENTITY_PREFIX+'id','google-'+session.sub);
  headers.set(IDENTITY_PREFIX+'email',session.email);
  if(session.name){headers.set(IDENTITY_PREFIX+'full-name',encodeURIComponent(session.name));headers.set(IDENTITY_PREFIX+'full-name-encoding','percent-encoded-utf-8')}
 }
 return new Request(request,{headers});
}
function status(code:number,extra:Record<string,string>={}){return new Response(null,{status:code,headers:{...NO_STORE,...extra}})}
function redirect(location:string,cookies:string[]=[],code=302){
 const headers=new Headers({...NO_STORE,Location:location});for(const c of cookies)headers.append('Set-Cookie',c);
 return new Response(null,{status:code,headers});
}
function isPrefetch(request:Request){
 const h=request.headers;if(h.get('next-router-prefetch')!==null||h.get('x-middleware-prefetch')==='1')return true;
 return [h.get('purpose'),h.get('sec-purpose')].some(v=>!!v&&v.split(/[;,]/).some(p=>p.trim().toLowerCase()==='prefetch'));
}

export async function readSession(request:Request,env:AuthEnv,now=Date.now()):Promise<Session|null>{
 const cfg=config(env);if(!cfg)return null;
 const s=await verifyValue<Session>(cfg.secret,'session',readCookie(request.headers.get('cookie'),SESSION_COOKIE));
 if(!s||typeof s.sub!=='string'||typeof s.email!=='string'||typeof s.exp!=='number'||s.exp<=now)return null;
 // A lista de convidados é conferida em toda requisição: tirar alguém dela corta o acesso na hora.
 return isAllowedEmail(s.email,cfg.allowed)?s:null;
}

type Fetcher=typeof fetch;
/** Devolve uma Response (rotas de login) ou a Request a ser repassada ao app. */
export async function handleSelfHostedAuth(request:Request,env:AuthEnv,fetcher:Fetcher=fetch):Promise<Response|Request>{
 const url=new URL(request.url),path=url.pathname;
 if(path!==SIGN_IN&&path!==SIGN_OUT&&path!==CALLBACK)return stripIdentity(request,await readSession(request,env));
 const cfg=config(env);
 if(!cfg)return new Response('Login ainda não configurado no servidor.',{status:503,headers:NO_STORE});
 // O login só acontece no endereço oficial, o mesmo cadastrado no Google.
 if(url.origin!==cfg.origin)return redirect(cfg.origin+path+url.search);
 if(isPrefetch(request))return status(204);
 const origin=request.headers.get('origin');
 // O retorno do Google é naturalmente cross-site; as outras rotas não.
 if(path!==CALLBACK&&((origin&&origin!==url.origin)||request.headers.get('sec-fetch-site')==='cross-site'))return status(403);

 if(path===SIGN_OUT){
  if(request.method!=='GET'&&request.method!=='POST')return status(405,{Allow:'GET, POST'});
  return redirect(safeReturnTo(url.searchParams.get('return_to')),[cookie(SESSION_COOKIE,'',0)],request.method==='POST'?303:302);
 }
 if(request.method!=='GET')return status(405,{Allow:'GET'});

 if(path===SIGN_IN){
  const state=randomToken(),verifier=randomToken();
  const pending=await signValue(cfg.secret,'login',{state,verifier,returnTo:safeReturnTo(url.searchParams.get('return_to')),exp:Date.now()+LOGIN_SECONDS*1000});
  const google=new URL('https://accounts.google.com/o/oauth2/v2/auth');
  google.search=new URLSearchParams({client_id:cfg.clientId,redirect_uri:cfg.origin+CALLBACK,response_type:'code',scope:'openid email profile',prompt:'select_account',state,code_challenge:await challenge(verifier),code_challenge_method:'S256'}).toString();
  return redirect(google.toString(),[cookie(LOGIN_COOKIE,pending,LOGIN_SECONDS)]);
 }

 // CALLBACK
 const clear=cookie(LOGIN_COOKIE,'',0);
 const pending=await verifyValue<{state:string;verifier:string;returnTo:string;exp:number}>(cfg.secret,'login',readCookie(request.headers.get('cookie'),LOGIN_COOKIE));
 const state=url.searchParams.get('state');
 if(!pending||pending.exp<=Date.now()||!state||state!==pending.state)return redirect('/?login=invalid_state',[clear]);
 const code=url.searchParams.get('code');
 if(url.searchParams.has('error')||!code||code.length>8192)return redirect('/?login=cancelled',[clear]);
 try{
  const token=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:cfg.clientId,client_secret:cfg.clientSecret,grant_type:'authorization_code',code,redirect_uri:cfg.origin+CALLBACK,code_verifier:pending.verifier}),redirect:'manual',signal:AbortSignal.timeout(15000)});
  const data=await token.json() as {access_token?:unknown};
  if(!token.ok||typeof data.access_token!=='string')return redirect('/?login=failed',[clear]);
  const info=await fetcher('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+data.access_token},redirect:'manual',signal:AbortSignal.timeout(15000)});
  const account=await info.json() as {sub?:unknown;email?:unknown;email_verified?:unknown;name?:unknown};
  if(!info.ok||typeof account.sub!=='string'||typeof account.email!=='string'||account.email_verified!==true)return redirect('/?login=failed',[clear]);
  // Quem não está na lista nem recebe sessão.
  if(!isAllowedEmail(account.email,cfg.allowed))return redirect('/access-denied',[clear]);
  const session:Session={sub:account.sub,email:account.email,name:typeof account.name==='string'?account.name.slice(0,200):'',exp:Date.now()+SESSION_DAYS*86400000};
  return redirect(pending.returnTo,[clear,cookie(SESSION_COOKIE,await signValue(cfg.secret,'session',session),SESSION_DAYS*86400)]);
 }catch{return redirect('/?login=failed',[clear])}
}
