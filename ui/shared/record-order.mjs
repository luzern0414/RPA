const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
const missing=value=>value==null||value===''||typeof value==='number'&&!Number.isFinite(value);

export function orderRecords(rows, read, time, direction){
 const factor=direction==='ascending'?1:-1;
 return rows.map(row=>({row,value:read(row),time:time?.(row)||0})).sort((a,b)=>{
  if(missing(a.value)!==missing(b.value))return missing(a.value)?1:-1;
  const order=missing(a.value)?0:typeof a.value==='number'&&typeof b.value==='number'?
   a.value-b.value:collator.compare(String(a.value),String(b.value));
  return factor*order||b.time-a.time;
 }).map(item=>item.row);
}

export function intentSentence(lead){
 const sentence=(lead.need||lead.intent||'').trim().split(/[。！？!?\r\n]/u,1)[0];
 return sentence
  .replace(/(\d),(?=\d{3}\b)/gu,'$1')
  .replace(/^[，,、；;]+|[，,、；;]+$/gu,'')
  .replace(/\s*[，,、；;]+\s*(?=但|并|且|和|或)/gu,'')
  .replace(/\s*[，,；;]+\s*(?=不|无[需须])/gu,'但')
  .replace(/\s*[，,；;]+\s*/gu,'并')
  .replace(/\s*、\s*/gu,'和')
  .trim()||'—';
}
