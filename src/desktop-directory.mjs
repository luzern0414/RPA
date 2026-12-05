import fs from 'node:fs/promises';
import path from 'node:path';
import {AccessControl} from './access.mjs';
import {resolveCredential,keyCandidates} from './ai.mjs';

// Co-located account hosting uses the desktop's existing identity store read-only.
// Remote clients and standalone managers never discover another user's data directory.
export class DesktopDirectory {
  constructor(dir,ai={}){
    this.dir=dir;this.ai=ai;this.users=new Map();
    this.admin=new AccessControl(dir,{cookieName:'dealer_keys_login'});
  }
  async refresh(){
    let disk;try{disk=JSON.parse(await fs.readFile(path.join(this.dir,'access.json'),'utf8'));}
    catch(e){if(e.code!=='ENOENT')throw e;disk={users:[]};}
    const previous=this.users;
    this.users=new Map(disk.users.filter(u=>!u.managedId&&u.password).map(u=>[u.id,u]));
    for(const [token,s] of this.admin.sessions){const u=this.users.get(s.uid);if(!u?.enabled||u.role!=='admin'||u.password.hash!==previous.get(s.uid)?.password.hash)this.admin.sessions.delete(token);}
    this.admin.data={version:1,users:[...this.users.values()].filter(u=>u.role==='admin').map(({id,username,password,role,enabled,createdAt})=>({id,username,password,role,enabled,createdAt,localLogin:true}))};
  }
  legacyCredential(){
    try{
      const c=resolveCredential(this.ai,keyCandidates({root:path.dirname(this.dir),dataDir:this.dir}));
      return {...c,model:c.model||this.ai.model,baseUrl:c.baseUrl||this.ai.baseUrl};
    }catch{return null;}
  }
  configuration(id){
    const u=this.users.get(id.replace(/^desktop-key-/,''));if(!u?.legacy)return null;
    const c=this.legacyCredential();if(!c?.key)return null;
    return {id,ownerAccountId:'desktop-'+u.id,name:'原有本机配置',baseUrl:c.baseUrl,model:c.model,enabled:true,localSource:true};
  }
}
