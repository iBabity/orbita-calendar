import test from 'node:test';
import assert from 'node:assert/strict';
import {handleSelfHostedAuth,readSession,signValue,SESSION_COOKIE,LOGIN_COOKIE} from '../lib/self-hosted-auth.mts';

const origin='https://orbita.example.workers.dev';
const env={ORBITA_AUTH:'google',ORBITA_SESSION_SECRET:'x'.repeat(48),ORBITA_ALLOWED_EMAILS:'convidado@example.test',GOOGLE_CLIENT_ID:'client',GOOGLE_CLIENT_SECRET:'secret',GOOGLE_REDIRECT_URI:origin+'/api/google-auth/callback'};
const cookieValue=(res,name)=>res.headers.getSetCookie().find(c=>c.startsWith(name+'='))?.split(';')[0].slice(name.length+1);
const google=(email,verified=true)=>async url=>String(url).includes('/token')?Response.json({access_token:'at'}):Response.json({sub:'123',email,email_verified:verified,name:'Convidado'});

async function login(email,fetcher=google(email)){
 const start=await handleSelfHostedAuth(new Request(origin+'/signin-with-chatgpt?return_to=%2Fgoogle-connection'),env);
 assert.equal(start.status,302);
 const to=new URL(start.headers.get('location'));
 assert.equal(to.origin,'https://accounts.google.com');
 assert.equal(to.searchParams.get('redirect_uri'),origin+'/callback');
 const pending=cookieValue(start,LOGIN_COOKIE);
 return handleSelfHostedAuth(new Request(origin+'/callback?code=abc&state='+to.searchParams.get('state'),{headers:{cookie:LOGIN_COOKIE+'='+pending,'sec-fetch-site':'cross-site'}}),env,fetcher);
}

test('identidade forjada vinda de fora é descartada',async()=>{
 const out=await handleSelfHostedAuth(new Request(origin+'/api/events',{headers:{'oai-authenticated-user-id':'x','OAI-Authenticated-User-Email':'convidado@example.test'}}),env);
 assert.ok(out instanceof Request);
 assert.equal(out.headers.get('oai-authenticated-user-id'),null);
 assert.equal(out.headers.get('oai-authenticated-user-email'),null);
});

test('convidado entra com Google e recebe a identidade nas próximas requisições',async()=>{
 const done=await login('Convidado@Example.test');
 assert.equal(done.headers.get('location'),'/google-connection');
 const session=cookieValue(done,SESSION_COOKIE);assert.ok(session);
 const next=await handleSelfHostedAuth(new Request(origin+'/api/events',{headers:{cookie:SESSION_COOKIE+'='+session}}),env);
 assert.equal(next.headers.get('oai-authenticated-user-id'),'google-123');
 assert.equal(next.headers.get('oai-authenticated-user-email'),'Convidado@Example.test');
});

test('e-mail fora da lista não recebe sessão',async()=>{
 const done=await login('intruso@example.test');
 assert.equal(done.headers.get('location'),'/access-denied');
 assert.equal(cookieValue(done,SESSION_COOKIE),undefined);
});

test('e-mail não verificado não entra',async()=>{
 const done=await login('convidado@example.test',google('convidado@example.test',false));
 assert.equal(cookieValue(done,SESSION_COOKIE),undefined);
});

test('state diferente do cookie é recusado',async()=>{
 const start=await handleSelfHostedAuth(new Request(origin+'/signin-with-chatgpt'),env);
 const res=await handleSelfHostedAuth(new Request(origin+'/callback?code=abc&state=outro',{headers:{cookie:LOGIN_COOKIE+'='+cookieValue(start,LOGIN_COOKIE)}}),env,google('convidado@example.test'));
 assert.equal(res.headers.get('location'),'/?login=invalid_state');
 assert.equal(cookieValue(res,SESSION_COOKIE),undefined);
});

test('sessão adulterada, vencida ou de quem saiu da lista é ignorada',async()=>{
 const make=s=>new Request(origin+'/',{headers:{cookie:SESSION_COOKIE+'='+s}});
 const good=await signValue(env.ORBITA_SESSION_SECRET,'session',{sub:'1',email:'convidado@example.test',name:'',exp:Date.now()+60000});
 assert.ok(await readSession(make(good),env));
 assert.equal(await readSession(make(good.slice(0,-2)+'aa'),env),null);
 assert.equal(await readSession(make(await signValue('y'.repeat(48),'session',{sub:'1',email:'convidado@example.test',name:'',exp:Date.now()+60000})),env),null);
 assert.equal(await readSession(make(await signValue(env.ORBITA_SESSION_SECRET,'session',{sub:'1',email:'convidado@example.test',name:'',exp:Date.now()-1})),env),null);
 assert.equal(await readSession(make(good),{...env,ORBITA_ALLOWED_EMAILS:'outra@example.test'}),null);
 // O cookie de login (outro propósito) não serve como sessão.
 assert.equal(await readSession(make(await signValue(env.ORBITA_SESSION_SECRET,'login',{sub:'1',email:'convidado@example.test',exp:Date.now()+60000})),env),null);
});

test('sem configuração completa o login fica fechado',async()=>{
 const res=await handleSelfHostedAuth(new Request(origin+'/signin-with-chatgpt'),{ORBITA_AUTH:'google'});
 assert.equal(res.status,503);
 const pass=await handleSelfHostedAuth(new Request(origin+'/api/events',{headers:{'oai-authenticated-user-id':'x','oai-authenticated-user-email':'a@b'}}),{ORBITA_AUTH:'google'});
 assert.equal(pass.headers.get('oai-authenticated-user-id'),null);
});

test('login em outro endereço volta para o endereço oficial e return_to externo é ignorado',async()=>{
 const res=await handleSelfHostedAuth(new Request('https://preview.example.workers.dev/signin-with-chatgpt?return_to=/'),env);
 assert.equal(res.headers.get('location'),origin+'/signin-with-chatgpt?return_to=/');
 const out=await handleSelfHostedAuth(new Request(origin+'/signout-with-chatgpt?return_to=//evil.example'),env);
 assert.equal(out.headers.get('location'),'/');
 assert.match(out.headers.get('set-cookie'),/Max-Age=0/);
});
