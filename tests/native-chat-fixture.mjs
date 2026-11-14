import { build,transform } from "esbuild";
import { readFile,readdir } from "node:fs/promises";
import { resolve,join } from "node:path";

/** Installed DSH components, never a replacement Markdown/ChatFlow implementation. */
export async function nativeChatFixture(sdkPath) {
  const sdk=resolve(sdkPath), frontend=join(sdk,"@deepseek-ai/dsh-web-frontend/dist/assets");
  const entry=(await readdir(frontend)).find(name=>/^index-.*\.js$/.test(name));
  if(!entry)throw Error("Installed DSH frontend entry is missing");
  const source=(await transform(await readFile(join(frontend,entry),"utf8"),{loader:"js"})).code;
  const boot=/\nconst \w+ = globalThis\.dshDesktopBoot/.exec(source)?.index;
  const statics=/function (\w+)\(\) \{\s*return \{ react:/.exec(source)?.[1];
  if(boot===undefined||!statics)throw Error("Installed DSH native fixture bootstrap changed");
  const runtime=source.slice(0,boot)+`\nglobalThis.__nativeModules=${statics}();\n`;
  const modules=new Set(["react","react/jsx-runtime","react-dom","react-dom/client","@deepseek-ai/cordis","zod","@tanstack/react-virtual","@deepseek-ai/dsh-client-store","@deepseek-ai/dsh-client-ui-slots","@deepseek-ai/dsh-client-ui-primitives"]);
  const bundle=await build({entryPoints:["tests/native-chat-fixture.tsx"],bundle:true,write:false,outdir:".runtime/native-chat-compat/native-ui",format:"esm",platform:"browser",jsx:"automatic",nodePaths:[sdk,resolve("node_modules")],loader:{".module.css":"local-css",".css":"css",".png":"dataurl",".svg":"dataurl"},plugins:[{name:"native-sdk",setup(b){
    b.onResolve({filter:/^@native\//},args=>{const [,pkg,...parts]=args.path.split("/");return {path:join(sdk,"@deepseek-ai","dsh-client-ui-"+pkg,"src/client",...parts)};});
    b.onResolve({filter:/^@native-api\//},args=>({path:join(sdk,"@deepseek-ai/dsh-api-session-controller/src/client",args.path.slice("@native-api/".length))}));
    b.onResolve({filter:/.*/},args=>modules.has(args.path)?{path:args.path,namespace:"native-static"}:null);
    b.onLoad({filter:/.*/,namespace:"native-static"},args=>({contents:`module.exports=globalThis.__nativeModules[${JSON.stringify(args.path)}];`,loader:"js"}));
  }}]});
  const files=new Map(bundle.outputFiles.map(f=>[f.path.endsWith(".css")?"/native-codex/fixture.css":"/native-codex/fixture.js",f.text]));
  files.set("/native-codex/runtime.js",runtime);
  const assets=await readdir(frontend);
  const css=assets.filter(name=>/^(index|vendor)-.*\.css$/.test(name));
  files.set("/native-codex",`<!doctype html><html><meta charset="utf-8">${css.map(name=>`<link rel="stylesheet" href="/native-codex/${name}">`).join("")}<link rel="stylesheet" href="/native-codex/fixture.css"><style>body{padding:24px}main{max-width:920px;margin:auto}section{padding:20px;margin:20px 0;border:1px solid var(--dsw-alias-border-l3,#ccc);border-radius:12px}h1{font-size:22px}h2{font-size:18px}</style><div id="root"></div><script type="module">await import('/native-codex/runtime.js');await import('/native-codex/fixture.js');</script></html>`);
  return {files,frontend};
}
