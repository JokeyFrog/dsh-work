import test from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "../src/store.js";
import { canCreateControllerTodo, controllerMessagePolicies, controllerMessagePolicy } from "../src/message-context.js";
import type { Message, Todo } from "../src/types.js";

const message = (id:string, chatId="group", time=Date.now()):Message =>
  ({id,chatId,time,seq:1,text:"Device regression",own:false,senderId:"peer",senderName:"Peer"});
const todo = (id:string, changes:Partial<Todo>={}):Todo =>
  ({id,chatId:"another-group",state:"pending",messageIds:[],title:id,...changes} as Todo);

test("lightweight creation decisions retain direct, bot and recent group mention rules", () => {
  const s=emptyState();s.account={username:"owner",network:"blue"};
  s.chats=[{id:"direct",kind:"direct",name:"Peer"},{id:"group",kind:"group",name:"Regression"}] as any;
  const now=Date.now();
  const cases: [Message,boolean][] = [
    [message("direct","direct"),true], [message("bot","bot:controller"),true],
    [message("other-bot","bot:other"),false], [message("unmentioned"),false],
    [{...message("owner"),mentions:["owner"]},true], [{...message("all"),mentions:["all"]},true],
    [{...message("own"),mentions:["owner"],own:true},false],
    [{...message("old","group",now-8*86400000),mentions:["owner"]},false],
  ];
  for (const [m,expected] of cases) assert.equal(canCreateControllerTodo(s,m,"controller"),expected,m.id);
});

test("indexed message policies preserve linked, reopened, quoted and blocked todo boundaries", () => {
  const s=emptyState(), now=Date.now();s.account={username:"owner",network:"blue"};
  s.chats=[{id:"group",kind:"group",name:"Regression"}] as any;
  s.messages=[message("source"),message("blocked-source","blocked"),message("removed-source","elsewhere")];
  s.todos=[todo("same-chat",{chatId:"group"}),todo("linked",{messageIds:["source"]}),
    todo("blocked-source",{messageIds:["source","blocked-source"]}),
    todo("blocked-chat",{chatId:"blocked",messageIds:["source"]}),
    todo("closed-before",{state:"closed",messageIds:["source"],closure:{at:now-1} as any}),
    todo("closed-after",{state:"closed",messageIds:["source"],closure:{at:now+1} as any}),
    todo("quoted-done",{state:"done",messageIds:["quote"]}),todo("missing-source",{messageIds:["removed-source"]})];
  s.blockedChatIds=["blocked"];
  const incoming={...message("incoming","group",now),quote:{sourceId:"quote"}} as Message;
  assert.deepEqual(controllerMessagePolicy(s,incoming,"controller"),{
    messageId:"incoming",canCreate:false,updateTodoIds:["same-chat","linked","closed-before"],quotedTodoIds:["quoted-done"],
  });
  const later={...incoming,id:"later",time:now+2,quote:undefined};
  const other=message("other","elsewhere",now);
  assert.deepEqual(controllerMessagePolicies(s,[incoming,later,other],"controller").map(row=>[row.updateTodoIds,row.quotedTodoIds]),[
    [["same-chat","linked","closed-before"],["quoted-done"]],
    [["same-chat","linked","closed-before","closed-after"],undefined],
    [["missing-source"],undefined],
  ]);
  s.messages[0]!.chatId="elsewhere";
  s.messages[2]!.chatId="group";
  s.todos[0]!.state="done";
  s.blockedChatIds.push("group");
  assert.deepEqual(controllerMessagePolicy(s,incoming,"controller").updateTodoIds,[],"decisions must see in-place state changes");
  s.blockedChatIds=[];
  assert.deepEqual(controllerMessagePolicy(s,incoming,"controller").updateTodoIds,["missing-source"]);
});

test("full message policies bound source reads with many unrelated todo links", () => {
  const s=emptyState();let reads=0;
  s.messages=Array.from({length:2500},(_,i)=>({...message("m"+i),
    get chatId(){assert.ok(++reads<=5000,"a batch must scan the source history once");return i===2499?"group":"other";},
  }));
  s.todos=Array.from({length:100},(_,i)=>todo("t"+i,{messageIds:Array.from({length:10},(_,j)=>"absent-"+i+"-"+j)}));
  s.todos.push(todo("linked",{messageIds:["m2499"]}));
  const batch=Array.from({length:8},(_,i)=>message("incoming"+i));
  assert.deepEqual(controllerMessagePolicies(s,batch,"controller").map(p=>p.updateTodoIds),batch.map(()=>["linked"]));
});
