// Reuse the installed native driver source, with the exact installed SDK dependencies.
import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
import { resolve,join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

export async function nativeLoop(sdk) {
  const root=resolve(sdk), base=join(root,"@deepseek-ai/dsh-agent-loop/src");
  const hostRequire=createRequire(join(root,"../package.json"));
  await mkdir(".runtime/native-chat-compat",{recursive:true});
  const output=resolve(".runtime/native-chat-compat/native-loop.mjs");
  await build({stdin:{contents:`export {ReactLoopAgent} from ${JSON.stringify(join(base,"agent.ts"))};export {inboxProjectionDefinition} from ${JSON.stringify(join(base,"inbox.ts"))};`,resolveDir:resolve(".")},bundle:true,write:true,outfile:output,format:"esm",platform:"node",plugins:[{name:"installed-sdk",setup(b){b.onResolve({filter:/^@deepseek-ai\//},args=>({path:hostRequire.resolve(args.path),external:true}));}}]});
  return import(pathToFileURL(output));
}
