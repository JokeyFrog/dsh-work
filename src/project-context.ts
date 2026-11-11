import {availableEvidence,latestDeployments,type ProjectActivity,type ProjectEvidence} from "./project-activity.js";

// An index is navigation, never evidence that the body has been read.
export function projectEvidenceIndex(activity:ProjectActivity,offset=0,limit=20){
  const rows=[...new Map(availableEvidence(activity).map(row=>[row.id,row])).values()];
  return {total:rows.length,nextOffset:rows.length>offset+limit?offset+limit:undefined,
    items:rows.slice(offset,offset+limit).map(row=>({id:row.id,
      preview:(row.document?.path??row.summary.split("\n")[0]??"").slice(0,240),
      document:row.document,deployment:row.deployment,mergeCommit:row.mergeCommit}))};
}

// Keep short observations intact; long reports and document bodies require an explicit read.
export function projectActivityContext(activity:ProjectActivity,todoIds:string[]=[]):ProjectActivity{
  const sources:ProjectActivity["sources"]={};
  // Deployment decisions need every newest observation, including tied failures.
  const receipts=new Set(latestDeployments(availableEvidence(activity)).map(row=>row.evidence.id));
  let remaining=20;
  for(const [source,rows] of Object.entries(activity.sources)){
    if(activity.unavailable.includes(source as keyof typeof sources))continue;
    const short=(rows??[]).filter(row=>!row.deployment && !row.document && row.summary.length<=700).slice(0,Math.min(6,remaining));
    const selected=(rows??[]).filter(row=>receipts.has(row.id) || short.includes(row));
    if(selected.length)sources[source as keyof typeof sources]=structuredClone(selected);
    remaining-=short.length;
  }
  return {checkedAt:activity.checkedAt,version:activity.version,unavailable:[...activity.unavailable],sources,
    checkedRequestIds:activity.checkedRequestIds?.filter(id=>todoIds.includes(id)),
    requests:activity.requests?structuredClone(Object.fromEntries(Object.entries(activity.requests).filter(([id])=>todoIds.includes(id)))):undefined};
}

export function addProjectEvidence(context:ProjectActivity,activity:ProjectActivity,id:string):ProjectEvidence{
  for(const [source,rows] of Object.entries(activity.sources)){
    if(activity.unavailable.includes(source as keyof typeof activity.sources))continue;
    const row=rows?.find(row=>row.id===id);
    if(!row)continue;
    const key=source as keyof typeof context.sources;
    const read = structuredClone(row);
    context.sources[key]=[...(context.sources[key]??[]).filter(old=>old.id!==id),read];
    return read;
  }
  throw Error("项目记录不存在或来源当前不可用");
}
