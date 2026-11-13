import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {isTokenExpired} from '../vendor/hiklink-cli/src/auth.mjs';
import {main} from '../vendor/hiklink-cli/src/cli.mjs';
const jwt=exp=>'header.'+Buffer.from(JSON.stringify({exp})).toString('base64url')+'.signature';
test('JWT expiry is local; opaque tokens are validated by the service',()=>{
 assert.equal(isTokenExpired('opaque-token'),false);assert.equal(isTokenExpired(''),true);
 assert.equal(isTokenExpired(jwt(1)),true);assert.equal(isTokenExpired(jwt(Date.now()/1000+3600)),false);
});
async function fixture(t,token,result={errcode:0,data:[]},status=200){
 await mkdir(resolve('.runtime'),{recursive:true});const root=await mkdtemp(resolve('.runtime/native-auth-boundary-'));const old={...process.env};
 for(const k of Object.keys(process.env))if(k.startsWith('HIKLINK'))delete process.env[k];
 process.env.HIKLINK_CONFIG_DIR=root;
 await writeFile(join(root,'config.json'),JSON.stringify({username:'synthetic-user',accessToken:token}));
 let requests=0,spawns=0;
 t.mock.method(childProcess,'spawn',()=>{spawns++;throw Error('No credential subprocess is permitted')});syncBuiltinESMExports();
 t.mock.method(globalThis,'fetch',async()=>{requests++;return Response.json(result,{status})});
 t.mock.method(console,'log',()=>{});t.mock.method(console,'error',()=>{});
 t.after(async()=>{t.mock.restoreAll();syncBuiltinESMExports();for(const k of Object.keys(process.env))if(k.startsWith('HIKLINK'))delete process.env[k];for(const[k,v]of Object.entries(old))if(k.startsWith('HIKLINK'))process.env[k]=v;await rm(root,{recursive:true,force:true})});
 return{call:()=>main(['im','chat-list']),counts:()=>({requests,spawns})};
}
for(const[name,token]of[['missing',undefined],['expired',jwt(1)]])test(name+' tokens never read OS credentials or prompt for passwords',async t=>{
 const f=await fixture(t,token);await assert.rejects(f.call(),/DSH/);assert.deepEqual(f.counts(),{requests:0,spawns:0});
});
test('valid tokens use the business API without credential subprocesses',async t=>{
 const f=await fixture(t,'synthetic-token');assert.equal(await f.call(),0);assert.deepEqual(f.counts(),{requests:1,spawns:0});
});
for(const status of[200,401])test('service rejection '+status+' returns to DSH after one request',async t=>{
 const f=await fixture(t,'synthetic-token',{errcode:40030,errmsg:'invalid_token'},status);assert.equal(await f.call(),1);assert.deepEqual(f.counts(),{requests:1,spawns:0});
});
test('CLI login directs users to DSH without submitting passwords',async t=>{
 const f=await fixture(t,undefined);await assert.rejects(main(['login','--username','synthetic-user','--password','synthetic-password']),/DSH/);assert.deepEqual(f.counts(),{requests:0,spawns:0});
});
