import { DatabaseSync } from "node:sqlite";
import { mkdir, readdir, readFile, stat, chmod, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { NativeEntry } from "./controller-context.js";

// Rebuildable projections only. Original archives remain the evidence authority.
export class ArchiveIndex {
  constructor(private root: string) {}
  private async database<T>(action: (db: DatabaseSync) => T | Promise<T>): Promise<T> {
    const directory = join(this.root, ".runtime");
    await mkdir(directory, { recursive:true, mode:0o700 });
    const path=join(directory,"archive-index.sqlite");
    let db:DatabaseSync;
    const open=()=>{
      const connection=new DatabaseSync(path);
      try{connection.exec(`PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS directories(kind TEXT PRIMARY KEY, revision TEXT);
        CREATE TABLE IF NOT EXISTS files(kind TEXT, file TEXT, revision TEXT, PRIMARY KEY(kind,file));
        CREATE TABLE IF NOT EXISTS documents(kind TEXT, file TEXT, id TEXT, text TEXT, value TEXT, PRIMARY KEY(kind,file,id));
        CREATE TABLE IF NOT EXISTS histories(id TEXT PRIMARY KEY, revision TEXT, value TEXT);`);return connection;}
      catch(error){connection.close();throw error;}
    };
    try{db=open();}
    catch(error){
      if(!(error instanceof Error) || !/not a database|database disk image is malformed/.test(error.message))throw error;
      await rename(path,path+".invalid-"+randomUUID());
      db=open();
    }
    try {
      await chmod(path,0o600);
      return await action(db);
    } finally { db.close(); }
  }
  async invalidateSession(id: string) {
    await this.database(db => { db.prepare("DELETE FROM histories WHERE id=?").run(id); });
  }
  async histories(versions: Map<string,string>) {
    return this.database(db => {
      const rows = new Map<string,NativeEntry[]>();
      const read = db.prepare("SELECT value FROM histories WHERE id=? AND revision=?");
      for (const [id,version] of versions) {
        const row = read.get(id,version);
        if (row) {
          try {
            const value=JSON.parse(row.value as string);
            if(!Array.isArray(value) || value.some(e=>!e || typeof e.id!=="string" || typeof e.text!=="string" || !["user","assistant","summary"].includes(e.role) || !Number.isFinite(e.time)))throw Error("invalid projection");
            rows.set(id,value);
          }catch{db.prepare("DELETE FROM histories WHERE id=?").run(id);}
        }
      }
      return rows;
    });
  }
  async rememberHistories(rows: {id:string;revision:string;entries:NativeEntry[]}[]) {
    await this.database(db => {
      db.exec("BEGIN");
      try {
        const put = db.prepare("INSERT OR REPLACE INTO histories VALUES(?,?,?)");
        for (const row of rows) put.run(row.id,row.revision,JSON.stringify(row.entries));
        db.exec("COMMIT");
      } catch(error) { db.exec("ROLLBACK"); throw error; }
    });
  }
  roundSummaries() {
    return this.query("rounds", []);
  }
  async search(kind: "messages" | "rounds", words: string[], chatId?:string) {
    if (!words.length) return [];
    return this.query(kind, words, chatId);
  }
  private async query(kind: "messages" | "rounds", words: string[], chatId?:string) {
    return this.database(async db => {
      const directory = join(this.root,"context",kind);
      let info;
      try { info=await stat(directory,{bigint:true}); }
      catch(error) { if ((error as NodeJS.ErrnoException).code==="ENOENT") return []; throw error; }
      const revision = `${info.dev}:${info.ino}:${info.mtimeNs}:${info.ctimeNs}`;
      if (db.prepare("SELECT revision FROM directories WHERE kind=?").get(kind)?.revision !== revision) {
        const files = (await readdir(directory)).filter(f=>f.endsWith(".json")).sort();
        const known = new Map(db.prepare("SELECT file,revision FROM files WHERE kind=?").all(kind).map(r=>[r.file,r.revision]));
        const changed: {file:string;revision:string;rows:any[]}[] = [];
        // Read outside the SQLite transaction so concurrent archive writes never wait on file I/O.
        for (const file of files) {
          const path=join(directory,file), info=await stat(path,{bigint:true});
          const stamp=`${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
          if (known.get(file)===stamp) continue;
          const value=JSON.parse(await readFile(path,"utf8"));
          const rows=kind==="messages" ? value : [value];
          if (!Array.isArray(rows)) throw Error("历史消息归档格式无效");
          changed.push({file,revision:stamp,rows});
        }
        db.exec("BEGIN");
        try {
          const remove=db.prepare("DELETE FROM documents WHERE kind=? AND file=?");
          const removeFile=db.prepare("DELETE FROM files WHERE kind=? AND file=?");
          const present=new Set(files);
          for(const file of known.keys())if(!present.has(String(file))){remove.run(kind,file);removeFile.run(kind,file);}
          const put=db.prepare("INSERT OR REPLACE INTO documents VALUES(?,?,?,?,?)");
          const mark=db.prepare("INSERT OR REPLACE INTO files VALUES(?,?,?)");
          for(const source of changed){
            remove.run(kind,source.file);
            for(const row of source.rows){
              const id=kind==="messages"?row.id:row.sourceId, text=kind==="messages"?row.text:row.summary;
              if(typeof id!=="string" || typeof text!=="string") throw Error("历史归档缺少来源或正文");
              const value=kind==="rounds"?{sourceId:row.sourceId,chatId:row.chatId,summary:row.summary,todoIds:row.todoIds,time:row.time}:row;
              put.run(kind,source.file,id,text.toLowerCase(),JSON.stringify(value));
            }
            mark.run(kind,source.file,source.revision);
          }
          db.prepare("INSERT OR REPLACE INTO directories VALUES(?,?)").run(kind,revision);
          db.exec("COMMIT");
        } catch(error) { db.exec("ROLLBACK"); throw error; }
      }
      return db.prepare(`SELECT value FROM documents WHERE kind=? AND (? IS NULL OR json_extract(value,'$.chatId')=?) AND (? OR EXISTS
        (SELECT 1 FROM json_each(?) AS term WHERE instr(documents.text,term.value)>0)) ORDER BY file,id`)
        .all(kind,chatId??null,chatId??null,Number(!words.length),JSON.stringify([...new Set(words)])).map(row=>JSON.parse(row.value as string));
    });
  }
}
